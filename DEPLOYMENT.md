# Deployment notes

Live application URL: https://leadhunter-snowy.vercel.app
Source repository: https://github.com/deeyooonn/LeadHunter

The feature and UI changes in this checkout are local and have not been deployed. The live site remains the previously deployed LeadHunter release.

## Before deploying these changes

1. Apply `supabase/migrations/002_outreach.sql` after `001_create_leads.sql`. The current discovery route writes the new category/location/email-validation fields; outreach endpoints require the new tables.
2. Configure the required Supabase variables in Vercel's encrypted server environment. Keep the service role key server-only.
3. Configure `OUTREACH_ADMIN_TOKEN`, `OUTREACH_WEBHOOK_SECRET`, and `CRON_SECRET` as server-only secrets. The admin and webhook tokens must be at least 32 characters.
4. Add `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` only if AI draft generation is wanted.
5. Keep outreach dry-run mode until an email provider, mailbox, and sender domain are selected and a provider adapter is added.
6. Confirm the deployment plan supports the configured one-minute Vercel Cron schedule or provide another scheduler. The cron endpoint processes one queued email at a time and does not send while the dry-run adapter is active.

The site can build without Supabase credentials, but database-backed actions will not work until configuration and migrations are applied. See [OUTREACH_SETUP.md](OUTREACH_SETUP.md) for details.
