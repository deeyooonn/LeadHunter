# LeadHunter architecture notes

This file reflects the current standalone Next.js application. Historical provider claims and credential values have been removed.

## Request flow

- `app/page.tsx` renders the compact Discovery and Outreach workspace.
- `POST /api/discover` resolves the requested location with Nominatim, queries Overpass, maps OSM points/ways into lead rows, and attempts a Supabase upsert. Database failures preserve the current search results with a visible warning. Failed geocoding no longer substitutes another location.
- `POST /api/enrich` safely fetches public websites with private-address and redirect checks, caps response size, extracts candidate addresses/social links, and validates emails with syntax/junk rules and MX lookup.
- `/api/outreach/drafts` provides authenticated draft generation, editing, approval, skipping, and queueing. AI generation uses only supplied lead fields and sender name/offer, and parses strict JSON output.
- `/api/outreach/dispatch` processes one due queue item, checks approval, MX status, suppression, bounce pause, and daily cap, then uses a provider interface.
- `/api/outreach/unsubscribe` provides a confirmation form and one-click POST endpoint. `/api/outreach/webhook` accepts authenticated generic bounce/reply/unsubscribe events. `/api/outreach/suppressions` manages suppressed addresses.

## Persistence

Apply both migrations in order:

1. `supabase/migrations/001_create_leads.sql`
2. `supabase/migrations/002_outreach.sql`

The second migration adds lead category/location and email-validation fields, outreach drafts and statuses, suppression entries, send events, and settings for the daily cap, randomized delay window, and bounce pause threshold. Browser roles have no direct table access; route handlers use the server-side service key.

## Security and operation

- Supabase, Anthropic, admin, webhook, and cron secrets are server-only.
- Outreach routes require `OUTREACH_ADMIN_TOKEN` (minimum 32 characters), except public unsubscribe links and the authenticated webhook.
- `DryRunEmailProvider` is the only provider implementation. It logs metadata and never sends. A real provider must be chosen and implemented before delivery can be enabled.
- Vercel Cron invokes the dispatcher once per minute. Vercel Hobby is limited to daily execution; minute-level queue release needs a supported plan or another scheduler.
- Website checks reject local/private IP destinations and validate every redirect. Response bodies are limited to 2 MiB.
- CSV export neutralizes cells beginning with spreadsheet formula characters.

## Tests

`npm test` runs the built-in Node test suite covering existing demo helpers, email normalization/MX checks, junk filtering and role-address selection, suppression, cap/throttle rules, AI output parsing, public URL handling, tech discovery tags, Supabase configuration, and geocoding failure behavior.
