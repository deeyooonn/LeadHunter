import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { supabaseServer } from '@/lib/supabase';
import { normalizeEmail } from '@/lib/outreach-core';

export const runtime = 'nodejs';

function confirmationPage(token: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe</title><body style="margin:0;background:#111;color:#eee;font:16px system-ui;display:grid;min-height:100vh;place-items:center"><main style="max-width:440px;padding:32px;border:1px solid #333;border-radius:16px;background:#191919"><h1 style="font-size:22px">Email preferences</h1><p>Confirm that you want to stop future emails from this sender.</p><form method="post"><input type="hidden" name="token" value="${token}"><button style="background:#ddd;color:#111;padding:12px 18px;border:0;border-radius:8px;font:inherit">Unsubscribe</button></form></main></body></html>`;
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') ?? '';
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return new NextResponse('Invalid unsubscribe link.', { status: 404 });
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { data, error } = await supabaseServer.from('outreach_drafts').select('id').eq('unsubscribe_token_hash', tokenHash).maybeSingle();
  if (error || !data) return new NextResponse('This unsubscribe link is invalid or already used.', { status: 404 });
  return new NextResponse(confirmationPage(token), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') ?? '';
    let token = '';
    if (contentType.includes('application/json')) token = String((await request.json()).token ?? '');
    else token = String((await request.formData()).get('token') ?? request.nextUrl.searchParams.get('token') ?? '');
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return new NextResponse('Invalid unsubscribe link.', { status: 404 });

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const { data: draft, error } = await supabaseServer.from('outreach_drafts').select('id,email').eq('unsubscribe_token_hash', tokenHash).maybeSingle();
    if (error || !draft) return new NextResponse('This unsubscribe link is invalid or already used.', { status: 404 });

    const email = normalizeEmail(draft.email).email;
    const { error: suppressionError } = await supabaseServer.from('outreach_suppressions').upsert({ email, reason: 'unsubscribe', source: 'unsubscribe_link' }, { onConflict: 'email' });
    if (suppressionError) return new NextResponse('Could not record the opt-out. Please try again.', { status: 503 });
    await supabaseServer.from('outreach_drafts').update({ status: 'UNSUBSCRIBED', send_after: null, updated_at: new Date().toISOString() })
      .eq('email', email).in('status', ['DRAFTED', 'APPROVED', 'QUEUED', 'SENT', 'DRY_RUN', 'REPLIED']);
    await supabaseServer.from('outreach_send_events').insert({ draft_id: draft.id, email, event_type: 'unsubscribed' });
    return new NextResponse('You have been unsubscribed.', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  } catch {
    return new NextResponse('Could not process this request. Please try again.', { status: 503 });
  }
}
