import {isBoundary,type Boundary} from './geometry.ts';

export interface ResolvedPlace {
  boundingbox:[string,string,string,string];
  display_name:string;
  osm_type:'relation'|'way';
  osm_id:number;
  geojson:Boundary;
}
export function normalizePlace(value:string){
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\([^)]*\)/g,'').trim()
    .replace(/^(city|municipality|province) of /,'').replace(/ (city|province)$/,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
}
export function geocodeSearchQuery(query:string){
  const parts=query.split(',').map(p=>p.replace(/\([^)]*\)/g,'').trim()).filter(Boolean);
  parts[0]=parts[0].replace(/^City of\s+/i,'').replace(/\s+City$/i,'');
  if(!parts.some(p=>normalizePlace(p)==='philippines'))parts.push('Philippines');
  return parts.join(', ');
}
export function requireGeocodeResult(responseOk: boolean, results: unknown, query: string): ResolvedPlace {
  if (!responseOk) throw new Error('Location lookup is temporarily unavailable. Please try again later.');
  const [name,...parents]=query.split(',').map(normalizePlace).filter(p=>p && p!=='philippines');
  const record=(v:unknown):Record<string,unknown>=>v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : {};
  const matches=(Array.isArray(results)?results:[]).filter(item=>{
    const r=record(item),address=record(r.address),namedetails=record(r.namedetails);
    if(address.country_code!=='ph' || !['city','town','municipality','state','province','county','region'].includes(String(r.addresstype)))return false;
    if(!['relation','way'].includes(String(r.osm_type)) || !Number.isSafeInteger(r.osm_id) || Number(r.osm_id)<=0 || !isBoundary(r.geojson))return false;
    const names=[r.name,...Object.values(namedetails),String(r.display_name ?? '').split(',')[0]].filter((n):n is string=>typeof n==='string').flatMap(n=>n.split(';').map(normalizePlace));
    if(!names.includes(name))return false;
    const parentNames=Object.values(address).filter((n):n is string=>typeof n==='string').map(normalizePlace);
    if(!parents.every(p=>parentNames.includes(p)))return false;
    if(!Array.isArray(r.boundingbox) || r.boundingbox.length!==4)return false;
    const [s,n,w,e]=r.boundingbox.map(Number);
    return [s,n,w,e].every(Number.isFinite) && s<n && w<e && s>=4 && n<=22 && w>=116 && e<=127;
  }) as ResolvedPlace[];
  if(new Set(matches.map(r=>`${r.osm_type}/${r.osm_id}`)).size>1)throw new Error('This place name is ambiguous. Include its province.');
  const result=matches[0];
  if (!result) throw new Error(`No location matched “${query}”. Try a more specific place name.`);
  return result;
}
