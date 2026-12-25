import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { resolveScope, validateGeocode, buildCityQuery, mapCityLeads, type CityScope, type CityElement, type GeoResult } from '@/lib/ph-discovery';
import { localStore, usesLocalStorage } from '@/lib/local-store';
import { auditWebsite } from '@/lib/website-audit';
import { readBoundedText } from '@/lib/safe-url';
import type { DiscoverRequest, Lead } from '@/types/lead';

export const maxDuration = 120;
class DiscoveryUnavailable extends Error {}

async function withService<T>(service:string, work:()=>Promise<T>):Promise<T> {
  const owner=randomUUID();
  if(usesLocalStorage()) {
    const store=localStore();
    if(!store.claim(service,owner)) throw new DiscoveryUnavailable('Another search is running or cooling down. Please retry shortly.');
    try {return await work();} finally {store.release(service,owner);}
  }
  const {data,error}=await supabaseServer.rpc('claim_discovery_service',{p_service:service,p_owner:owner});
  if (error) throw new DiscoveryUnavailable('Discovery storage is not ready. Apply migration 003 and configure the server database key, or run locally with LEADHUNTER_STORAGE=local.');
  if (!data) throw new DiscoveryUnavailable('Another city search is running or cooling down. Please retry shortly.');
  try {return await work();}
  finally {
    // Failed releases expire; never start untracked parallel work.
    await supabaseServer.rpc('release_discovery_service',{p_service:service,p_owner:owner});
  }
}
function userAgent() {
  return process.env.OSM_USER_AGENT?.trim() || 'LeadHunterApp/1.0 (+https://github.com/deeyooonn/LeadHunter)';
}
async function geocode(scope:CityScope) {
  const key=`ph:${scope.province}:${scope.city.toLowerCase()}`;
  const readCache=async()=>{
    if(usesLocalStorage()) return localStore().getCache<GeoResult>(key) ?? undefined;
    const {data,error}=await supabaseServer.from('discovery_city_cache').select('geocode').eq('cache_key',key).maybeSingle();
    if (error) throw new DiscoveryUnavailable('City cache is unavailable. Apply migration 003 before searching.');
    return data?.geocode as GeoResult | undefined;
  };
  const cached=await readCache();
  if (cached) return validateGeocode(cached,scope);
  return withService('nominatim',async()=>{
    const concurrentCache=await readCache();
    if (concurrentCache) return validateGeocode(concurrentCache,scope);
    const url=new URL(process.env.NOMINATIM_SEARCH_URL || 'https://nominatim.openstreetmap.org/search');
    const city=scope.city.replace(/\s*\([^)]*\)/g,'').trim().replace(/ City$/,'');
    const province=scope.province.replace(/\s*\([^)]*\)/g,'').trim();
    url.search=new URLSearchParams({q:`${city}, ${province}, Philippines`,countrycodes:'ph',format:'jsonv2',addressdetails:'1',namedetails:'1',polygon_geojson:'1',limit:'5'}).toString();
    const response=await fetch(url,{headers:{'User-Agent':userAgent(),'Accept-Language':'en'},signal:AbortSignal.timeout(20000),cache:'no-store'});
    if (!response.ok) throw new DiscoveryUnavailable('Location lookup is temporarily unavailable. Please retry later.');
    const candidates=JSON.parse(await readBoundedText(response,8*1024*1024)) as GeoResult[];
    if (!Array.isArray(candidates)) throw new DiscoveryUnavailable('Location lookup returned an invalid response.');
    let matched:GeoResult | undefined;
    for (const candidate of candidates) {try {validateGeocode(candidate,scope); matched=candidate; break;} catch { /* Ignore mismatching place names. */ }}
    if (!matched) throw new DiscoveryUnavailable('No exact boundary matched this Philippine city and province. Try another city; no substitute area was searched.');
    if(usesLocalStorage()) {localStore().setCache(key,matched);return validateGeocode(matched,scope);}
    const {error}=await supabaseServer.from('discovery_city_cache').upsert({cache_key:key,geocode:matched});
    if (error) throw new DiscoveryUnavailable('The city lookup could not be cached. Please retry after storage is restored.');
    return validateGeocode(matched,scope);
  });
}

