import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { resolveScope, validateGeocode, buildCityQuery, mapCityLeads, type CityScope, type CityElement, type GeoResult } from '@/lib/us-discovery';
import { auditWebsite } from '@/lib/website-audit';
import { readBoundedText } from '@/lib/safe-url';
import type { DiscoverRequest, Lead } from '@/types/lead';

export const maxDuration = 120;
class DiscoveryUnavailable extends Error {}

async function withService<T>(service:string, work:()=>Promise<T>):Promise<T> {
  const owner=randomUUID();
  const {data,error}=await supabaseServer.rpc('claim_discovery_service',{p_service:service,p_owner:owner});
  if (error) throw new DiscoveryUnavailable('Discovery storage is not ready. Apply the US city migration and configure the server database key.');
  if (!data) throw new DiscoveryUnavailable('Another city search is running or cooling down. Please retry shortly.');
  try {return await work();}
  finally {
    // Failed releases expire; never start untracked parallel work.
    await supabaseServer.rpc('release_discovery_service',{p_service:service,p_owner:owner});
  }
}
function userAgent() {
  return process.env.OSM_USER_AGENT?.trim() || 'LeadHunterApp/1.0 (+https://leadhunter-snowy.vercel.app)';
}
async function geocode(scope:CityScope) {
  const key=`us:${scope.code}:${scope.city.toLowerCase()}`;
  const readCache=async()=>{
    const {data,error}=await supabaseServer.from('discovery_city_cache').select('geocode').eq('cache_key',key).maybeSingle();
    if (error) throw new DiscoveryUnavailable('City cache is unavailable. Apply the US city migration before searching.');
    return data?.geocode as GeoResult | undefined;
  };
  const cached=await readCache();
  if (cached) return validateGeocode(cached,scope);
  return withService('nominatim',async()=>{
    const concurrentCache=await readCache();
    if (concurrentCache) return validateGeocode(concurrentCache,scope);
    const url=new URL(process.env.NOMINATIM_SEARCH_URL || 'https://nominatim.openstreetmap.org/search');
    url.search=new URLSearchParams({city:scope.city,state:scope.state,country:'United States',countrycodes:'us',format:'jsonv2',addressdetails:'1',limit:'5'}).toString();
    const response=await fetch(url,{headers:{'User-Agent':userAgent(),'Accept-Language':'en'},signal:AbortSignal.timeout(10000),cache:'no-store'});
    if (!response.ok) throw new DiscoveryUnavailable('Location lookup is temporarily unavailable. Please retry later.');
    const candidates=JSON.parse(await readBoundedText(response,1024*1024)) as GeoResult[];
    if (!Array.isArray(candidates)) throw new DiscoveryUnavailable('Location lookup returned an invalid response.');
    let matched:GeoResult | undefined;
    for (const candidate of candidates) {try {validateGeocode(candidate,scope); matched=candidate; break;} catch { /* Ignore mismatching place names. */ }}
    if (!matched) throw new DiscoveryUnavailable('No exact boundary matched the selected US city. No substitute area was searched.');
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
    buildCityQuery([41.4,41.7,-93.8,-93.4],body.businessType ?? 'all');
  } catch (error) {return NextResponse.json({error:error instanceof Error ? error.message : 'Invalid city search.'},{status:400});}
  try {
    const area=await geocode(scope);
    const query=buildCityQuery(area.bbox,body.businessType ?? 'all',area.areaId);
    const elements=await withService('overpass',async()=>{
      const response=await fetch(process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter',{
        method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':userAgent(),Accept:'application/json'},
        body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(65000),cache:'no-store',
      });
      if (!response.ok) throw new DiscoveryUnavailable(`Overpass could not complete this city search (HTTP ${response.status}). Retry later.`);
      const result=JSON.parse(await readBoundedText(response,8*1024*1024));
      if (!Array.isArray(result.elements) || result.remark) throw new DiscoveryUnavailable('Overpass returned an incomplete search. Please retry later.');
      return result.elements as CityElement[];
    });
    const source=mapCityLeads(elements,area.bbox,scope).map(lead=>({
      ...lead,
      ...(lead.website_status==='FB_ONLY' ? {website_audit:auditWebsite({url:lead.website_url ?? lead.facebook_url ?? lead.instagram_url!,status:null,html:''})} : {}),
    }));
    const saved:Lead[]=[];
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
    return NextResponse.json({error:error instanceof DiscoveryUnavailable ? error.message : 'City discovery could not finish. Check database configuration and retry later.'},{status:503});
  }
}
