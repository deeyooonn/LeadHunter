# Outreach setup

Outreach is gated and remains in dry-run mode. The current code does not include an email delivery provider, so it cannot send real email.

## 1. Apply the database migration

Run `supabase/migrations/002_outreach.sql` after the existing `001_create_leads.sql` in the Supabase SQL editor. This adds email validation fields, outreach drafts and status values, a suppression table, event history, and queue settings. Browser roles are denied direct access; route handlers use the server-only service-role key.

## 2. Configure server environment

Set these variables in `.env.local` for development and in the deployment's encrypted server environment for production:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public client key; browser role remains restricted by RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key for API route database access |
| `OUTREACH_ADMIN_TOKEN` | Private dashboard/API access token; minimum 32 characters |
| `OUTREACH_WEBHOOK_SECRET` | Bearer secret for the generic provider event endpoint; minimum 32 characters |
| `CRON_SECRET` | Authorizes scheduled queue dispatch requests |
| `ANTHROPIC_API_KEY` | Server-only API key for writing drafts |
| `ANTHROPIC_MODEL` | Model name selected by the account owner |

No email sender/provider variables are active. Do not add a provider key until a provider has been selected and its adapter implemented.

## 3. Use the review queue

1. Unlock the Outreach section with the admin token. It is stored only in the current browser session.
2. Enter your actual sender name and offer. They are stored only in the current browser session.
3. In Discovery, enrich leads and wait for a successful MX check. Select **Draft** on a validated address.
4. Read and edit every generated subject and body. The parser requires plain text, about 50–130 words, and an opt-out line. Approve drafts individually.
5. **Send this one** and **Send all approved** queue only approved, MX-checked, unsuppressed messages. In the current dry-run mode, due items are logged as `DRY_RUN`; no email is delivered.

The SQL settings default to a 20-message daily cap, 90–420 second random delays, and a pause at a 5% hard-bounce rate after at least 10 recorded sends. A pause can be resumed in the dashboard after review.

## 4. Queue dispatch

`vercel.json` schedules `GET /api/outreach/dispatch` every minute. It processes at most one due item per invocation. The route accepts either `Authorization: Bearer <CRON_SECRET>` or the admin token. Vercel documents minute-level Cron for Pro and Enterprise; Hobby is limited to once-per-day execution, so minute-level release requires an eligible plan or a separate scheduler. See [Vercel Cron schedule limits](https://vercel.com/i/event-driven-architecture).

## 5. Provider integration contract

Implement an `EmailProvider` adapter in `lib/email-provider.ts` only after selecting a provider. A live adapter must send the supplied `to`, `subject`, plain-text body, and `List-Unsubscribe` / `List-Unsubscribe-Post` headers, then return the provider message ID. Keep the dry-run implementation as the default until real sending has been configured and tested.

The generic event route is `POST /api/outreach/webhook`, authenticated with `Authorization: Bearer <OUTREACH_WEBHOOK_SECRET>`. A provider-specific adapter/webhook must map its payload to this JSON shape:

```json
{"eventType":"hard_bounce","email":"recipient@business.ph","providerEventId":"provider-event-id"}
```

Supported `eventType` values are `hard_bounce`, `soft_bounce`, `reply`, and `unsubscribe`. A reply containing only `STOP`, `unsubscribe`, `remove`, `opt out`, or `cancel` at the start is treated as an unsubscribe. Hard bounces and opt-outs enter the permanent suppression list; a rising hard-bounce rate automatically pauses outreach.

The public unsubscribe route is `POST /api/outreach/unsubscribe?token=...`; its `GET` displays a confirmation page to avoid unsubscribing when automated mail scanners open links. Tokens are random, and only their SHA-256 hashes are stored.
