# Deployment notes

Live application URL: https://leadhunter-snowy.vercel.app
Source repository: https://github.com/deeyooonn/LeadHunter

This repository is connected to the Vercel `leadhunter` project. Pushes to `main` trigger production deployments; inspect the latest deployment status in Vercel after pushing. The live site remains the previously deployed LeadHunter release.

## Before deploying these changes

1. Apply `supabase/migrations/002_outreach.sql` after `001_create_leads.sql`. The current discovery route writes the new category/location/email-validation fields; outreach endpoints require the new tables.
2. Configure the required Supabase variables in Vercel's encrypted server environment. Keep the service role key server-only.
3. Configure `OUTREACH_ADMIN_TOKEN`, `OUTREACH_WEBHOOK_SECRET`, and `CRON_SECRET` as server-only secrets. The admin and webhook tokens must be at least 32 characters.
4. Add `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` only if AI draft generation is wanted.
5. Keep outreach dry-run mode until an email provider, mailbox, and sender domain are selected and a provider adapter is added.
6. The configured Vercel Cron runs once daily for Hobby compatibility. It processes one queued item per invocation and does not send while the dry-run adapter is active. Use a supported plan or another scheduler for minute-level dispatch.

The site can build without Supabase credentials, but database-backed actions will not work until configuration and migrations are applied. See [OUTREACH_SETUP.md](OUTREACH_SETUP.md) for details.
