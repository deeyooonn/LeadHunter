# Live city-search fix

The production search for `Baliuag City, Bulacan, Philippines` accepted Nominatim's first match: a Land Bank building in Pulilan (`way/397042465`). Querying technology businesses inside that building returned an empty list. The correct city is Baliwag (`relation/12743688`), whose historical aliases include Baliuag.

The fix removes the city suffix from the lookup query, requests multiple Philippine boundary candidates with aliases and polygons, and validates the original requested name and parent province before searching. A building, wrong province, missing polygon, or ambiguous match is rejected. The map query uses both the validated area and bounding box; returned coordinates are checked against the polygon. The UI shows the resolved location. Incomplete map-provider responses produce an error instead of a false empty result.

Discovery inserts new rows without resetting reviewed contacts or outreach status on existing rows, and supports the current legacy database schema. This targeted fix does not require the pending Supabase migrations for the larger audit-workspace upgrade.

Validation: 24 unit tests, lint, and the production build pass. `python tests/live-discovery-browser.py` passes against the built app with local provider/database fixtures, including the bank regression, city aliases, polygon containment, preserving existing contacts, legacy-schema saving, partial provider failure, and desktop/mobile search. A read-only live Overpass query against the correct city returned 23 named technology listings. Public map coverage and availability still vary.
