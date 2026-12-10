# LeadHunter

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
