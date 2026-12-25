import {NextRequest,NextResponse} from 'next/server';
import {scanWebsite} from '@/lib/website-scan';
import {localStore,usesLocalStorage} from '@/lib/local-store';

export const maxDuration=60;
export async function POST(request:NextRequest){
  let body;
  try {body=await request.json();}catch{return NextResponse.json({error:'Send a valid website check.'},{status:400});}
  if(typeof body?.lead_id!=='string' || !body.lead_id || typeof body.website_url!=='string' || body.website_url.length>2048){
    return NextResponse.json({error:'A saved lead and website URL are required.'},{status:400});
  }
  const {lead_id,website_url}=body;
  try {
    if(usesLocalStorage()) {
      const existing=localStore().getLead(lead_id);
      const expected=existing?.website_url ?? existing?.facebook_url ?? existing?.instagram_url;
      if(!expected || expected!==website_url)return NextResponse.json({error:'This website does not match a saved lead. Search or load saved leads first.'},{status:400});
    }
    const result=await scanWebsite(website_url,{signal:request.signal});
    if(usesLocalStorage()){
      const saved=localStore().updateLead(lead_id,{...result,email_validated_at:result.email ? new Date().toISOString() : undefined});
      return NextResponse.json({...result,...saved});
    }
    try {
      const {supabaseServer}=await import('@/lib/supabase');
      const existing=await supabaseServer.from('leads').select('website_url,facebook_url,instagram_url').eq('id',lead_id).maybeSingle();
      const expected=existing.data?.website_url ?? existing.data?.facebook_url ?? existing.data?.instagram_url;
      if(!existing.error && expected===website_url){
        const {error}=await supabaseServer.from('leads').update({
          ...(result.email ? {email:result.email,email_validation_status:result.email_validation_status,email_validation_reason:result.email_validation_reason,email_validated_at:new Date().toISOString()} : {}),
          ...(result.phone ? {phone:result.phone} : {}),
          ...(result.facebook_url ? {facebook_url:result.facebook_url} : {}),
          ...(result.instagram_url ? {instagram_url:result.instagram_url} : {}),
          website_status:result.website_status,website_audit:result.website_audit,
        }).eq('id',lead_id);
        if(!error)return NextResponse.json(result);
      }
    }catch{/* Return usable scan results even when remote storage is unavailable. */}
    return NextResponse.json({...result,warning:'The website was checked, but saving failed. Export CSV to keep this result.'});
  }catch(error){
    if(request.signal.aborted)return new NextResponse(null,{status:499});
    console.error('[enrich]',error instanceof Error?error.message:'Scan failed');
    return NextResponse.json({error:'The website check could not finish. Your saved contacts are unchanged.'},{status:503});
  }
}
