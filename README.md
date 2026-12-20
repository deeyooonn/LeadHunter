# LeadHunter

## US city audit pilot (prepared locally)

The active discovery interface now targets **Iowa**, initially **Des Moines** and **Waukee**, as separate manual city searches. This is the initial default pending the owner's state preference. There is no statewide, metro-wide, freeform, or global query path. Restaurants/cafes/bars, local trades, salons/barbers, auto repair/car wash, and pet grooming are supported. Only named businesses with a website or contact signal are retained. OSM does not establish revenue, employee count, or whether a business is mid-sized.

The current US brief retains Supabase. This change does **not** complete the separately requested Firebase migration and has **not** been deployed.

### Before deployment

1. Preserve existing leads, drafts, suppressions, and delivery records. Apply `supabase/migrations/003_us_city_audits.sql` after migrations 001 and 002. It adds `website_audit`, a persistent city geocode cache, and shared database leases. No existing leads or outreach records are deleted.
2. Configure `SUPABASE_SERVICE_ROLE_KEY` server-side. Discovery stops with an actionable error when the cache or leases are unavailable; it does not bypass rate controls with an in-memory fallback.
3. Set `OSM_USER_AGENT` to identify the application and a real URL/contact. `NOMINATIM_SEARCH_URL` and `OVERPASS_URL` are configurable server-side. Production uses one Overpass endpoint; rate-limit or timeout errors are not bypassed by rotating mirrors.
4. Verify that hosting supports the discovery route's 120-second execution allowance. The Overpass query declares 60 seconds and its HTTP request aborts after 65 seconds. The shared lease lasts 90 seconds. No further work starts under an expired lease; a failed release blocks new work until expiration.
5. Verify one real city search, its cached repeat, one website audit, and saved results before promotion. No live business searches or outbound messages were performed by the local tests.

### Pipeline

- **Discover:** Structured US city/state geocoding, exact city relation plus a bounded box on every Overpass clause, then a coordinate/city-tag check on returned objects. `nwr` includes nodes, ways, and relations. POST query bodies use `[out:json][timeout:60];` and `out center tags;`. Partial Overpass responses are rejected.
- **Audit:** Inspect bounded public HTML through the existing URL/DNS/redirect protections. Record checked URL, timestamp, HTTP status, evidence, confidence, and suggested service. Social-only URLs and HTTP 404/410 links are distinct from inconclusive failures. Timeouts, 403/429/5xx responses, and JavaScript/access-challenge pages require review. Missing viewport/contact actions and legacy markup are review signals, not proof of a bad design. An old copyright year alone does not mark a site outdated.
- **Review:** Sort by opportunity score, filter high/medium/low/review/unchecked, expand evidence and suggested services, and export them to CSV. Email MX validation is separate from the website audit. Rediscovery keeps saved audit/contact/outreach fields; failed audits do not erase known contact details. The existing outreach system remains separate and in dry-run mode.

Nominatim usage is user-triggered and cached. Shared leases serialize requests across server instances and enforce at least a one-second cooldown after each geocoding request finishes. Read the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) before enabling public use: app-wide maximum one request/second, identifying User-Agent, caching, attribution, no autocomplete/systematic bulk geocoding. Respect [Overpass service limits](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html); use a suitable hosted/self-hosted service for sustained commercial demand. OSM attribution is shown on the results screen.

### Validation

`npm test` includes city isolation, contact retention, website audit classification, PostgreSQL lease permissions/cooldowns, and the existing email, SSRF, and outreach tests. `npm run build` checks production compilation and types. After building, run `python tests/us-pilot-browser.py` (Python Playwright required) for built-app API and desktop/mobile UI checks using only local database/OSM fixtures. The script owns ports 4189 and 4192 and shuts down its test servers. Live Supabase permissions, OSM availability, and production persistence still require deployment validation.

## Existing application background

LeadHunter is a standalone Next.js dashboard for researching local businesses. It discovers places from OpenStreetMap, checks public business websites for contact details, and supports review and CSV export.

- Live app: https://leadhunter-snowy.vercel.app
- Source: https://github.com/deeyooonn/LeadHunter
- Stack: Next.js 15, React 19, TypeScript, Tailwind CSS, Supabase/PostgreSQL, Nominatim, Overpass, Cheerio

## Features

- Search by location and business category, including technology and electronics shops.
- Check public websites for email and social links. Email candidates are syntax and MX checked; only valid addresses appear in the validated-email filter.
- Filter results, copy contact details, and export CSV. Spreadsheet formula prefixes are neutralized in exported cells.
- Create AI outreach drafts from supplied lead and sender facts, edit or regenerate each draft, and explicitly approve before queueing.
- Maintain an address suppression list, process opt-outs and generic provider bounce/reply webhooks, and pause the queue when the hard-bounce rate crosses its configured threshold.
- Run all sending actions in dry-run mode until a real email provider is selected and integrated. The current provider adapter never sends email.

## Local setup

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Apply `supabase/migrations/001_create_leads.sql` and `supabase/migrations/002_outreach.sql` to the Supabase project before using persistence and outreach. The app builds without Supabase credentials, but database-backed routes need the environment below.

```text
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
OUTREACH_ADMIN_TOKEN=
OUTREACH_WEBHOOK_SECRET=
CRON_SECRET=
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=
```

Keep the Supabase service-role key, Anthropic key, admin token, webhook secret, and cron secret server-side. The outreach admin token must contain at least 32 characters. Sender name and offer are entered in the Outreach screen and held in the current browser session.

Run `npm test` for the unit tests and `npm run build` for a production build. See [OUTREACH_SETUP.md](OUTREACH_SETUP.md) for migration, configuration, webhook, and queue details.

## Current limits

- Nominatim and Overpass are public services and can time out or rate-limit. A failed location lookup now returns an error instead of silently searching Bulacan.
- Supabase must have both migrations applied for the extended lead fields and outreach tables.
- AI drafting requires a server-side Anthropic key and model setting.
- Email delivery is intentionally unavailable until an email provider is chosen. The application currently logs a dry-run result and marks it `DRY_RUN`; it does not deliver messages.
- The queue uses a daily Vercel Cron schedule so it deploys on Vercel Hobby. Hobby dispatches at most one due item per day; minute-level queue dispatch needs a supported plan or another scheduler.
