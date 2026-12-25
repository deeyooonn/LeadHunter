# Deployment notes

This branch targets Philippine city prospecting and supports a working local SQLite mode. The existing live application is https://leadhunter-snowy.vercel.app. These changes have not been deployed there.

## Local operation

Use Node.js 24 and `npm run start:local` after building. The server binds to `127.0.0.1:3310`; `.data/leadhunter.db` persists leads and audits across restarts. Keep the data folder on persistent storage. A hosted Vercel filesystem is not suitable for this mode.

## Before publishing a hosted version

1. Set `LEADHUNTER_STORAGE=supabase`, with the existing Supabase URL, public anonymous key, and private service-role key. Preserve existing records.
2. Apply migrations 001 and 002 if absent, then `003_us_city_audits.sql`. Despite its historical filename, migration 003 adds the country-neutral audit column, geocode cache, and service leases used by Philippine discovery. Use `supabase/checks/us_pilot_preflight.sql` to inspect readiness. The database checked during this task lacked the audit column and discovery cache; no live schema was changed.
3. Configure appropriate access controls for a hosted lead workspace, plus suitable map providers and an identifying `OSM_USER_AGENT`. Local SQLite and remote Supabase are separate stores; this branch does not automatically sync them.
4. Verify the hosting plan permits the discovery route's 120-second execution allowance. Verify a Philippine city lookup, a saved discovery, website auditing, and rediscovery without losing contacts.
5. Run unit, lint, production build, and browser checks. Deploy to preview before promoting to production. Pushes to the existing `main` branch may automatically deploy; do not merge until hosted storage and access are ready.

Outreach remains optional and separate. Its Supabase tables, admin token, and AI keys must be configured as described in `OUTREACH_SETUP.md`. The email provider remains a dry-run adapter. No live email delivery was enabled or exercised.
