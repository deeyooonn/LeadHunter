import { NextRequest, NextResponse } from 'next/server';
import type { Lead, LeadInsert, WebsiteStatus, DiscoverRequest } from '@/types/lead';
import { getTechnologyOverpassFilters } from '@/lib/technology';
import { requireGeocodeResult,geocodeSearchQuery } from '@/lib/location-resolution';
import { containsPoint,type Boundary } from '@/lib/geometry';
import { readBoundedText } from '@/lib/safe-url';

export const maxDuration = 60;

// ─── Nominatim Types ──────────────────────────────────────────────────────────


// ─── Overpass API Types ───────────────────────────────────────────────────────

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: {
    name?: string;
    'addr:street'?: string;
    'addr:housenumber'?: string;
    'addr:city'?: string;
    'addr:state'?: string;
    'addr:country'?: string;
    'addr:postcode'?: string;
    phone?: string;
    'contact:phone'?: string;
    website?: string;
    'contact:website'?: string;
    amenity?: string;
    shop?: string;
    [key: string]: string | undefined;
  };
}

interface OverpassResponse {
  elements: OsmElement[];
  remark?: string;
}

// One configurable provider; do not rotate mirrors to bypass service limits.
const OVERPASS_MIRRORS = [
  process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter',
];

class OverpassUnavailableError extends Error {
  constructor() {
    super('OpenStreetMap could not complete this search. Try a specific city or municipality, or retry in a few minutes.');
    this.name = 'OverpassUnavailableError';
  }
}

// ─── Bulacan fallback bounding box ───────────────────────────────────────────
// [south, north, west, east]

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Classify website_status based on the URL string.
 */
function determineWebsiteStatus(url?: string | null): WebsiteStatus {
  if (!url || url.trim() === '') return 'NO_WEBSITE';
  const lower = url.toLowerCase();
  if (lower.includes('facebook.com') || lower.includes('fb.com')) return 'FB_ONLY';
  return 'CUSTOM_WEBSITE';
}

const EXTENDED_LEAD_FIELDS = new Set([
  'location_name',
  'business_category',
  'email_validation_status',
  'email_validation_reason',
  'email_validated_at',
]);

function toLegacyLead(lead: LeadInsert) {
  return Object.fromEntries(
    Object.entries(lead).filter(([column]) => !EXTENDED_LEAD_FIELDS.has(column)),
  ) as Omit<LeadInsert, 'location_name' | 'business_category' | 'email_validation_status' | 'email_validation_reason' | 'email_validated_at'>;
}

/**
 * Build a human-readable address from OSM addr:* tags.
 * Falls back to a placeholder including the city/area name.
 */
function buildAddress(tags: OsmElement['tags'], fallbackArea: string): string {
  if (!tags) return fallbackArea;

  const parts: string[] = [];

  const housenumber = tags['addr:housenumber'];
  const street = tags['addr:street'];
  const city = tags['addr:city'];
  const state = tags['addr:state'];
  const postcode = tags['addr:postcode'];
  const country = tags['addr:country'];

  if (housenumber && street) {
    parts.push(`${housenumber} ${street}`);
  } else if (street) {
    parts.push(street);
  }

  if (city) parts.push(city);
  if (state) parts.push(state);
  if (postcode) parts.push(postcode);
  if (country) parts.push(country);

  return parts.length > 0 ? parts.join(', ') : fallbackArea;
}

// ─── Step 1: Geocode via Nominatim ────────────────────────────────────────────

async function geocodeQuery(
  searchQuery: string
): Promise<{ bbox: [number, number, number, number]; displayName: string; areaId?: number; boundary:Boundary }> {
  const url=new URL(process.env.NOMINATIM_SEARCH_URL || 'https://nominatim.openstreetmap.org/search');
  url.search=new URLSearchParams({q:geocodeSearchQuery(searchQuery),format:'jsonv2',countrycodes:'ph',limit:'5',addressdetails:'1',namedetails:'1',polygon_geojson:'1'}).toString();

  console.log(`[discover] Nominatim geocoding: "${searchQuery}"`);

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'LeadHunterApp/1.0 (+https://github.com/deeyooonn/LeadHunter)',
      'Accept-Language': 'en',
    },
    signal: AbortSignal.timeout(12000),
    next:{revalidate:86400},
  });

  const results:unknown = response.ok ? JSON.parse(await readBoundedText(response,8*1024*1024)) : [];
  const first = requireGeocodeResult(response.ok, results, searchQuery);
  const [south, north, west, east] = first.boundingbox.map(Number) as [number, number, number, number];

  // In OpenStreetMap, relation areas are offset by 3,600,000,000 and ways by 2,400,000,000
  let areaId: number | undefined;
  if (first.osm_type === 'relation' && first.osm_id) {
    areaId = 3600000000 + Number(first.osm_id);
  } else if (first.osm_type === 'way' && first.osm_id) {
    areaId = 2400000000 + Number(first.osm_id);
  }

  console.log(
    `[discover] Nominatim resolved: "${first.display_name}" areaId=${areaId ?? 'none'} bbox=[${south},${north},${west},${east}]`
  );

  return { bbox: [south, north, west, east], displayName: first.display_name, areaId, boundary:first.geojson };
}

