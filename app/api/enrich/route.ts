import { NextRequest, NextResponse } from 'next/server';
import * as cheerio from 'cheerio';
import type { WebsiteStatus, EnrichResponse } from '@/types/lead';
import { choosePreferredEmail, validateEmailMx } from '@/lib/outreach-core';
import { fetchPublicUrl, readBoundedText } from '@/lib/safe-url';
import { auditWebsite, isSocialUrl } from '@/lib/website-audit';

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

/**
 * Fetch a URL with a timeout and User-Agent header
 */
async function fetchWithTimeout(url: string, timeoutMs = 10000): Promise<Response> {
  return fetchPublicUrl(url, { timeoutMs });
}

/**
 * Normalize a URL — prepend https if no protocol present
 */
function normalizeUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `https://${url}`;
}

/**
 * Extract the first valid email from HTML using Cheerio + Regex
 */
function extractEmail($: cheerio.CheerioAPI): string | null {
  const candidates: string[] = [];
  // Prefer explicit mailto links, then contact areas, then the full page.
  $('a[href^="mailto:"]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const email = href.replace('mailto:', '').split('?')[0].trim();
    if (email) candidates.push(email);
  });

  // Priority 2: Scan footer / contact sections for plain-text email patterns
  const sectionsToSearch = [
    'footer',
    '#footer',
    '.footer',
    '#contact',
    '.contact',
    '[class*="contact"]',
    '[id*="contact"]',
    '[class*="footer"]',
  ];

  for (const selector of sectionsToSearch) {
    const text = $(selector).text();
    if (text) {
      const matches = text.match(EMAIL_REGEX);
      if (matches?.length) candidates.push(...matches);
    }
  }

  // Priority 3: Full body scan as last resort (grab first email found)
  const bodyText = $('body').text();
  const bodyMatches = bodyText.match(EMAIL_REGEX);
  if (bodyMatches?.length) candidates.push(...bodyMatches);
  return choosePreferredEmail(candidates);
}

/**
 * Extract the first Facebook and Instagram URL from all hrefs
 */
function extractSocialLinks($: cheerio.CheerioAPI): {
  facebook_url: string | null;
  instagram_url: string | null;
} {
  let facebook_url: string | null = null;
  let instagram_url: string | null = null;

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';

    if (!facebook_url && href.includes('facebook.com/')) {
      // Normalize and clean the URL
      try {
        const url = new URL(href.startsWith('http') ? href : `https:${href}`);
        facebook_url = url.href;
      } catch {
        facebook_url = href;
      }
    }

    if (!instagram_url && href.includes('instagram.com/')) {
      try {
        const url = new URL(href.startsWith('http') ? href : `https:${href}`);
        instagram_url = url.href;
      } catch {
        instagram_url = href;
      }
    }

    // Early exit once we have both
    if (facebook_url && instagram_url) return false;
  });

  return { facebook_url, instagram_url };
}

/**
 * POST /api/enrich
 * Body: { lead_id: string, website_url: string }
 * Fetches and scrapes the website, then updates the lead in Supabase
 */
export async function POST(request: NextRequest) {
  let lead_id = '';
  let website_url = '';

  try {
    const body = await request.json();
    lead_id = body.lead_id as string;
    website_url = body.website_url as string;

    if (!lead_id || !website_url) {
      return NextResponse.json(
        { error: 'lead_id and website_url are required' },
        { status: 400 }
      );
    }

    const finish = async (result: EnrichResponse, suppressionEmail?: string) => {
      try {
        const { supabaseServer } = await import('@/lib/supabase');
        const existing = await supabaseServer.from('leads').select('website_url,facebook_url,instagram_url').eq('id',lead_id).maybeSingle();
        const expected = existing.data?.website_url ?? existing.data?.facebook_url ?? existing.data?.instagram_url;
        if (existing.error || !expected || normalizeUrl(expected) !== normalizeUrl(website_url)) {
          return NextResponse.json({...result, warning:'Audit available for this session; no matching saved website was updated.'});
        }
        const { error } = await supabaseServer.from('leads').update({
          ...(result.email ? { email:result.email, email_validation_status:result.email_validation_status,
            email_validation_reason:result.email_validation_reason, email_validated_at:new Date().toISOString() } : {}),
          ...(result.facebook_url ? {facebook_url:result.facebook_url} : {}),
          ...(result.instagram_url ? {instagram_url:result.instagram_url} : {}),
          website_status: result.website_status,
          website_audit: result.website_audit,
        }).eq('id', lead_id);
        if (!error) {
          if (result.email_validation_status === 'invalid' && suppressionEmail) {
            await supabaseServer.from('outreach_suppressions').upsert({ email: suppressionEmail.toLowerCase(), reason: 'invalid', source: 'website_enrichment' }, { onConflict: 'email' });
          }
          return NextResponse.json(result);
        }
      } catch {
        // Preserve actual website results when optional storage is unavailable.
      }
      return NextResponse.json({ ...result, warning: 'Database saving is unavailable. These results are available for this session.' });
    };

    const normalizedUrl = normalizeUrl(website_url);

    // ── Attempt to fetch the website ─────────────────────────────────────────
    let html = '';
    let finalUrl = normalizedUrl;
    let httpStatus: number | null = null;
    let contentType = '';
    let website_status: WebsiteStatus = 'CUSTOM_WEBSITE';
    if (isSocialUrl(normalizedUrl)) {
      return finish({email:null,email_validation_status:'unverified',email_validation_reason:null,
        facebook_url:null,instagram_url:null,website_status:'FB_ONLY',
        website_audit:auditWebsite({url:normalizedUrl,status:null,html:''})});
    }
    try {
      const response = await fetchWithTimeout(normalizedUrl, 10000);
      finalUrl = response.url || normalizedUrl;
      httpStatus = response.status;
      contentType = response.headers.get('content-type') ?? '';
      if (response.ok && /html/i.test(contentType)) html = await readBoundedText(response);
      else await response.body?.cancel();
    } catch {
      // Timeouts, DNS failures, and access restrictions are inconclusive.
      httpStatus = null;
    }
    const website_audit = auditWebsite({url:finalUrl,status:httpStatus,html,contentType});
    if (website_audit.outcome === 'broken') website_status = 'DEAD_LINK';
    if (website_audit.outcome === 'social_only') website_status = 'FB_ONLY';
    if (website_audit.outcome !== 'checked') {
      return finish({email:null,email_validation_status:'unverified',email_validation_reason:null,
        facebook_url:null,instagram_url:null,website_status,website_audit});
    }

    const $ = cheerio.load(html);

    const extractedEmail = extractEmail($);
    const emailCheck = extractedEmail ? await validateEmailMx(extractedEmail) : null;
    const email = emailCheck?.valid ? emailCheck.email : null;
    const { facebook_url, instagram_url } = extractSocialLinks($);

    // ── Update the lead in Supabase ───────────────────────────────────────────

    const result: EnrichResponse = {
      website_audit,
      email,
      email_validation_status: emailCheck?.valid ? 'valid' : emailCheck?.reason === 'mx_lookup_failed' ? 'unverified' : emailCheck ? 'invalid' : 'unverified',
      email_validation_reason: emailCheck?.reason ?? null,
      facebook_url,
      instagram_url,
      website_status,
    };

    return finish(result, emailCheck && !emailCheck.valid && emailCheck.reason !== 'mx_lookup_failed' ? emailCheck.email : undefined);
  } catch (err) {
    console.error('[enrich] Unexpected error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'An unexpected error occurred' },
      { status: 500 }
    );
  }
}