export async function POST(request:NextRequest) {
  let body:DiscoverRequest;
  try {body=await request.json();} catch {return NextResponse.json({error:'Send a valid city search.'},{status:400});}
  let scope:CityScope;
  try {
    scope=resolveScope(body ?? {});
    buildCityQuery([14.3,14.5,120.9,121],body.businessType ?? 'all');
  } catch (error) {return NextResponse.json({error:error instanceof Error ? error.message : 'Invalid city search.'},{status:400});}
  try {
    const area=await geocode(scope);
    const query=buildCityQuery(area.bbox,body.businessType ?? 'all',area.areaId);
    const searchKey=`search:${scope.province}:${scope.city}:${body.businessType ?? 'all'}`;
    const cached=usesLocalStorage() ? localStore().getCache<CityElement[]>(searchKey) : null;
    const elements=cached ?? await withService('overpass',async()=>{
      const response=await fetch(process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter',{
        method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':userAgent(),Accept:'application/json'},
        body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(65000),cache:'no-store',
      });
      if (!response.ok) throw new DiscoveryUnavailable(`Overpass could not complete this city search (HTTP ${response.status}). Retry later.`);
      const result=JSON.parse(await readBoundedText(response,8*1024*1024));
      if (!Array.isArray(result.elements) || result.remark) throw new DiscoveryUnavailable('Overpass returned an incomplete search. Please retry later.');
      return result.elements as CityElement[];
    });
    if(usesLocalStorage() && !cached)localStore().setCache(searchKey,elements,15*60*1000);
    const source=mapCityLeads(elements,area.bbox,scope,area.boundary).map(lead=>({
      ...lead,
      ...(lead.website_status==='FB_ONLY' ? {website_audit:auditWebsite({url:lead.website_url ?? lead.facebook_url ?? lead.instagram_url!,status:null,html:''})} : {}),
    }));
    const saved:Lead[]=[];
    if(usesLocalStorage()) {
      const saved=localStore().saveLeads(source);
      return NextResponse.json({leads:saved,scope:{...scope,bbox:area.bbox,displayName:area.displayName},storage:'local',message:saved.length ? undefined : 'No reachable businesses were mapped for this search. Try another niche or city.'});
    }
    // Rediscovery must not reset reviewed contacts, audit results, or outreach flags.
    for (let i=0;i<source.length;i+=100) {
      const chunk=source.slice(i,i+100);
      const inserted=await supabaseServer.from('leads').upsert(chunk,{onConflict:'place_id',ignoreDuplicates:true});
      if (inserted.error) throw new DiscoveryUnavailable('The discovered leads could not be saved. Please restore database access and retry.');
      const selected=await supabaseServer.from('leads').select('*').in('place_id',chunk.map(lead=>lead.place_id));
      if (selected.error) throw new DiscoveryUnavailable('Saved leads could not be loaded. Please retry.');
      saved.push(...selected.data as Lead[]);
    }
    return NextResponse.json({leads:saved,scope:{...scope,bbox:area.bbox},message:saved.length ? undefined : 'No businesses with a website or contact signal matched this city and niche.'});
  } catch (error) {
    console.error('[discover] City search failed:',error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({error:error instanceof DiscoveryUnavailable ? error.message : 'City discovery could not finish. The map service may be unavailable; retry later. Existing saved leads are still available.'},{status:503});
  }
}

export async function GET() {
  try {
    if(usesLocalStorage()) return NextResponse.json({leads:localStore().listLeads(),storage:'local'});
    const {data,error}=await supabaseServer.from('leads').select('*').order('created_at',{ascending:false}).limit(5000);
    if(error) throw error;
    return NextResponse.json({leads:data,storage:'supabase'});
  } catch {return NextResponse.json({error:'Saved leads could not be loaded. Check storage configuration.'},{status:503});}
}