// ─── Step 2: Overpass QL Generator & Query with Failover ──────────────────────

function buildOverpassQuery(
  bbox: [number, number, number, number],
  businessType?: string,
  areaId?: number
): string {
  const [south, north, west, east] = bbox;
  // If an exact administrative area polygon is resolved, use area.searchArea for 100% boundary accuracy!
  const spatialFilter = `${areaId ? '(area.searchArea)' : ''}(${south},${west},${north},${east})`;
  const areaHeader = areaId ? `area(${areaId})->.searchArea;\n` : '';

  let filters: string[] = [];

  switch (businessType) {
    case 'salons':
      filters = [`nw["shop"~"hairdresser|barber|hair_salon"]${spatialFilter};`];
      break;

    case 'beauty':
      filters = [
        `nw["shop"~"beauty|cosmetics|nail_salon|hairdresser|barber"]${spatialFilter};`,
        `nw["amenity"="beauty"]${spatialFilter};`,
      ];
      break;

    case 'restaurants':
      filters = [`nw["amenity"~"restaurant|fast_food|food_court|bistro"]${spatialFilter};`];
      break;

    case 'cafes':
      filters = [
        `nw["amenity"~"cafe|bakery|coffee_shop"]${spatialFilter};`,
        `nw["shop"~"bakery|pastry|coffee"]${spatialFilter};`,
      ];
      break;

    case 'clinics':
      filters = [
        `nw["amenity"~"clinic|doctors|hospital"]${spatialFilter};`,
        `nw["healthcare"~"clinic|doctor|centre"]${spatialFilter};`,
      ];
      break;

    case 'dentists':
      filters = [
        `nw["amenity"="dentist"]${spatialFilter};`,
        `nw["healthcare"="dentist"]${spatialFilter};`,
      ];
      break;

    case 'spas':
      filters = [
        `nw["amenity"="spa"]${spatialFilter};`,
        `nw["shop"="massage"]${spatialFilter};`,
        `nw["leisure"="sauna"]${spatialFilter};`,
      ];
      break;

    case 'pharmacies':
      filters = [
        `nw["amenity"="pharmacy"]${spatialFilter};`,
        `nw["healthcare"="pharmacy"]${spatialFilter};`,
      ];
      break;

    case 'gyms':
      filters = [
        `nw["leisure"~"fitness_centre|sports_centre"]${spatialFilter};`,
        `nw["sport"="fitness"]${spatialFilter};`,
      ];
      break;

    case 'auto':
      filters = [
        `nw["shop"~"car_repair|car_parts|car|motorcycle"]${spatialFilter};`,
        `nw["amenity"="car_wash"]${spatialFilter};`,
      ];
      break;

    case 'hotels':
      filters = [`nw["tourism"~"hotel|motel|guest_house|hostel|resort"]${spatialFilter};`];
      break;

    case 'pets':
      filters = [
        `nw["amenity"="veterinary"]${spatialFilter};`,
        `nw["shop"~"pet|pet_grooming"]${spatialFilter};`,
      ];
      break;

    case 'technology':
      filters = getTechnologyOverpassFilters(spatialFilter);
      break;

    case 'all':
    default:
      filters = [
        `nw["amenity"~"restaurant|cafe|clinic|dentist|beauty|fast_food|bar|pub|pharmacy|hospital"]${spatialFilter};`,
        `nw["shop"~"hairdresser|beauty|salon|cosmetics|health_food|optician|massage|bakery"]${spatialFilter};`,
      ];
      break;
  }

  return `
[out:json][timeout:25];
${areaHeader}(
  ${filters.map(filter=>filter.replace(/^nw\[/,'nwr[')).join('\n  ')}
);
out center 150;
  `.trim();
}

