# LeadHunter — Philippines

Find Philippine businesses with public contact details, check their websites, and export a prospect shortlist. Inspired by [Ugly Site Scraper](https://www.uglysitescraper.com/): city + niche discovery, opportunity ranking, evidence, and contact export. Scores are basic HTML checks, not visual design judgments or a complete SEO audit.

## Start on this computer

Requires **Node.js 24 LTS** and npm. Double-click `Start-LeadHunter.cmd`, or run:

```sh
npm ci
npm run build
npm run start:local
```

Open **http://127.0.0.1:3310**. No API key or database account is required for local discovery, website checks, or exports. The server binds only to your computer. Stop it with Ctrl+C in the terminal that started it.

1. Select a province/region, city/municipality, and business type. Each search is limited to that city's exact boundary.
2. Review the results. **Social page only** and **No website** filters can surface possible website projects; verify the business does not already have a separate website.
3. Click **Audit websites** to check visible, unaudited websites with two workers. **Stop checks** cancels active browser requests and retains completed results. Individual **Audit** buttons can retry a result.
4. Expand the opportunity findings. Open the website, Facebook, Instagram, or map link to verify the evidence and business before contacting it.
5. Apply your filters and **Export CSV**. Only the visible shortlist is exported, including evidence and suggested services. **Saved leads** reloads the results accumulated across searches.

## Saving and scanning

- Leads, contacts, and audits persist in `.data/leadhunter.db` on this computer. Refreshing or restarting restores them. Rediscovery does not overwrite reviewed contacts or audits. Back up the whole `.data` directory with the app stopped, or export CSV.
- Philippine city lookups are cached for 30 days. Successful map searches are cached for 15 minutes. Failed searches do not erase saved results or become cached successes.
- SQLite leases coordinate city/map requests between local server processes. A running request and its cooldown prevent another request to the same provider.
- Website checks inspect the homepage and up to three linked contact/about pages on the same origin. Structured email/telephone data and Philippine mobile numbers are supported. Website requests enforce public DNS/address checks, redirect checks, response-size limits, and timeouts.
- A failed request or blocked/JavaScript-only page is **Needs manual review**, not proof of a broken website. Social profiles are linked and classified without scraping their pages.
- Email MX checks show whether the domain advertises mail servers; they do not prove the mailbox exists or that delivery will succeed. Unverified and invalid candidates remain visibly unvalidated.
- Automatic outreach is not required for this workflow. The separate Outreach tab retains the previous Supabase/AI configuration requirements and dry-run delivery adapter; local SQLite leads are not synced to it. No emails are sent by discovery or auditing.

## Data coverage and providers

Discovery uses OpenStreetMap, not Google Maps. Some businesses have no mapped contacts and are omitted; counts are not an inventory of every business in a city. Public providers can be slow or unavailable. Saved leads and exports still work during an outage.

The existing Nominatim integration uses manual searches, cached boundaries, an identifying User-Agent, and serialized requests with a cooldown greater than one second. It does not use network autocomplete or bulk geocoding. Follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [Overpass service limits](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html). Configure a suitable provider for sustained commercial or multi-user traffic. `NOMINATIM_SEARCH_URL`, `OVERPASS_URL`, and `OSM_USER_AGENT` are configurable; the app does not rotate mirrors on rate-limit errors.

Map data: [© OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright).

## Configuration and hosting

See `.env.example`. Local machines default to SQLite; `LEADHUNTER_DATA_DIR` changes its location. `LEADHUNTER_STORAGE=supabase` selects the existing remote database integration. Vercel requires Supabase and rejects local file storage; migrations 001–003 and server credentials are required. See [DEPLOYMENT.md](DEPLOYMENT.md). This branch does not change the live deployment or migrate existing records.

## Verification

```sh
npm test
npm run lint
npm run build
npm run test:browser
```

Browser tests require Python Playwright and Chromium (`python -m pip install playwright`, `python -m playwright install chromium`). They run the built app with temporary SQLite and local map fixtures on ports 4189/4192. They cover city isolation, cached searches, persistence across restart, social audits, filtered CSV and formula safety, contact retention, stopping the bulk queue, provider failures, mobile layout, and theme persistence. No external scraping or outbound messages occur in these tests.
