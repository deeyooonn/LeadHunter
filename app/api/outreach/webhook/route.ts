import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseServer } from '@/lib/supabase';
import { normalizeEmail } from '@/lib/outreach-core';

export const runtime = 'nodejs';

function authorized(request: NextRequest) {
  const expected = process.env.OUTREACH_WEBHOOK_SECRET;
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!expected || expected.length < 32) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Invalid webhook token.' }, { status: 401 });
  try {
    const body = await request.json();
    const email = normalizeEmail(String(body.email ?? ''));
    const eventType = String(body.eventType ?? '');
    if (!email.valid) return NextResponse.json({ error: 'A valid recipient email is required.' }, { status: 400 });
    if (!['hard_bounce', 'soft_bounce', 'reply', 'unsubscribe'].includes(eventType)) return NextResponse.json({ error: 'Unsupported event type.' }, { status: 400 });

    const { data: draft } = await supabaseServer.from('outreach_drafts').select('id,lead_id').eq('email', email.email)
      .in('status', ['SENT', 'QUEUED', 'DRY_RUN', 'REPLIED']).order('created_at', { ascending: false }).limit(1).maybeSingle();
    const stopReply = eventType === 'reply' && /^(?:\s)*(?:stop|unsubscribe|remove|opt[ -]?out|cancel)(?:\b|\s|$)/i.test(String(body.replyText ?? ''));
    const effectiveType = stopReply ? 'unsubscribe' : eventType;
    const eventName = effectiveType === 'unsubscribe' ? 'unsubscribed' : effectiveType;

    if (effectiveType === 'hard_bounce' || effectiveType === 'unsubscribe') {
      const { error: suppressionError } = await supabaseServer.from('outreach_suppressions').upsert({
        email: email.email,
        reason: effectiveType === 'hard_bounce' ? 'hard_bounce' : 'unsubscribe',
        source: 'provider_webhook',
      }, { onConflict: 'email' });
      if (suppressionError) return NextResponse.json({ error: 'Could not record the suppression.' }, { status: 503 });
      if (effectiveType === 'hard_bounce') {
        await supabaseServer.from('leads').update({ email_validation_status: 'invalid', email_validation_reason: 'hard_bounce', email_validated_at: new Date().toISOString() }).eq('email', email.email);
      }
    }

    if (draft) {
      const status = effectiveType === 'hard_bounce' ? 'BOUNCED' : effectiveType === 'unsubscribe' ? 'UNSUBSCRIBED' : effectiveType === 'reply' ? 'REPLIED' : null;
      if (status) await supabaseServer.from('outreach_drafts').update({ status, send_after: null, updated_at: new Date().toISOString() }).eq('id', draft.id);
    }

    const { error: eventError } = await supabaseServer.from('outreach_send_events').insert({
      draft_id: draft?.id ?? null,
      email: email.email,
      event_type: eventName,
      details: { providerEventId: body.providerEventId ?? null },
    });
    if (eventError) return NextResponse.json({ error: 'Could not record provider event.' }, { status: 503 });

    if (effectiveType === 'hard_bounce') {
      const { data: settings } = await supabaseServer.from('outreach_settings').select('*').eq('singleton', true).single();
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: events } = await supabaseServer.from('outreach_send_events').select('event_type').in('event_type', ['sent', 'hard_bounce']).gte('occurred_at', since);
      const sentCount = events?.filter((item) => item.event_type === 'sent').length ?? 0;
      const bounceCount = events?.filter((item) => item.event_type === 'hard_bounce').length ?? 0;
      const bounceRate = sentCount ? bounceCount / sentCount : 0;
      if (settings && sentCount >= settings.bounce_pause_minimum && bounceRate >= Number(settings.bounce_pause_threshold)) {
        await supabaseServer.from('outreach_settings').update({ paused: true, updated_at: new Date().toISOString() }).eq('singleton', true);
      }
    }

    return NextResponse.json({ received: true, eventType: eventName });
  } catch {
    return NextResponse.json({ error: 'Could not process provider event.' }, { status: 503 });
  }
}
