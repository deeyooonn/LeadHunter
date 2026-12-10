import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { supabaseServer } from '@/lib/supabase';
import { authorizeOutreach } from '@/lib/outreach-auth';
import { getEmailProvider } from '@/lib/email-provider';
import { normalizeEmail, validateEmailMx } from '@/lib/outreach-core';

export const runtime = 'nodejs';

function matchesSecret(supplied: string, expected: string | undefined) {
  if (!expected) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const cronToken = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const cronAuthorized = matchesSecret(cronToken, process.env.CRON_SECRET);
  if (!cronAuthorized) {
    const denied = authorizeOutreach(request);
    if (denied) return denied;
  }

  try {
    const { data: settings, error: settingsError } = await supabaseServer.from('outreach_settings').select('*').eq('singleton', true).single();
    if (settingsError || !settings) return NextResponse.json({ error: 'Outreach settings are unavailable.' }, { status: 503 });
    if (settings.paused) return NextResponse.json({ processed: 0, paused: true });

    const { count: sentToday, error: countError } = await supabaseServer.from('outreach_send_events').select('id', { count: 'exact', head: true })
      .eq('event_type', 'sent').gte('occurred_at', new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString());
    if (countError) return NextResponse.json({ error: 'Could not check the daily cap.' }, { status: 503 });
    if ((sentToday ?? 0) >= settings.daily_cap) return NextResponse.json({ processed: 0, dailyCapReached: true });

    const { data: draft, error } = await supabaseServer.from('outreach_drafts')
      .select('*')
      .eq('status', 'QUEUED').lte('send_after', new Date().toISOString())
      .order('send_after', { ascending: true }).limit(1).maybeSingle();
    if (error) return NextResponse.json({ error: 'Could not read the send queue.' }, { status: 503 });
    if (!draft) return NextResponse.json({ processed: 0, message: 'No queued email is due.' });

    const normalized = normalizeEmail(draft.email);
    const { data: lead } = await supabaseServer.from('leads').select('email_validation_status').eq('id', draft.lead_id).single();
    const { data: suppression, error: suppressionError } = await supabaseServer.from('outreach_suppressions').select('email').eq('email', normalized.email).maybeSingle();
    if (suppressionError) return NextResponse.json({ error: 'Could not read the suppression list.' }, { status: 503 });
    if (suppression || !normalized.valid || lead?.email_validation_status !== 'valid') {
      const reason = suppression ? 'Address is suppressed.' : normalized.reason ?? 'Address is not MX validated.';
      await supabaseServer.from('outreach_drafts').update({ status: 'FAILED', last_error: reason, send_after: null }).eq('id', draft.id);
      await supabaseServer.from('outreach_send_events').insert({ draft_id: draft.id, email: normalized.email, event_type: 'failed', details: { reason } });
      return NextResponse.json({ processed: 1, failed: true, reason });
    }

    const checked = await validateEmailMx(normalized.email);
    if (!checked.valid) {
      const invalid = checked.reason !== 'mx_lookup_failed';
      if (invalid) await supabaseServer.from('outreach_suppressions').upsert({ email: normalized.email, reason: 'invalid', source: 'dispatch_validation' }, { onConflict: 'email' });
      await supabaseServer.from('outreach_drafts').update({ status: 'FAILED', last_error: checked.reason, send_after: null }).eq('id', draft.id);
      await supabaseServer.from('outreach_send_events').insert({ draft_id: draft.id, email: normalized.email, event_type: 'failed', details: { reason: checked.reason } });
      return NextResponse.json({ processed: 1, failed: true, reason: checked.reason });
    }

    const unsubscribeToken = randomBytes(32).toString('base64url');
    const unsubscribeTokenHash = createHash('sha256').update(unsubscribeToken).digest('hex');
    const unsubscribeUrl = new URL('/api/outreach/unsubscribe', request.url);
    unsubscribeUrl.searchParams.set('token', unsubscribeToken);
    const provider = getEmailProvider();
    const result = await provider.send({
      to: normalized.email,
      subject: draft.subject,
      text: `${draft.body}\n\nUnsubscribe: ${unsubscribeUrl.toString()}`,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl.toString()}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });

    const eventType = provider.mode === 'dry-run' ? 'dry_run' : 'sent';
    const status = provider.mode === 'dry-run' ? 'DRY_RUN' : 'SENT';
    const { error: updateError } = await supabaseServer.from('outreach_drafts').update({
      status,
      unsubscribe_token_hash: unsubscribeTokenHash,
      provider_message_id: result.messageId ?? null,
      sent_at: provider.mode === 'live' ? new Date().toISOString() : null,
      send_after: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    }).eq('id', draft.id).eq('status', 'QUEUED');
    if (updateError) return NextResponse.json({ error: 'Provider accepted the message but its status could not be saved.' }, { status: 503 });
    await supabaseServer.from('outreach_send_events').insert({ draft_id: draft.id, email: normalized.email, event_type: eventType, provider_message_id: result.messageId ?? null });
    return NextResponse.json({ processed: 1, status, dryRun: provider.mode === 'dry-run' });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Queue dispatch failed.' }, { status: 500 });
  }
}
