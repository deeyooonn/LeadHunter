import type { LeadInsert } from '../types/lead';
import { PROVINCES_DATA } from './locations.ts';
import { containsPoint, isBoundary, type Boundary } from './geometry.ts';

export const PH_NICHES = [
  {id:'all',name:'All target niches'}, {id:'restaurants',name:'Restaurants, cafes & bars'},
  {id:'trades',name:'Plumbers, electricians, HVAC & roofers'}, {id:'salons',name:'Salons & barbers'},
  {id:'auto',name:'Auto repair & detailing'}, {id:'pets',name:'Pet grooming'},
  {id:'dentists',name:'Dental clinics'}, {id:'clinics',name:'Clinics & doctors'},
  {id:'fitness',name:'Gyms & fitness'}, {id:'hotels',name:'Hotels & guest houses'},
];
export const PH_PROVINCES = PROVINCES_DATA.map(p => ({name:p.name,cities:p.cities.filter(c=>!c.startsWith('All '))}));
export type CityScope = {city:string; province:string};
export type Bbox = [number,number,number,number]; // south, north, west, east
export interface GeoResult {
  boundingbox: string[];
  display_name: string;
  address: {city?:string;town?:string;village?:string;municipality?:string;state?:string;province?:string;region?:string;country_code?:string};
  name?:string; namedetails?:Record<string,string>; addresstype?:string; geojson?:Boundary;
  osm_type?:string; osm_id?:number;
}
export interface CityElement {
  type:string; id:number; lat?:number; lon?:number; center?:{lat:number;lon:number}; tags?:Record<string,string>;
}
export function normalizePlace(value:string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\([^)]*\)/g,'').trim().replace(/^(city|municipality|province) of /,'').replace(/ city$/,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
}
export function resolveScope(body: {province?:string; city?:string; searchQuery?:string}): CityScope {
  const province=PH_PROVINCES.find(p=>p.name===body.province);
  if (!province || typeof body.city !== 'string' || !province.cities.includes(body.city) || body.searchQuery) {
    throw new Error('Choose a Philippine province and one city or municipality from its list.');
  }
  return {city:body.city, province:province.name};
}
export function validateBbox(bbox:Bbox) {
  const [s,n,w,e]=bbox;
  if (bbox.length !== 4 || !bbox.every(Number.isFinite) || s >= n || w >= e || s < 4 || n > 22 || w < 116 || e > 127 || n-s > 2 || e-w > 2) {
    throw new Error('The lookup returned invalid or overly broad city bounds.');
  }
}
export function validateGeocode(result:GeoResult,scope:CityScope) {
  const address=result?.address;
  const city=address?.city ?? address?.town ?? address?.municipality;
  const names=[result?.name,city,...Object.values(result?.namedetails ?? {})].filter((n):n is string=>typeof n==='string').flatMap(n=>n.split(';').map(normalizePlace));
  const parents=Object.values(address ?? {}).filter((n):n is string=>typeof n==='string').map(normalizePlace);
  if (address?.country_code !== 'ph' || !parents.includes(normalizePlace(scope.province)) || !names.includes(normalizePlace(scope.city)) || !['city','town','municipality'].includes(result.addresstype ?? '')) {
    throw new Error('Location lookup did not match the requested Philippine city and province.');
  }
  const bbox=result.boundingbox?.map(Number) as Bbox;
  if (!bbox) throw new Error('Location lookup returned no bounds.');
  validateBbox(bbox);
  // Require a city relation; do not silently widen a failed city lookup to a metro.
  if (result.osm_type !== 'relation' || !Number.isSafeInteger(result.osm_id) || result.osm_id! <= 0) throw new Error('No exact city boundary was found.');
  if (!isBoundary(result.geojson)) throw new Error('No exact city polygon was returned.');
  return {bbox,displayName:result.display_name,areaId:3600000000+result.osm_id!,boundary:result.geojson};
}
export function buildCityQuery(bbox:Bbox,niche='all',areaId?:number) {
  validateBbox(bbox);
  const groups:Record<string,string[]>={
    restaurants:['["amenity"~"^(restaurant|cafe|bar|pub|fast_food)$"]'],
    trades:['["craft"~"^(plumber|electrician|hvac|roofer|roofing|heating_engineer)$"]'],
    salons:['["shop"~"^(hairdresser|beauty|barber)$"]'],
    auto:['["shop"="car_repair"]','["amenity"="car_wash"]'],
    pets:['["shop"="pet_grooming"]'],
    dentists:['["amenity"="dentist"]','["healthcare"="dentist"]'],
    clinics:['["amenity"~"^(clinic|doctors)$"]'],
    fitness:['["leisure"="fitness_centre"]'],
    hotels:['["tourism"~"^(hotel|guest_house|hostel)$"]'],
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
function socialProfile(value:string|undefined,platform:'facebook'|'instagram') {
  if(!value)return null;
  const handle=value.trim().replace(/^@/,'');
  if(platform==='facebook' && /^(pages|people|share|profile\.php)[/?][a-z0-9_./?=&%-]+$/i.test(handle))return `https://www.facebook.com/${handle}`;
  if((platform==='facebook' ? /^[a-z0-9_.-]+$/i : /^[a-z0-9_.]+$/i).test(handle) && !/^(www\.)?(facebook|instagram|fb)\.com$/i.test(handle)){
    return platform==='facebook' && /^\d+$/.test(handle)
      ? `https://www.facebook.com/profile.php?id=${handle}`
      : `https://www.${platform}.com/${handle}`;
  }
  const link=publicLink(handle);
  if(!link)return null;
  const host=new URL(link).hostname;
  return [platform+'.com',...(platform==='facebook'?['fb.com']:[])].some(domain=>host===domain || host.endsWith(`.${domain}`)) ? link : null;
}
export function mapCityLeads(elements:CityElement[],bbox:Bbox,scope:CityScope,boundary:Boundary):LeadInsert[] {
  validateBbox(bbox);
  const [s,n,w,e]=bbox;
  const seen=new Set<string>();
  const leads:LeadInsert[]=[];
  for (const item of elements) {
    const tags=item.tags ?? {};
    const lat=item.lat ?? item.center?.lat;
    const lon=item.lon ?? item.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat! < s || lat! > n || lon! < w || lon! > e) continue;
    if (!containsPoint(boundary,lon!,lat!)) continue;
    if (tags['addr:city'] && normalizePlace(tags['addr:city']) !== normalizePlace(scope.city)) continue;
    if (tags['addr:province'] && normalizePlace(tags['addr:province']) !== normalizePlace(scope.province)) continue;
    if (tags['addr:country'] && !['ph','philippines'].includes(tags['addr:country'].toLowerCase())) continue;
    const name=tags.name?.trim();
    const website=publicLink(tags.website ?? tags['contact:website']);
    const facebook=socialProfile(tags['contact:facebook'] ?? tags.facebook,'facebook');
    const instagram=socialProfile(tags['contact:instagram'] ?? tags.instagram,'instagram');
    const email=(tags['contact:email'] ?? tags.email)?.trim() || null;
    const phone=(tags['contact:phone'] ?? tags.phone ?? tags['contact:mobile'] ?? tags.mobile)?.trim() || null;
    if (!name || !(website || facebook || instagram || email || phone)) continue;
    const place_id=`osm_${item.type}_${item.id}`;
    if (seen.has(place_id)) continue;
    seen.add(place_id);
    const hostname=website ? new URL(website).hostname : '';
    const social=['facebook.com','fb.com','instagram.com','tiktok.com','linktr.ee'].some(host=>hostname===host || hostname.endsWith(`.${host}`));
    const street=[tags['addr:housenumber'],tags['addr:street']].filter(Boolean).join(' ');
    leads.push({place_id,business_name:name,address:[street,scope.city,scope.province,tags['addr:postcode'],'Philippines'].filter(Boolean).join(', '),
      location_name:`${scope.city}, ${scope.province}, Philippines`,business_category:tags.amenity ?? tags.craft ?? tags.shop ?? tags.leisure ?? tags.tourism ?? null,
      phone,website_url:website,email,email_validation_status:'unverified',email_validation_reason:null,email_validated_at:null,
      facebook_url:facebook,instagram_url:instagram,website_status:social || (!website && (facebook || instagram)) ? 'FB_ONLY' : website ? 'CUSTOM_WEBSITE' : 'NO_WEBSITE',
      google_maps_url:`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,outreached:false});
  }
  return leads;
}
