# Build Log

## Step 1: State and Logs (2026-12-29)

Status: complete, awaiting operator review.

### Environment

- Workspace was empty. New project created at the workspace root.
- Node.js 24.16.0, npm 11.13.0, Windows.
- Next.js 16.5.3, React 19.3.1, Tailwind CSS 4.3.3, shadcn/ui (Radix, nova preset), Drizzle ORM 0.45.4, better-sqlite3 13.2.0, Zod 4.6.7, Vitest 5.1.2.

### Decisions

- better-sqlite3 is the SQLite driver. All database access is in `src/lib/db/`; callers use the repository returned by `openStore()` or `getStore()`.
- Disabled Next.js `cacheComponents` so the dashboard always reads live data. System fonts avoid a network fetch at build time.
- Timestamps are ISO 8601 UTC strings. `source_date` and `signal_date` are UTC `YYYY-MM-DD`.
- Migrations: `0000_init.sql` creates tables, unique indexes and CHECK constraints. `0001_guards.sql` adds triggers for append-only events and suppression.
- Opening the store applies pending migrations.
- Each mutation runs in an immediate transaction with its event. An unexpected error rolls back, writes a separate `failed` event and rethrows.
- Validation problems return a `rejected` result and log a `rejected` event.
- Duplicate imports keep the existing record unchanged. `updateAccount` ignores blank values.
- CSV import handles each row in its own transaction. Row numbers count the header as row 1.
- Demo data lives in `data/demo.db` and is viewed with `npm run dev:demo`.
- The Errors card counts `rejected` and `failed` events.
- UI actions use `GTM_OPERATOR` as actor, defaulting to `operator`.
- Step 2 placeholders: `discovery` and `enrichment` run kinds, `listProcessingQueue()`, and an unused `EXA_API_KEY` in `.env.example`.

### Suggested additions to future prompts

These cases were not specified. The behavior below is what Step 1 implements.

1. Person key: profile URL, else email, else `account domain + normalized name`. Matches are also checked by profile URL, email, and same name at the same account. Conflicting identifiers are rejected.
2. Signal key: account domain, signal type, signal date and normalized source URL.
3. Source URLs are stored in canonical form: lowercase host, no fragment, no trailing slash. Query strings are kept.
4. URLs with embedded credentials or secret-like query parameters are rejected.
5. Domains with ports, credentials, IP addresses or non-http(s) schemes are rejected.
6. A suppressed domain also suppresses its subdomains and any email at that domain.
7. Dates must be `YYYY-MM-DD` or an ISO timestamp with a zone, from 1990 up to one day after the current UTC date.
8. `segment` is optional on accounts. `name`, `source_url` and `source_date` are required.
9. CSV files with missing, unknown or duplicate columns fail the whole run. Limits are 1 MB and 1,000 rows.
10. A verification status other than `unchecked` requires an email. If `verified_at` is omitted, the time of recording is used.
11. Only `valid` emails are ELIGIBLE. `invalid` and suppressed are BLOCKED. All others are HOLD.
12. Opportunities are `queued` only for ELIGIBLE people on active accounts, `held` for HOLD, and rejected for BLOCKED. Person and signal must share an account.
13. Account statuses: `new`, `qualified`, `held`, `disqualified`. Only `new` and `qualified` enter the processing queue.
14. Suppression entries cannot be removed in Step 1.
15. Runs also count suppressed rows.
16. CSV exports prefix formula-like cells with an apostrophe.

### Verification

- `npm install`: succeeded.
- `npm run db:migrate`: migrations applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 35 tests passed in 3 files.
- `npm run build`: succeeded.
- `npm run db:seed-demo` and `npm run export -- --demo`: succeeded. Generated demo and export files were removed afterward.
- Browser check on a temporary database: empty states, CSV import, suppression, outcome filter, Ctrl+K search and invalid CSV error all worked.

### Known limitations

- People, signals and opportunities have repository functions but no UI.
- There is no function yet to update a person's email or verification status.
- Timeline shows the latest 100 events per filter.
- The app has no authentication and is intended for local use.
- `npm audit` reports 4 moderate findings from an esbuild dependency of the dev-only `drizzle-kit`.

## Step 2: Exa Discovery and Signals (2026-12-29)

Status: implemented and tested with fixtures. Live Exa verification is pending `EXA_API_KEY`.

### Schema additions (`drizzle/0002_discovery_signals.sql`)

- New `provider_raw_logs` table: `id`, `run_id`, `provider`, `endpoint`, `operation`, `query_or_domain`, `request_summary_json`, `response_json`, `http_status`, `created_at`. Append-only by trigger.
- `signals`: added `evidence_kind`, `fit_score`, `timing_score`, `strength_score`, `source_score`, `total_score`, `why_now`, `raw_log_id`.
- `signals_natural_unique` was replaced by `signals_dedupe_unique` on (`account_id`, `source_url`, `signal_type`).
- `accounts`: added `icp_fit_score`, `icp_fit_reasoning`, `raw_log_id`.
- Score ranges are enforced by insert triggers so existing tables were not rebuilt.

### Decisions

