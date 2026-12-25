import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canQueueDraft,
  buildDraftPrompt,
  chooseNextSendAt,
  choosePreferredEmail,
  isSuppressed,
  normalizeEmail,
  parseDraftResponse,
  validateEmailMx,
} from '../lib/outreach-core.ts';

test('normalizes email addresses and rejects malformed syntax', () => {
  assert.deepEqual(normalizeEmail('  Info@Shop.ph  '), {
    email: 'info@shop.ph', valid: true, reason: null,
  });
  assert.equal(normalizeEmail('not-an-email').valid, false);
});

test('rejects junk and placeholder email addresses', () => {
  for (const email of ['noreply@shop.ph', 'person@example.com', 'logo.png@shop.ph']) {
    assert.equal(normalizeEmail(email).valid, false, email);
  }
});

test('MX validation accepts a domain with mail exchangers and rejects one without them', async () => {
  const lookup = async (domain) => domain === 'shop.ph' ? [{ exchange: 'mx.shop.ph' }] : [];
  assert.equal((await validateEmailMx('owner@shop.ph', lookup)).valid, true);
  assert.equal((await validateEmailMx('owner@no-mail.ph', lookup)).reason, 'no_mx');
});

test('MX lookup errors remain unknown instead of being treated as valid', async () => {
  const result = await validateEmailMx('owner@shop.ph', async () => { throw new Error('temporary DNS error'); });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'mx_lookup_failed');
});

test('prefers a role inbox over a personal email when selecting an extracted address', () => {
  assert.equal(choosePreferredEmail(['jane@shop.ph', 'contact@shop.ph', 'info@shop.ph']), 'info@shop.ph');
});

test('suppression matching is case-insensitive and whitespace-tolerant', () => {
  assert.equal(isSuppressed(' Contact@Shop.ph ', ['contact@shop.ph']), true);
  assert.equal(isSuppressed('owner@shop.ph', ['contact@shop.ph']), false);
});

test('only approved, validated, unsuppressed drafts under the daily cap can queue', () => {
  const base = { status: 'APPROVED', emailValid: true, suppressed: false, sentToday: 0, dailyCap: 10, paused: false };
  assert.equal(canQueueDraft(base), true);
  assert.equal(canQueueDraft({ ...base, status: 'DRAFTED' }), false);
  assert.equal(canQueueDraft({ ...base, suppressed: true }), false);
  assert.equal(canQueueDraft({ ...base, sentToday: 10 }), false);
  assert.equal(canQueueDraft({ ...base, paused: true }), false);
});

test('randomized queue times stay inside the configured delay window', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  assert.equal(chooseNextSendAt(start, 60, 180, () => 0).toISOString(), '2026-01-01T00:01:00.000Z');
  assert.equal(chooseNextSendAt(start, 60, 180, () => 1).toISOString(), '2026-01-01T00:03:00.000Z');
});

test('accepts only a bounded JSON subject and plain-text body from the drafting model', () => {
  const body = 'Hello there, I am reaching out about your business and the website listed for it. I build small tools for local teams and would be glad to share a short overview if improving customer follow-up is something you are considering. Would a brief conversation next week be useful? Reply STOP to opt out of future emails. Thanks for your time, and no worries if this is not relevant.';
  assert.deepEqual(parseDraftResponse(JSON.stringify({ subject: 'A quick question', body })), {
    subject: 'A quick question', body,
  });
  assert.throws(() => parseDraftResponse('Here is your email: {"subject":"Hi","body":"Hello"}'));
  assert.throws(() => parseDraftResponse('{"subject":"Hi","body":"<b>Hello</b>"}'));
});

test('draft prompt limits the model to the supplied lead and sender details', () => {
  const prompt = buildDraftPrompt({
    lead: { businessName: 'Northside Shop', category: 'electronics', city: 'Bustos', websiteStatus: 'CUSTOM_WEBSITE', website: 'https://shop.example.ph' },
    sender: { name: 'Dionel', offer: 'A simple booking site' },
  });
  assert.match(prompt, /Northside Shop/);
  assert.match(prompt, /Dionel/);
  assert.match(prompt, /Do not infer or invent/);
});
test('a null MX record explicitly means the domain does not accept mail', async () => {
  const result = await validateEmailMx('hello@business.ph', async () => [{exchange:'.',priority:0}]);
  assert.equal(result.valid,false);
});