async function queryOverpass(
  bbox: [number, number, number, number],
  businessType?: string,
  areaId?: number
): Promise<OsmElement[]> {
  const overpassQuery = buildOverpassQuery(bbox, businessType, areaId);

  console.log(
    `[discover] Querying Overpass with areaId=${areaId ?? 'bbox'} category: "${businessType ?? 'all'}"`
  );

  let lastError: Error | null = null;

  // Try each mirror sequentially with failover
  for (const mirror of OVERPASS_MIRRORS) {
    try {
      console.log(`[discover] Trying Overpass mirror: ${mirror}`);
      const response = await fetch(mirror, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'LeadHunterApp/1.0 (+https://github.com/deeyooonn/LeadHunter)',
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: AbortSignal.timeout(35000),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        console.warn(
          `[discover] Mirror ${mirror} returned HTTP ${response.status} (${text.slice(0, 80)}). Failing over...`
        );
        lastError = new Error(`Overpass mirror ${mirror} returned status ${response.status}`);
        continue;
      }

      const responseBody = await readBoundedText(response,8*1024*1024);
      let data: OverpassResponse;
      try {
        data = JSON.parse(responseBody) as OverpassResponse;
      } catch {
        const contentType = response.headers.get('content-type') ?? 'unknown content type';
        console.warn(`[discover] Mirror ${mirror} returned non-JSON data (${contentType}). Failing over...`);
        lastError = new Error(`Overpass mirror returned non-JSON data (${contentType})`);
        continue;
      }

      if (!data || !Array.isArray(data.elements) || data.remark) {
        console.warn(`[discover] Mirror ${mirror} returned an invalid response shape. Failing over...`);
        lastError = new Error('Overpass mirror returned an invalid response shape');
        continue;
      }

      const elements = data.elements;

      console.log(`[discover] Overpass mirror ${mirror} returned ${elements.length} raw elements`);
      return elements;
    } catch (err) {
      console.warn(
        `[discover] Mirror ${mirror} failed: ${err instanceof Error ? err.message : String(err)}. Trying next mirror...`
      );
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (lastError) console.error(`[discover] All Overpass mirrors failed. Last error: ${lastError.message}`);
  throw new OverpassUnavailableError();
}

// ─── Step 3: Map OSM → Lead schema ────────────────────────────────────────────

function mapElementsToLeads(elements: OsmElement[], fallbackArea: string, locationName: string | null): LeadInsert[] {
  const seen = new Set<string>();
  const leads: LeadInsert[] = [];

  for (const element of elements) {
    const tags = element.tags ?? {};

    // Skip elements with no name — we can't display them as a business
    const businessName = tags.name?.trim();
    if (!businessName) continue;

    const placeId = `osm_${element.type}_${element.id}`;

    // Deduplicate
    if (seen.has(placeId)) continue;
    seen.add(placeId);

    const websiteUrl = tags['website'] ?? tags['contact:website'] ?? null;
    const phone = tags['phone'] ?? tags['contact:phone'] ?? null;
    const address = buildAddress(tags, fallbackArea);

    // Build a Google-Maps-style deep link from lat/lon (node coords or way center)
    const lat = element.lat ?? element.center?.lat;
    const lon = element.lon ?? element.center?.lon;
    let googleMapsUrl: string | null = null;
    if (lat !== undefined && lon !== undefined) {
      googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
    }

    leads.push({
      place_id: placeId,
      business_name: businessName,
      address,
      location_name: locationName,
      business_category: tags.amenity ?? tags.shop ?? tags.office ?? tags.craft ?? tags.healthcare ?? tags.leisure ?? tags.tourism ?? null,
      phone: phone ?? null,
      google_maps_url: googleMapsUrl,
      website_url: websiteUrl,
      email: null,
      email_validation_status: 'unverified',
      email_validation_reason: null,
      email_validated_at: null,
      facebook_url: null,
      instagram_url: null,
      website_status: determineWebsiteStatus(websiteUrl),
      outreached: false,
    });
  }

  console.log(`[discover] Mapped ${leads.length} valid leads from ${elements.length} OSM elements`);
  return leads;
}

// ─── Route Handler ────────────────────────────────────────────────────────────

/**
 * POST /api/discover
 *
 * Body: { searchQuery?: string, province?: string, city?: string, businessType?: string }
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as DiscoverRequest;
    const { searchQuery, province, city, businessType } = body;

    // Determine query location string for Nominatim
    let locationTarget = '';
    let locationName: string | null = null;

    if (searchQuery && searchQuery.trim()) {
      locationTarget = searchQuery.trim();
    } else if (province && province.trim()) {
      const isAllCities = !city || city.trim() === '' || city.startsWith('All ');
      const cleanCity = city ? city.replace(/\s*\(.*?\)\s*/g, ' ').trim() : '';
      const cleanProvince = province.replace(/\s*\(.*?\)\s*/g, ' ').trim();
      locationTarget = isAllCities || !cleanCity
        ? `${cleanProvince}, Philippines`
        : `${cleanCity}, ${cleanProvince}, Philippines`;
      locationName = isAllCities || !cleanCity ? cleanProvince : cleanCity;
    }

    if (!locationTarget) {
      return NextResponse.json(
        { error: 'Please select a province or enter a search query.' },
        { status: 400 }
      );
    }

    const { supabaseServer } = await import('@/lib/supabase');

    console.log(
      `[discover] Starting discovery: location="${locationTarget}", category="${businessType ?? 'all'}"`
    );

    // ── Step 1: Geocode via Nominatim ─────────────────────────────────────────
    const { bbox, displayName, areaId, boundary } = await geocodeQuery(locationTarget);

    // ── Step 2: Query Overpass with mirror failover ───────────────────────────
    const elements = (await queryOverpass(bbox, businessType, areaId)).filter(element=>{
      const lat=element.lat ?? element.center?.lat,lon=element.lon ?? element.center?.lon;
      return typeof lat==='number' && typeof lon==='number' && containsPoint(boundary,lon,lat);
    });

    if (elements.length === 0) {
      console.warn(`[discover] Overpass returned 0 elements for "${locationTarget}"`);
      return NextResponse.json({
        leads: [],
        location:displayName,
        message: 'No businesses found in this area with the selected filter.',
      });
    }

    // ── Step 3: Map elements → lead rows ─────────────────────────────────────
    const leadsToInsert = mapElementsToLeads(elements, displayName, locationName);

    if (leadsToInsert.length === 0) {
      return NextResponse.json({
        leads: [],
        message: 'OSM returned locations in this area, but none had business names registered.',
      });
    }

    // ── Step 4: Upsert into Supabase ──────────────────────────────────────────
    const CHUNK_SIZE = 100;
    const allUpserted: Lead[] = [];
    let usingLegacySchema = false;
    let storageWarning: string | undefined;

    for (let i = 0; i < leadsToInsert.length; i += CHUNK_SIZE) {
      const chunk = leadsToInsert.slice(i, i + CHUNK_SIZE);

      let { data: upsertedChunk, error: dbError } = await supabaseServer
        .from('leads')
        .upsert(usingLegacySchema ? chunk.map(toLegacyLead) : chunk, {
          onConflict: 'place_id',
          ignoreDuplicates: true,
        })
        .select();

      if (dbError && !usingLegacySchema && /schema cache|column .* does not exist/i.test(dbError.message)) {
        console.warn('[discover] Extended lead columns are not migrated; retrying with the base leads schema.');
        usingLegacySchema = true;
        ({ data: upsertedChunk, error: dbError } = await supabaseServer
          .from('leads')
          .upsert(chunk.map(toLegacyLead), { onConflict: 'place_id', ignoreDuplicates: true })
          .select());
        if (!dbError) {
          storageWarning = 'Results were saved. Apply the lead-fields migration to store category, location, and email-validation details.';
        }
      }

      if (!dbError) {
        // Insert new discoveries only, then load all matching rows, including reviewed leads.
        // A search must never reset saved email/social/contact or outreach fields.
        const selected=await supabaseServer.from('leads').select('*').in('place_id',chunk.map(lead=>lead.place_id));
        upsertedChunk=selected.data;
        dbError=selected.error;
      }

      if (dbError) {
        console.warn(`[discover] Supabase upsert warning on chunk ${i / CHUNK_SIZE + 1}:`, dbError.message);
        // Fallback: If table is not migrated yet in Supabase, provide generated IDs
        // so the user still sees all real discovered leads in the UI!
        const fallbackLeads: Lead[] = leadsToInsert.map((item, idx) => ({
          ...item,
          id: `lead_${Date.now()}_${idx}`,
          created_at: new Date().toISOString(),
        }));

        console.log(`[discover] Returned ${fallbackLeads.length} leads in memory (Supabase migration pending)`);
        return NextResponse.json({
          leads: fallbackLeads,
          location:displayName,
          warning: 'Database saving is unavailable. These results are available for this session and can be exported to CSV.',
        });
      }

      if (upsertedChunk) {
        if (usingLegacySchema) {
          const sourceByPlaceId = new Map(chunk.map((lead) => [lead.place_id, lead]));
          allUpserted.push(...upsertedChunk.map((saved) => ({
            ...sourceByPlaceId.get(saved.place_id),
            ...saved,
          })) as Lead[]);
        } else {
          allUpserted.push(...(upsertedChunk as Lead[]));
        }
      }
    }

    console.log(`[discover] Successfully upserted ${allUpserted.length} leads for "${locationTarget}"`);

    return NextResponse.json({ leads: allUpserted, warning: storageWarning,location:displayName });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'An unexpected error occurred';
    console.error('[discover] Unhandled error:', err);
    const unavailable = err instanceof OverpassUnavailableError;
    return NextResponse.json({ error: message }, { status: unavailable ? 503 : 500 });
  }
}
