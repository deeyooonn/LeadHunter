# Philippines prospecting verification

Verified on Windows with Node.js 24.18.0, using the `fix/philippines-prospecting` worktree.

## Automated checks

- `npm test`: 46 tests passed, zero failures.
- `npm run lint`: no ESLint warnings or errors. Next 15 prints its existing `next lint` deprecation notice.
- `npm run build`: production build, type checking, and lint succeeded.
- `npm run test:browser`: passed against the final production build with local map fixtures and real temporary SQLite. Covers exact Philippine scope, persistent boundary/search caches, lead persistence across a process restart, social auditing, filtered/formula-safe CSV, contact retention, two-worker stop, provider errors, responsive desktop/mobile views, and theme restoration.
- `git diff --check`: no whitespace errors.

## Live checks and usable output

- Nominatim resolved and validated Bacoor, Cavite and Quezon City, Metro Manila. Both boundaries were cached locally. No businesses outside the selected Bacoor polygon were included.
- A live Bacoor all-niches search through the application returned and saved 89 reachable businesses. Mobile-only contacts and social usernames were normalized; 55 records have only a listed social page, rather than a standalone website.
- All four standalone websites in that result were checked: two readable sites (two/three pages inspected), one HTTP missing-page result, and one inconclusive result requiring manual review. No blocked site was described as proven broken.
- After restart, the browser restored all 89 records and exported both all results and a 56-record high-opportunity shortlist. The high group comprises 55 social listings and one missing listed URL; it is a review shortlist, not proof that those businesses need a redesign.
- Live browser smoke check reported zero page errors. CSV files and screenshots are in ignored `artifacts/`; the working database is in ignored `.data/`. Business/contact data is not part of the Git commit.

## Scope and limits

The application runs locally at `http://127.0.0.1:3310`. The original `Client Scrapper` worktree and its uncommitted edits were preserved. Existing hosted Supabase storage was inspected read-only: its audit column and discovery cache are missing. No live schema migration, production deployment, Firebase migration, or outbound email was performed.

OSM coverage and public service availability vary. The saved leads contain observed public business data; verify the business and actual website before outreach. HTML scores are not visual design/complete SEO audits. MX checks are not mailbox-deliverability guarantees. The optional Outreach tab uses the older remote storage/AI configuration and remains separate from local SQLite results.