- Shared rules (suppression, caps, raw logging, validation, scoring, dedupe) live in `src/lib/providers/pipeline.ts`. `ExaDiscoveryProvider` and `ExaSignalProvider` only build requests and parse responses.
- `GTM_PROVIDER` selects the provider in `src/lib/providers/index.ts`.
- Exa uses `exa-js` 2.31.0 with `type: "deep"` by default. `EXA_SEARCH_TYPE=deep-reasoning` is accepted, though the SDK marks it legacy.
- Output schemas stay within Exa's limit of 10 properties and depth 2. Page contents are not requested.
- `cap_reached` is an event `action` with outcome `held`, which avoids rebuilding the append-only `events` table.
- All Step 2 runs use the existing `discovery` run kind. The operation is recorded in the `run.start` event.
- Caps default to 10 calls per run and 15 accounts per discovery. Invalid values use the defaults, and both are clamped at 50.
- Each UI click is one run. Caps apply per run only.
- Failed calls count against the cap and are not retried. A batch continues with the next account after a failure.
- Scoring (`src/lib/scoring/signals.ts`):
  - Fit (0-40): half from the provider ICP score, half from the signal type.
  - Timing (0-25): 25 within 7 days, falling to 0 after 180 days.
  - Strength (0-20): first_hand 14, reported 10, inferred 4, plus 2 per other signal up to 6.
  - Source (0-15): company domain 15, code hosts and explorers 13, major news 11, social 7, other 5.
- Scores are stored when the signal is created and are not recomputed later.
- Live provider calls are disabled on the demo dataset.

### Edge cases

1. Discovered accounts still need a dated source. If Exa omits `source_date`, the matching search result's `publishedDate` is used; otherwise the account is rejected.
2. Signals never borrow a date from search results. A missing `signal_date` is rejected.
3. Unknown signal types are rejected. Missing evidence kinds are treated as `inferred`.
4. At most 10 signals are processed per lookup, searching the last 90 days.
5. Accounts without an ICP score use a neutral 50 for the Fit calculation.
6. Held or disqualified accounts are not traced.
7. A trace by query keeps the first usable company.
8. Signal URLs are validated for format only. The app does not fetch them to confirm they load.

### Manual trace

`EXA_API_KEY` was not configured and the Exa MCP plugin required authentication, so no live company was traced.
`npm run trace:one -- --dry-run` ran against fictional fixtures in an in-memory database: `nova-vault.example` was created, two signals were kept (scores 92 and 69) and one was rejected with "no link, no signal".

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 53 passed (35 Step 1, 18 Step 2).
- `npm run build`: succeeded.
- Browser check against a local fake Exa server and a temporary database: Discover, Trace Signals, the signals drawer and the raw response viewer worked.

## Step 3: Contact Enrichment and Email Verification (2026-12-29)

Status: implemented and tested with fixtures. Live enrichment is pending `PROSPEO_API_KEY` or `HUNTER_API_KEY` and `MILLIONVERIFIER_API_KEY`.

### Schema additions (`drizzle/0003_enrichment.sql`)

- New `enrichment_attempts` table: `id`, `run_id`, `account_id`, `person_id` (nullable), `stage`, `provider_name`, `status`, `result_summary`, `verdict`, `raw_response_json`, `created_at`. Append-only by trigger.
- `people`: added `email_source`, `email_found_at`, `dropped_email`, `dropped_at`. `email_verification_status`, `verified_at`, `source_url` and `checked_at` already existed.
- Unique indexes on (`account_id`, `profile_url`) and (`account_id`, `lower(trim(name))`).
- Triggers stop a `valid` email from being overwritten and stop suppressed emails from being written.

### Decisions

- Contactability is derived by `getContactability(person)` in `src/lib/domain/contactability.ts`, re-exported from `src/lib/enrichment/waterfall.ts`. Suppressed people are `BLOCKED`.
- The Step 1 `evaluateContactability` now wraps `getContactability`, so only `valid` emails can be queued.
- An account qualifies when marked `qualified` or when its top signal score is at least `MIN_SIGNAL_SCORE_FOR_ENRICHMENT` (default 60). `enrich:one` bypasses that threshold. Held, disqualified and suppressed accounts are never enriched.
- `MAX_ENRICHMENTS_PER_RUN` counts people sent through the waterfall. Defaults are 10 per run and 3 people per account, clamped at 50 and 10.
- The waterfall stops at the first usable email. Misses, errors, shared inboxes, malformed addresses, free-mail addresses and previously dropped addresses move to the next finder.
- A suppressed email or a provider opt-out stops the waterfall for that person.
- Invalid emails are cleared from `email` and kept in `dropped_email`, because the existing `people` constraint requires `unchecked` when `email` is empty.
- If the verifier fails, the found email is not stored.
- People discovery uses Exa. Finders are Prospeo then Hunter, reorderable with `EMAIL_FINDER_ORDER`. The verifier is MillionVerifier.
- Bounce health uses logged `email.hard_bounce` / `email.sent` events once sends exist. Until then it estimates the share of stored emails marked `invalid`. It warns at 2% or more.
- Dry runs use fictional fixtures in an in-memory database. The UI switches to a dry run when keys are missing or the demo dataset is active.

### Edge cases

1. People without a valid `source_url` or `checked_at` are rejected. An invalid `profile_url` is stored as empty.
2. A rerun refreshes `source_url`, `checked_at` and title, and keeps the first stored `profile_url`.
3. `MAX_PEOPLE_PER_ACCOUNT` also counts people already stored for the account.
4. A stored `unchecked` email is verified directly without calling finders.
5. `catch_all` and `unknown` emails are searched again on a rerun.
6. An email that already belongs to another person is rejected.
7. MillionVerifier `disposable` maps to `invalid`; unrecognized results map to `unknown`.
8. Masked finder results are treated as misses. API keys are redacted from stored responses.
9. Exa people results are not independently checked for current employment. `checked_at` records when the search ran.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- Vitest: 85 passed (35 Step 1, 18 Step 2, 32 Step 3).
- `npm run build`: succeeded.
- `npm run enrich:one -- nova-vault.example --dry-run`: Alice Fixture `ELIGIBLE`, Bob Fixture `HOLD` (`catch_all`), Cara Fixture `NOT_READY` after `hello@` was skipped.
- Browser check on a temporary database: Contacts, Waterfall Trail, raw responses, the dry-run drawer, Bounce Health and suppression blocking worked.
