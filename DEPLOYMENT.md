# Deployment notes

Live application URL: https://leadhunter-snowy.vercel.app
Source repository: https://github.com/deeyooonn/LeadHunter

This repository is connected to the Vercel `leadhunter` project. Pushes to `main` trigger production deployments; inspect the latest deployment status in Vercel after pushing. The live site remains the previously deployed LeadHunter release.

## Before deploying these changes

### Iowa pilot release gate

The `feat/iowa-website-audits` branch is not production-ready until migration `003_us_city_audits.sql` is applied and verified on the intended database. Production and preview currently have the Supabase URL, anonymous key, and server service-role key configured; checking their presence does not verify their values or database connectivity.

Use the read-only `supabase/checks/us_pilot_preflight.sql` to check the target database before applying migration 003. Record existing lead/draft/suppression/event counts and preserve those rows. Migration 003 adds only the website audit column, city cache, service leases, and narrowly granted functions; it does not modify existing lead records or outreach settings.

After migration, verify that `discovery_city_cache`, `discovery_service_leases`, `claim_discovery_service`, and `release_discovery_service` exist with the intended service-role-only permissions. Verify the `website_audit` column on `leads`. Then deploy the feature branch to preview and perform one manual Des Moines search, a cached repeat, and one selected website audit. Confirm that no contacts, suppression records, or outreach flags were reset. Keep production on the existing release until these checks pass.

The pilot uses Supabase as specified in the US audit brief; it does not implement the separate Firebase migration. See README for OSM limits, environment configuration, and local fixture tests. No real outreach should be triggered during release validation.

### Existing application prerequisites

1. Apply `supabase/migrations/002_outreach.sql` after `001_create_leads.sql`. The current discovery route writes the new category/location/email-validation fields; outreach endpoints require the new tables.
2. Configure the required Supabase variables in Vercel's encrypted server environment. Keep the service role key server-only.
3. Configure `OUTREACH_ADMIN_TOKEN`, `OUTREACH_WEBHOOK_SECRET`, and `CRON_SECRET` as server-only secrets. The admin and webhook tokens must be at least 32 characters.
4. Add `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` only if AI draft generation is wanted.
5. Keep outreach dry-run mode until an email provider, mailbox, and sender domain are selected and a provider adapter is added.
6. The configured Vercel Cron runs once daily for Hobby compatibility. It processes one queued item per invocation and does not send while the dry-run adapter is active. Use a supported plan or another scheduler for minute-level dispatch.

The site can build without Supabase credentials, but database-backed actions will not work until configuration and migrations are applied. See [OUTREACH_SETUP.md](OUTREACH_SETUP.md) for details.
