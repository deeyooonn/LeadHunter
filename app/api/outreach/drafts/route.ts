import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { authorizeOutreach } from '@/lib/outreach-auth';
import { buildDraftPrompt, canQueueDraft, chooseNextSendAt, normalizeEmail, parseDraftResponse, validateEmailMx } from '@/lib/outreach-core';

export const runtime = 'nodejs';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function readSettings() {
  const { data, error } = await supabaseServer.from('outreach_settings').select('*').eq('singleton', true).single();
  if (error) throw new Error('Outreach settings table is unavailable. Apply migration 002_outreach.sql.');
  return data;
}

async function recordEvent(draft: { id: string; email: string }, eventType: string, details: Record<string, unknown> = {}) {
  await supabaseServer.from('outreach_send_events').insert({ draft_id: draft.id, email: draft.email, event_type: eventType, details });
}

async function isAddressSuppressed(email: string) {
  const normalized = normalizeEmail(email).email;
  const { data, error } = await supabaseServer.from('outreach_suppressions').select('email').eq('email', normalized).maybeSingle();
  if (error) throw new Error('Suppression list is unavailable. Apply migration 002_outreach.sql.');
  return Boolean(data);
}

export async function GET(request: NextRequest) {
  const denied = authorizeOutreach(request);
  if (denied) return denied;

  try {
    const [{ data, error }, settings] = await Promise.all([
      supabaseServer.from('outreach_drafts')
        .select('*, lead:leads(id,business_name,address,location_name,business_category,website_status,website_url,email_validation_status,email_validation_reason)')
        .order('created_at', { ascending: false }).limit(200),
      readSettings(),
    ]);
    if (error) return jsonError('Outreach drafts are unavailable. Apply migration 002_outreach.sql.', 503);
    return NextResponse.json({ drafts: data ?? [], settings, dryRun: true });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Could not load outreach drafts.', 503);
  }
}

