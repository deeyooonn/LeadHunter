import * as cheerio from 'cheerio';
import {fetchPublicUrl,readBoundedText} from './safe-url.ts';
import {normalizeEmail,choosePreferredEmail,validateEmailMx,type EmailCheck} from './outreach-core.ts';
import {auditWebsite,isSocialUrl} from './website-audit.ts';
import type {EnrichResponse} from '../types/lead';

function phoneNumber(value:string){
  const digits=value.replace(/\D/g,'');
  if(/^0[2-9]\d{8,9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if(/^63[2-9]\d{8,9}$/.test(digits)) return `+${digits}`;
  if(value.trim().startsWith('+') && /^[1-9]\d{7,14}$/.test(digits)) return `+${digits}`;
  return null;
}
export function extractContacts(html:string,base:string){
  const $=cheerio.load(html);
  const emails:string[]=[];let phone:string|null=null;let facebook_url:string|null=null;let instagram_url:string|null=null;
  const addEmails=(value:string)=>{
    const text=value.replace(/\s*\[at\]\s*/gi,'@').replace(/\s*\[dot\]\s*/gi,'.');
    for(const candidate of text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []) {
      const checked=normalizeEmail(candidate);
      if(checked.valid && !/\.(png|jpg|jpeg|svg|webp|woff|css|js)$/i.test(candidate) && !/@(?:.*\.)?(sentry\.io|wixpress\.com)$/i.test(candidate)) emails.push(checked.email);
    }
  };
  let count=0;
  const walk=(value:unknown,key='',depth=0):void=>{
    if(depth>12 || ++count>5000)return;
    if(typeof value==='string'){if(/email/i.test(key))addEmails(value);if(/telephone|phone/i.test(key))phone ??=phoneNumber(value);}
    else if(Array.isArray(value))value.forEach(v=>walk(v,key,depth+1));
    else if(value && typeof value==='object')Object.entries(value).forEach(([k,v])=>walk(v,k,depth+1));
  };
  $('script[type="application/ld+json"]').each((_,el)=>{try{walk(JSON.parse($(el).text()));}catch{/* Ignore malformed structured data. */}});
  $('[itemprop="email"]').each((_,el)=>addEmails($(el).attr('content') ?? $(el).text()));
  $('[itemprop="telephone"]').each((_,el)=>{phone ??=phoneNumber($(el).attr('content') ?? $(el).text());});
  const links:string[]=[];
  $('a[href]').each((_,el)=>{
    const href=$(el).attr('href') ?? '';
    if(/^mailto:/i.test(href)){try{addEmails(decodeURIComponent(href.slice(7).split('?')[0]));}catch{/* malformed encoding */}return;}
    if(/^tel:/i.test(href)){phone ??=phoneNumber(href.slice(4));return;}
    try {
      const url=new URL(href,base);
      if(!['http:','https:'].includes(url.protocol) || url.username || url.password)return;
      const host=url.hostname.replace(/^(www|m|web)\./,'');
      if(url.pathname!=='/' && !/^\/(sharer|share|dialog|login|plugins|intent)([/.]|$)/i.test(url.pathname)){
        if(['facebook.com','fb.com'].includes(host))facebook_url ??=url.href;
        if(host==='instagram.com' && /^\/[a-z0-9_.]+\/?$/i.test(url.pathname))instagram_url ??=url.href;
      }
      if(url.origin===new URL(base).origin && /contact|about|reach|location/i.test(`${url.pathname} ${$(el).text()}`) && !/\.(pdf|png|jpe?g|zip)$/i.test(url.pathname)){
        url.hash='';if(url.href!==base)links.push(url.href);
      }
    }catch{/* Ignore malformed public links. */}
  });
  $('script,style,noscript').remove();
  const text=$('body').text();addEmails(text);
  const visiblePhone=text.match(/(?:\+63|0)[\d ().-]{9,20}\d/);
  if(visiblePhone)phone ??=phoneNumber(visiblePhone[0]);
  return {emails:[...new Set(emails)],phone,facebook_url,instagram_url,links:[...new Set(links)].slice(0,3)};
}
type Options={fetcher?:typeof fetchPublicUrl;checkEmail?:(value:string)=>Promise<EmailCheck>;signal?:AbortSignal};
export async function scanWebsite(value:string,options:Options={}):Promise<EnrichResponse>{
  const normalized=new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`).href;
  const fetcher=options.fetcher ?? fetchPublicUrl;
  const deadline=AbortSignal.timeout(35000);
  const signal=options.signal ? AbortSignal.any([deadline,options.signal]) : deadline;
  const base:EnrichResponse={email:null,phone:null,email_validation_status:'unverified',email_validation_reason:null,facebook_url:null,instagram_url:null,website_status:'CUSTOM_WEBSITE',pages_scanned:0};
  if(isSocialUrl(normalized))return {...base,website_status:'FB_ONLY',website_audit:auditWebsite({url:normalized,status:null,html:''})};
  let html='',url=normalized,status:number|null=null,contentType='';
  try {
    const response=await fetcher(normalized,{timeoutMs:10000,signal});
    url=response.url || normalized;status=response.status;contentType=response.headers.get('content-type') ?? '';
    if(response.ok && /html/i.test(contentType))html=await readBoundedText(response);
    else await response.body?.cancel();
  } catch {options.signal?.throwIfAborted();status=null;}
  const website_audit=auditWebsite({url,status,html,contentType});
  if(website_audit.outcome!=='checked')return {...base,website_audit,website_status:website_audit.outcome==='broken'?'DEAD_LINK':website_audit.outcome==='social_only'?'FB_ONLY':'CUSTOM_WEBSITE'};
  const contacts=extractContacts(html,url);let pages=1;
  for(const link of contacts.links){
    if(signal.aborted)break;
    try {
      const response=await fetcher(link,{timeoutMs:6000,signal});
      if(!response.ok || !/html/i.test(response.headers.get('content-type') ?? '') || (response.url && new URL(response.url).origin!==new URL(url).origin)){await response.body?.cancel();continue;}
      const extra=extractContacts(await readBoundedText(response),response.url || link);pages++;
      contacts.emails.push(...extra.emails);contacts.phone ??=extra.phone;contacts.facebook_url ??=extra.facebook_url;contacts.instagram_url ??=extra.instagram_url;
    }catch{options.signal?.throwIfAborted();}
  }
  const candidates=[...new Set(contacts.emails)].slice(0,8);
  const preferred=choosePreferredEmail(candidates);if(preferred)candidates.sort((a,b)=>Number(b===preferred)-Number(a===preferred));
  let email:string|null=null,check:EmailCheck|null=null;
  for(const candidate of candidates){
    if(signal.aborted)break;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const checked=await Promise.race([(options.checkEmail ?? validateEmailMx)(candidate),new Promise<EmailCheck>(resolve=>{timer=setTimeout(()=>resolve({email:candidate,valid:false,reason:'mx_lookup_failed'}),2000);})]).finally(()=>clearTimeout(timer));
    if(!check || checked.valid){check=checked;email=checked.email;}
    if(checked.valid)break;
  }
  options.signal?.throwIfAborted();
  return {...base,phone:contacts.phone,facebook_url:contacts.facebook_url,instagram_url:contacts.instagram_url,website_audit,pages_scanned:pages,email:email ?? preferred,
    email_validation_status:check?.valid?'valid':check && check.reason!=='mx_lookup_failed'?'invalid':'unverified',email_validation_reason:check?.reason ?? null};
}
