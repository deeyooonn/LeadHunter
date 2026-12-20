import * as cheerio from 'cheerio';

export interface AuditFinding {code:string; evidence:string; recommendation:string; confidence:'observed'|'needs_review'}
export interface WebsiteAudit {
  version:1; checked_at:string; url:string; http_status:number|null;
  outcome:'checked'|'broken'|'social_only'|'needs_review';
  score:number; priority:'high'|'medium'|'low'|'review'; findings:AuditFinding[];
}
export function isSocialUrl(value:string) {
  try {
    const host=new URL(value).hostname.toLowerCase();
    return ['facebook.com','fb.com','instagram.com','tiktok.com','linktr.ee'].some(domain=>host===domain || host.endsWith(`.${domain}`));
  } catch {return false;}
}
export function auditWebsite(input:{url:string;status:number|null;html:string;contentType?:string}):WebsiteAudit {
  const audit:WebsiteAudit={version:1,checked_at:new Date().toISOString(),url:input.url,http_status:input.status,outcome:'checked',score:0,priority:'low',findings:[]};
  const add=(code:string,evidence:string,recommendation:string,points:number,confidence:AuditFinding['confidence']='observed')=>{
    audit.findings.push({code,evidence,recommendation,confidence}); audit.score+=points;
  };
  if (isSocialUrl(input.url)) {
    audit.outcome='social_only';audit.priority='high';
    add('social_only','The listed website is a social profile or link directory.','Offer a business-owned website with services, location, and a clear booking or quote request.',65);
    return audit;
  }
  if ([404,410].includes(input.status ?? 0)) {
    audit.outcome='broken';audit.priority='high';
    add('broken_link',`The listed URL returned HTTP ${input.status} at the check time.`,'Verify the business URL, then repair the missing page or redirect before proposing a rebuild.',75);
    return audit;
  }
  if (input.status === null || input.status < 200 || input.status >= 300 || (input.contentType && !/html/i.test(input.contentType))) {
    audit.outcome='needs_review';audit.priority='review';
    add('check_inconclusive',input.status === null ? 'The automated check could not complete.' : `HTTP ${input.status}; the response could not be audited as a working HTML page.`,'Open the site manually and retry later. Do not describe this business as having a broken website yet.',0,'needs_review');
    return audit;
  }
  const $=cheerio.load(input.html);
  $('script,style,noscript').remove();
  const body=$('body').text().replace(/\s+/g,' ').trim();
  if (body.length < 30 || /just a moment|checking your browser|verify you are human|access denied/i.test($('title').text())) {
    audit.outcome='needs_review';audit.priority='review';
    add('render_review','The HTML contains little readable content or an access challenge.','Inspect in a browser; JavaScript rendering or bot protection may hide the actual site.',0,'needs_review');
    return audit;
  }
  const viewport=$('meta[name="viewport" i]').attr('content') ?? '';
  if (!/width\s*=\s*device-width/i.test(viewport)) add('viewport_missing','No device-width viewport declaration was found in the returned HTML.','Check on a phone and offer responsive layout improvements if the layout is difficult to use.',25,'needs_review');
  if ($('frame,frameset,marquee,font').length) add('legacy_markup','The returned page uses legacy layout or presentation elements.','Review the design and accessibility in a browser; offer a modern layout refresh if these elements impair use.',15,'needs_review');
  const hrefs=$('a[href]').map((_,el)=>$(el).attr('href') ?? '').get();
  if (!hrefs.some(h=>/^(tel:|mailto:)|contact|book|reserv|appointment|quote/i.test(h)) && !$('form').length) {
    add('contact_path_missing','No contact, booking, quote link, or form was found in the returned HTML.','Review the main customer journey and add a prominent call, booking, or quote action.',25,'needs_review');
  }
  if (!hrefs.some(h=>/^tel:/i.test(h))) add('tap_to_call_missing','No tap-to-call link was found in the returned HTML.','If calls are important to this business, add an accessible tap-to-call action on mobile.',10,'needs_review');
  if (!$('title').text().trim()) add('title_missing','The returned HTML has no page title.','Add a descriptive title with the business name and service area.',10);
  if (!$('meta[name="description" i]').attr('content')?.trim()) add('description_missing','The returned HTML has no meta description.','Write a concise service and location description for search previews.',5);
  if (input.url.startsWith('http:')) add('http_only','The final checked URL uses HTTP.','Verify HTTPS availability and configure HTTPS redirects.',10);
  audit.priority=audit.score >= 60 ? 'high' : audit.score >= 25 ? 'medium' : 'low';
  return audit;
}