export async function POST(request: NextRequest) {
  const denied = authorizeOutreach(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const action = String(body.action ?? '');

    if (action === 'generate') {
      const leadId = String(body.leadId ?? '');
      const senderName = String(body.senderName ?? '').trim();
      const senderOffer = String(body.senderOffer ?? '').trim();
      if (!leadId || !senderName || !senderOffer) return jsonError('Choose a lead and enter your sender name and offer first.');
      if (senderName.length > 100 || senderOffer.length > 500) return jsonError('Sender details are too long.');

      const { data: lead, error: leadError } = await supabaseServer.from('leads')
        .select('id,business_name,business_category,location_name,website_status,website_url,email,email_validation_status')
        .eq('id', leadId).single();
      if (leadError || !lead) return jsonError('Lead was not found.', 404);
      if (!lead.email) return jsonError('Enrich this lead and find a usable email before drafting.');

      const emailCheck = await validateEmailMx(lead.email);
      const validationStatus = emailCheck.valid ? 'valid' : emailCheck.reason === 'mx_lookup_failed' ? 'unverified' : 'invalid';
      await supabaseServer.from('leads').update({
        email: emailCheck.email,
        email_validation_status: validationStatus,
        email_validation_reason: emailCheck.reason,
        email_validated_at: new Date().toISOString(),
      }).eq('id', leadId);
      if (!emailCheck.valid) {
        if (validationStatus === 'invalid') {
          const { error: suppressionError } = await supabaseServer.from('outreach_suppressions').upsert({ email: emailCheck.email, reason: 'invalid', source: 'email_validation' }, { onConflict: 'email' });
          if (suppressionError) return jsonError('Could not add this invalid address to the suppression list.', 503);
        }
        return jsonError(validationStatus === 'unverified'
          ? 'Email DNS could not be checked. Retry validation before drafting.'
          : `Email rejected: ${emailCheck.reason}.`);
      }
      if (await isAddressSuppressed(emailCheck.email)) return jsonError('This address is on the suppression list and cannot be drafted.');

      const apiKey = process.env.ANTHROPIC_API_KEY;
      const model = process.env.ANTHROPIC_MODEL;
      if (!apiKey || !model) return jsonError('AI drafting is locked. Configure ANTHROPIC_API_KEY and ANTHROPIC_MODEL on the server.', 503);

      const prompt = buildDraftPrompt({
        lead: {
          businessName: lead.business_name,
          category: lead.business_category,
          city: lead.location_name,
          websiteStatus: lead.website_status,
          website: lead.website_url,
        },
        sender: { name: senderName, offer: senderOffer },
      });
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({ model, max_tokens: 500, messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) return jsonError(`Draft service returned ${response.status}. Check Anthropic configuration.`, 502);
      const responseData = await response.json();
      const text = responseData.content?.find((part: { type?: string; text?: string }) => part.type === 'text')?.text;
      if (typeof text !== 'string') return jsonError('Draft service returned no text.', 502);
      let parsed: { subject: string; body: string };
      try { parsed = parseDraftResponse(text); }
      catch (error) { return jsonError(error instanceof Error ? `Draft was rejected: ${error.message}` : 'Draft output was invalid.', 502); }

      const { data: draft, error } = await supabaseServer.from('outreach_drafts').insert({
        lead_id: leadId,
        email: emailCheck.email,
        subject: parsed.subject,
        body: parsed.body,
        sender_name: senderName,
        sender_offer: senderOffer,
        status: 'DRAFTED',
      }).select('*').single();
      if (error || !draft) return jsonError('Could not save the draft. Check the outreach migration and database connection.', 503);
      if (body.replaceDraftId) {
        await supabaseServer.from('outreach_drafts').update({ status: 'SKIPPED', last_error: 'Replaced by a regenerated draft.' })
          .eq('id', String(body.replaceDraftId)).eq('status', 'DRAFTED');
      }
      return NextResponse.json({ draft });
    }

    if (action === 'edit') {
      const draftId = String(body.draftId ?? '');
      let content: { subject: string; body: string };
      try { content = parseDraftResponse(JSON.stringify({ subject: body.subject, body: body.body })); }
      catch (error) { return jsonError(error instanceof Error ? error.message : 'Draft content is invalid.'); }
      const { data, error } = await supabaseServer.from('outreach_drafts').update({ subject: content.subject, body: content.body, updated_at: new Date().toISOString() })
        .eq('id', draftId).eq('status', 'DRAFTED').select('*').single();
      if (error || !data) return jsonError('Only an unapproved draft can be edited.', 409);
      return NextResponse.json({ draft: data });
    }

    if (action === 'approve' || action === 'skip') {
      const draftId = String(body.draftId ?? '');
      const { data: draft, error: draftError } = await supabaseServer.from('outreach_drafts').select('id,email,status,lead_id').eq('id', draftId).single();
      if (draftError || !draft) return jsonError('Draft was not found.', 404);
      if (draft.status !== 'DRAFTED') return jsonError('Only a draft can be approved or skipped.', 409);
      if (action === 'approve') {
        const { data: lead } = await supabaseServer.from('leads').select('email_validation_status').eq('id', draft.lead_id).single();
        if (lead?.email_validation_status !== 'valid') return jsonError('A valid MX-checked address is required before approval.');
        if (await isAddressSuppressed(draft.email)) return jsonError('This address is suppressed and cannot be approved.');
      }
      const { data, error } = await supabaseServer.from('outreach_drafts').update({
        status: action === 'approve' ? 'APPROVED' : 'SKIPPED',
        approved_at: action === 'approve' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      }).eq('id', draftId).eq('status', 'DRAFTED').select('*').single();
      if (error || !data) return jsonError('Draft changed before the action completed.', 409);
      return NextResponse.json({ draft: data });
    }

    if (action === 'send-one' || action === 'send-approved') {
      const settings = await readSettings();
      if (settings.paused) return jsonError('Outreach is paused because of the bounce safety limit.', 409);
      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);
      const startOfTomorrow = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
      const { count: sentToday, error: countError } = await supabaseServer.from('outreach_send_events').select('id', { count: 'exact', head: true })
        .eq('event_type', 'sent').gte('occurred_at', startOfDay.toISOString());
      if (countError) return jsonError('Could not read today’s send count.', 503);
      const { count: queuedToday, error: queuedCountError } = await supabaseServer.from('outreach_drafts').select('id', { count: 'exact', head: true })
        .eq('status', 'QUEUED').gte('send_after', startOfDay.toISOString()).lt('send_after', startOfTomorrow.toISOString());
      if (queuedCountError) return jsonError('Could not read today’s queue count.', 503);

      let query = supabaseServer.from('outreach_drafts').select('id,email,status,lead_id').eq('status', 'APPROVED').order('created_at', { ascending: true });
      if (action === 'send-one') query = query.eq('id', String(body.draftId ?? ''));
      const { data: drafts, error } = await query;
      if (error) return jsonError('Could not load approved drafts.', 503);
      if (!drafts?.length) return jsonError('No approved draft is available to queue.');

      let queued = 0;
      let cursor = new Date();
      for (const draft of drafts) {
        const { data: lead } = await supabaseServer.from('leads').select('email_validation_status').eq('id', draft.lead_id).single();
        if (!canQueueDraft({ status: draft.status, emailValid: lead?.email_validation_status === 'valid', suppressed: await isAddressSuppressed(draft.email), sentToday: (sentToday ?? 0) + (queuedToday ?? 0) + queued, dailyCap: settings.daily_cap, paused: settings.paused })) continue;
        const dueAt = action === 'send-one' ? cursor : chooseNextSendAt(cursor, settings.min_delay_seconds, settings.max_delay_seconds);
        const { data: queuedDraft, error: queueError } = await supabaseServer.from('outreach_drafts').update({
          status: 'QUEUED', queued_at: new Date().toISOString(), send_after: dueAt.toISOString(), last_error: null,
        }).eq('id', draft.id).eq('status', 'APPROVED').select('id').maybeSingle();
        if (queueError || !queuedDraft) continue;
        await recordEvent(draft, 'queued', { send_after: dueAt.toISOString() });
        queued++;
        cursor = dueAt;
        if (action === 'send-one') break;
      }
      return NextResponse.json({ queued, dailyCap: settings.daily_cap, dryRun: true, message: queued ? 'Queued in dry-run mode. No email will be delivered until a provider is selected.' : 'No eligible approved drafts fit the current safety checks or daily cap.' });
    }

    return jsonError('Unknown outreach action.');
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Outreach action failed.', 500);
  }
}
