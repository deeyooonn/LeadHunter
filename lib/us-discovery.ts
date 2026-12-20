import type { LeadInsert } from '../types/lead';

export const PILOT_STATE = { name: 'Iowa', code: 'IA', cities: ['Des Moines', 'Waukee'] };
export const US_NICHES = [
  {id:'all',name:'All target niches'}, {id:'restaurants',name:'Restaurants, cafes & bars'},
  {id:'trades',name:'Plumbers, electricians, HVAC & roofers'}, {id:'salons',name:'Salons & barbers'},
  {id:'auto',name:'Auto repair & detailing'}, {id:'pets',name:'Pet grooming'},
];
export type CityScope = {city:string; state:string; code:string};
export type Bbox = [number,number,number,number]; // south, north, west, east
export interface GeoResult {
  boundingbox: string[];
  display_name: string;
  address: {city?:string;town?:string;village?:string;municipality?:string;state?:string;country_code?:string};
  osm_type?:string; osm_id?:number;
}
export interface CityElement {
  type:string; id:number; lat?:number; lon?:number; center?:{lat:number;lon:number}; tags?:Record<string,string>;
}
export function resolveScope(body: {state?:string; city?:string; searchQuery?:string}): CityScope {
  if (body.state !== PILOT_STATE.name || !PILOT_STATE.cities.includes(body.city ?? '') || body.searchQuery) {
    throw new Error(`Choose one pilot city in ${PILOT_STATE.name}; statewide and freeform searches are disabled.`);
  }
  return {city:body.city!, state:PILOT_STATE.name, code:PILOT_STATE.code};
}
export function validateBbox(bbox:Bbox) {
  const [s,n,w,e]=bbox;
  if (bbox.length !== 4 || !bbox.every(Number.isFinite) || s >= n || w >= e || s < 40.3 || n > 43.6 || w < -96.7 || e > -90.1 || n-s > 0.6 || e-w > 0.8) {
    throw new Error('The lookup returned invalid or overly broad city bounds.');
  }
}
export function validateGeocode(result:GeoResult,scope:CityScope) {
  const address=result?.address;
  const city=address?.city ?? address?.town ?? address?.village ?? address?.municipality;
  if (address?.country_code !== 'us' || address?.state !== scope.state || city?.toLowerCase() !== scope.city.toLowerCase()) {
    throw new Error('Location lookup did not match the requested US city and state.');
  }
  const bbox=result.boundingbox?.map(Number) as Bbox;
  if (!bbox) throw new Error('Location lookup returned no bounds.');
  validateBbox(bbox);
  // Require a city relation; do not silently widen a failed city lookup to a metro.
  if (result.osm_type !== 'relation' || !Number.isSafeInteger(result.osm_id) || result.osm_id! <= 0) throw new Error('No exact city boundary was found.');
  return {bbox,displayName:result.display_name,areaId:3600000000+result.osm_id!};
}
export function buildCityQuery(bbox:Bbox,niche='all',areaId?:number) {
  validateBbox(bbox);
  const groups:Record<string,string[]>={
    restaurants:['["amenity"~"^(restaurant|cafe|bar|pub)$"]'],
    trades:['["craft"~"^(plumber|electrician|hvac|roofer|roofing|heating_engineer)$"]'],
    salons:['["shop"~"^(hairdresser|beauty|barber)$"]'],
    auto:['["shop"="car_repair"]','["amenity"="car_wash"]'],
    pets:['["shop"="pet_grooming"]'],
  };
  if (niche !== 'all' && !groups[niche]) throw new Error('Choose a supported business niche.');
  const [s,n,w,e]=bbox;
  const area=areaId ? '(area.city)' : '';
  const filters=niche === 'all' ? Object.values(groups).flat() : groups[niche];
  return `[out:json][timeout:60];\n${areaId ? `area(${areaId})->.city;\n` : ''}(\n${filters.map(filter=>`nwr${filter}${area}(${s},${w},${n},${e});`).join('\n')}\n);\nout center tags;`;
}
function publicLink(value?:string) {
  if (!value) return null;
  try {
    const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {return null;}
}
export function mapCityLeads(elements:CityElement[],bbox:Bbox,scope:CityScope):LeadInsert[] {
  validateBbox(bbox);
  const [s,n,w,e]=bbox;
  const seen=new Set<string>();
  const leads:LeadInsert[]=[];
  for (const item of elements) {
    const tags=item.tags ?? {};
    const lat=item.lat ?? item.center?.lat;
    const lon=item.lon ?? item.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat! < s || lat! > n || lon! < w || lon! > e) continue;
    if (tags['addr:city'] && tags['addr:city'].toLowerCase() !== scope.city.toLowerCase()) continue;
    if (tags['addr:state'] && ![scope.state.toLowerCase(),scope.code.toLowerCase()].includes(tags['addr:state'].toLowerCase())) continue;
    if (tags['addr:country'] && !['us','usa','united states'].includes(tags['addr:country'].toLowerCase())) continue;
    const name=tags.name?.trim();
    const website=publicLink(tags.website ?? tags['contact:website']);
    const facebook=publicLink(tags['contact:facebook'] ?? tags.facebook);
    const instagram=publicLink(tags['contact:instagram'] ?? tags.instagram);
    const email=(tags['contact:email'] ?? tags.email)?.trim() || null;
    const phone=(tags['contact:phone'] ?? tags.phone)?.trim() || null;
    if (!name || !(website || facebook || instagram || email || phone)) continue;
    const place_id=`osm_${item.type}_${item.id}`;
    if (seen.has(place_id)) continue;
    seen.add(place_id);
    const hostname=website ? new URL(website).hostname : '';
    const social=['facebook.com','fb.com','instagram.com','tiktok.com','linktr.ee'].some(host=>hostname===host || hostname.endsWith(`.${host}`));
    const street=[tags['addr:housenumber'],tags['addr:street']].filter(Boolean).join(' ');
    leads.push({place_id,business_name:name,address:[street,scope.city,scope.code,tags['addr:postcode'],'USA'].filter(Boolean).join(', '),
      location_name:`${scope.city}, ${scope.code}, USA`,business_category:tags.amenity ?? tags.craft ?? tags.shop ?? null,
      phone,website_url:website,email,email_validation_status:'unverified',email_validation_reason:null,email_validated_at:null,
      facebook_url:facebook,instagram_url:instagram,website_status:social || (!website && (facebook || instagram)) ? 'FB_ONLY' : website ? 'CUSTOM_WEBSITE' : 'NO_WEBSITE',
      google_maps_url:`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,outreached:false});
  }
  return leads;
}
