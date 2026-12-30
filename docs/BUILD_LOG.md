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

## Step 4: GTM Brain and Qualification (2026-12-29)

Status: implemented and tested.

### Brain files

- `gtm-brain/` holds `icp.md`, `signals.md`, `personas.md`, `proof.md`, `voice.md` and `suppression.md`. Each has YAML frontmatter for rules and a Markdown body.
- `src/lib/brain/schemas.ts` validates frontmatter with strict Zod schemas and the `yaml` parser.
- `saveBrainFile` accepts only the six file names, validates before writing, writes atomically and logs `brain_updated`. Rejections log `brain_update_rejected`.
- UI saves fail if the file changed on disk after editing began.
- Proof URLs must be https links on `knoxlabs.io` or `audit.web5.nexus`. Claims cite the specific Knox Labs page where they appear.
- Site Guard, Agent Shield and Ops Hub may appear only in `coming_soon` or `never_pitch`.
- `suppression.md` starts with labeled `.example` placeholders.

### Schema additions (`drizzle/0004_qualification.sql`)

- `accounts`: added `qualification_status`, `qualification_score`, `qualification_reasons_json` and `qualified_at`, guarded by a trigger.
- `runs` gained the `qualification` kind and `events` gained the `brain` entity type. Both tables were rebuilt, and the append-only event triggers were restored.
- Migrations now run with foreign keys off and finish with a foreign key check.

### Decisions

- Suppression sync only adds missing entries. Existing entries are kept, and removing an entry from the file does not unsuppress it.
- Qualification recomputes scores from `icp.md` and `signals.md`. Stored Step 2 signal scores are left unchanged.
- Fit is segment points plus signal weight. The best fresh signal sets the account score.
- Accounts outside the target segments or without a fresh signal are held with a score of 0.
- Disqualifier keywords are matched against the account name, segment, ICP reasoning and signal descriptions.
- `disqualified` and `hold` accounts are blocked from enrichment with `enrichment_blocked_unqualified`. A logged `operatorOverride` can bypass this. Suppression cannot be overridden.
- Live `enrich:one` and the UI Enrich Contacts button re-run qualification first. The UI shows the button only for shortlisted accounts.
- `enrichAccountContacts` keeps the Step 3 rule for accounts that have never been qualified.
- `qualify:batch --seed-25` runs in an in-memory database.

### Edge cases

1. Signal types missing from `signals.md` are ignored. Missing evidence kinds count as `inferred`.
2. An account whose Step 1 status is `disqualified` or `held` keeps that outcome.
3. Keyword disqualifiers can produce false positives. Review the recorded match.
4. `personas.md`, `proof.md` and `voice.md` are validated and exposed for Step 5. Qualification does not use them.
5. Editing brain files does not re-qualify accounts until the next run.
6. The demo dataset edits the same `gtm-brain/` files as the main dataset.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 96 passed (35 Step 1, 18 Step 2, 32 Step 3, 11 Step 4).
- `npm run build`: succeeded.
- `npm run qualify:batch -- --seed-25`: 25 total, 3 suppressed, 4 disqualified, 8 hold, 10 shortlisted.
- On a copy of `data/gtm.db`, `soulboundsecurity.io` was disqualified by `audit_competitor` ("security review services").
- Browser check on a temporary database and brain copy: the funnel, reasons drawer, all six files, diff preview, invalid-edit blocking, saving and suppression sync worked.

## Step 5: Evidence-backed Drafting (2026-12-29)

Status: implemented and tested. No email is sent.

### Schema additions (`drizzle/0005_drafts.sql`)

- New `drafts` table linked to `runs`, `outreach_opportunities`, `accounts`, `people` and `signals`. Status is `pending_review` or `dropped`.
- `pending_review` rows require an opportunity, person, signal, subject, body, both cited URLs, a brief and validator checks, with at most 54 words and 3 sentences.
- A partial unique index allows one non-dropped draft per opportunity.
- `drafts_guard_insert` checks that the links agree and that a pending draft belongs to a shortlisted, unsuppressed account and a `valid` email.
- `runs` gained the `drafting` kind and `events` gained the `draft` entity type. Both tables were rebuilt and the append-only triggers restored.
- Events: `draft.create`, `draft.drop`, `draft.repair`, `cap_reached`.

### Validator rules (`src/lib/drafting/validator.ts`)

- Words: each http(s) URL counts as one word; other whitespace-separated tokens count when they contain a letter or digit. Limit is the lower of 54 and `voice.md`.
- Sentences end at `.`, `!` or `?` followed by whitespace or the end. Dots in URLs, domains and numbers do not split. Limit is the lower of 3 and `voice.md`.
- Banned phrases match case-insensitively at a word start, so suffixed forms are caught. Curly apostrophes are normalized.
- Site Guard, Agent Shield, Ops Hub and anything in `coming_soon` or `never_pitch` are rejected in any spelling with or without spaces or hyphens.
- The first sentence must name the company or domain, give the signal date, use a word from the signal and carry the signal URL.
- The verified proof claim must appear word for word with its proof URL in a later sentence.
- Only the two cited URLs are allowed. Numbers absent from the evidence and customer-claim patterns are rejected.
- The subject is one line of at most 10 words. The draft ends with a question.

### Decisions

- The pre-draft gate runs before any provider call: `suppressed`, `not_shortlisted`, `contact_not_eligible`, `no_link_no_signal`, `no_verified_proof`, `duplicate_opportunity`.
- Gate drops are stored as `dropped` rows without an opportunity. An identical repeat only logs another event. Duplicates only log an event.
- The opportunity and the draft are written in one transaction.
- Proof must be `verified`, cite an allowed URL, contain no TODO, and pass the voice rules.
- Persona is the longest matching title keyword. Unmatched titles use the first persona, marked as fallback.
- Proof is ranked by segment and signal preferences, then word overlap.
- Live providers use the official Anthropic and OpenAI SDKs. `DRAFT_PROVIDER` defaults to `dry-run`.
- Live providers get one repair retry. Provider errors are saved as `dropped` without the raw error text.
- `MAX_DRAFTS_PER_RUN` defaults to 10 with a ceiling of 50. Only drafts that reach generation count.
- `draft:one --dry-run` uses a fictional fixture in memory. The UI saves dry-run drafts to the current database with a Dry-run badge.

### Edge cases

1. A saved dry-run draft blocks a later live draft for the same opportunity.
2. Drafting uses the stored qualification status and rechecks suppression and `icp.md` disqualifiers. It does not re-run qualification.
3. Shared inboxes are treated as `contact_not_eligible`.
4. A dropped draft does not block a later attempt.
5. The grounding check cannot catch every invented claim. Human review is still required.
6. Live Anthropic and OpenAI calls were not exercised because no key is configured.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 116 passed (96 from Steps 1-4, 20 Step 5).
- `npm run build`: succeeded.
- `npm run draft:one -- nova-vault.example --dry-run`: `pending_review`, 32 / 54 words, 3 / 3 sentences, 14 checks passed.
- Browser check on a temporary database: Generate Draft, batch drafting, the research brief panel and drawer, and the Dropped filter worked.
## Step 6: Approval, Sending, Replies and CRM Export (2026-12-29)

Status: implemented and tested. No real email was sent.

### Schema additions (`drizzle/0006_outbound.sql`)

- `approvals`: one append-only decision per draft. `approver_name` is required and rejections need a reason.
- `sends`: unique on `draft_id`. `final_body` must be the approved body followed by the unsubscribe line.
- `replies`: append-only. One `opt_out` and one `hard_bounce` per send.
- `drafts.status` now allows `pending_review`, `approved`, `rejected`, `sent` and `dropped`. A trigger allows only `pending_review` to `approved` or `rejected`, and `approved` to `sent`.
- `sends_guard_insert` rechecks approval, approved content, a `valid` recipient, suppression and the 100-per-day ceiling.
- `people_keep_valid_email` now allows a change to `invalid` only after a logged hard bounce.
- `runs` gained `sending`; `events` gained `approval`, `send` and `reply`.

### Decisions

- Every approval re-runs `validateDraft` on the final text. Any failure blocks approval.
- Generic approver names such as `operator` or `system` are refused.
- Edits are stored on the approval row. The original draft text is kept.
- Only `ENABLE_LIVE_SEND=true` enables live sending. Otherwise `DryRunSendProvider` is always used.
- `ResendSendProvider` needs `RESEND_API_KEY` and `OUTBOUND_FROM_EMAIL`. If live sending is on and either is missing, the send is refused.
- The send row is claimed in the same transaction that rechecks the guards. Live sends start as `failed` with `send in progress` and are finalized once.
- `MAX_SENDS_PER_DAY` defaults to 20 per UTC day and counts dry runs.
- Replies can be logged on dry-run sends, and dry runs count toward bounce health.
- The CRM export includes approved and sent drafts with their latest reply.
- `npm run sandbox` creates four fictional drafts in `data/sandbox.db`. Live sending is disabled on the sandbox and demo databases.

### Edge cases

1. A dry-run send uses up that draft, so it cannot later be sent live.
2. A failed live send is not retried automatically.
3. A rejected draft still holds its opportunity, so it is not redrafted.
4. The unsubscribe line is added after validation and does not count toward the 54-word limit.
5. Approver names are typed by the operator. There is no login.
6. Bounce health warns at 2% but does not stop sending.
7. Live Resend delivery was only tested with a mocked transport.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 130 passed (116 from Steps 1-5, 14 Step 6).
- `npm run build`: succeeded.
- `npm run export:crm`: exit 0, 0 records from `data/gtm.db`.
- Browser check on a temporary database: edit validation, approve, reject, dry-run send, opt-out, hard bounce and CRM export worked.

## Step 7: Inbound speed-to-lead (2026-12-29)

### Schema

- `drizzle/0007_inbound.sql` adds `inbound_leads` with email, domain, a nullable `account_id`, status, enrichment status and duration, route, owner, fallback reason, suppression flag, brief, notification status and error, raw enrichment JSON and UTC timestamps.
- CHECK constraints require an owner and brief on routed leads and a reason on fallbacks. Suppressed or failed leads cannot be `routed`.
- Triggers require new rows to start as `received`, freeze routed leads and forbid deletes.
- `runs` and `events` gained `inbound`; `provider_raw_logs` gained `inbound_lookup`.

### Decisions

- `POST /api/inbound` saves the lead and returns 202. Enrichment runs afterwards through Next.js `after`.
- A repeat email within 5 minutes returns the existing lead and logs `duplicate_inbound`. No second row is written, so the `duplicate` status is only used in the API response.
- Suppressed leads are saved and flagged, skip enrichment (`skipped_suppressed`) and go to the fallback owner. `suppression.md` entries are checked even before they are synced.
- `web3_contracts` and `pre_launch` route to `web3_audit_priority`. `fintech_saas` routes to `security_review`. A fit score of 70 or more sends other leads to `web3_audit_priority`. Everything else is `general_inbound`.
- ICP disqualifiers, a missing brain and unexpected processing errors also fall back to a human.
- Live enrichment uses one Exa `deep-lite` search with only the domain. The returned domain must match and source URLs must be among the cited results.
- `MAX_INBOUND_LOOKUPS_PER_DAY` defaults to 25 live lookups per UTC day, with a ceiling of 100.
- Without `EXA_API_KEY`, and for `.example` domains, only the fictional `nova-vault.example` and `ledger-pay.example` fixtures are used. Other domains fall back. Fixtures are never written to `accounts`.
- Existing accounts keep their values; only a blank segment is filled. A new account needs a dated source.
- The Who line uses a stored contact with the same email. Otherwise it asks for manual verification.
- Slack posting needs `SLACK_INBOUND_WEBHOOK_URL`. Demo and sandbox databases always use dry runs.
- Inbound never creates drafts or sends email.

### Edge cases

1. Leads interrupted by a stopped process are routed to the fallback owner after the next submission, once they are 2 minutes old.
2. A lead whose company source has no date is still routed, but no account is created.
3. `/api/inbound` has no authentication or per-IP rate limit. Only live lookups are capped.
4. Live Exa and live Slack calls were only tested with mocked transports. Whether `deep-lite` fits in 8 seconds is unverified.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 146 passed (130 from Steps 1-6, 16 Step 7).
- `npm run build`: succeeded.
- `npm run inbound:test -- cto@nova-vault.example --dry-run`: routed to `web3_audit_priority` in 1 ms.
- Browser check on a temporary database: invalid email, form submission, background enrichment, gmail fallback, duplicate handling and the brief viewer worked.

## Step 8: Production (2026-12-29)

### Schema

- `drizzle/0008_production.sql` adds `webhook_deliveries` (unique `delivery_key`, append-only) and `weekly_metrics` (one row per Monday UTC week).
- `runs` gained `webhook` and `monday`; `events` gained `webhook` and `metrics`; `provider_raw_logs` gained `monitor_webhook`.
- A trigger blocks sends attached to `monday` or `webhook` runs.

### Decisions

- `verifyExaSignature` accepts Exa's documented `t=<unix>,v1=<hex>` header with a 5-minute window, and plain or `sha256=` hex HMACs of the body.
- Duplicate deliveries are stored under `<key>#duplicate:<uuid>` because `delivery_key` is unique.
- At most 100 invalid-signature delivery rows are stored per day. Every rejection is still logged as an event.
- Webhooks accept a direct `signals` array or an Exa `monitor.run.completed` event. Unknown companies are created only when a domain and company name are given.
- The Monday loop runs suppress, qualify, capped enrichment, dedupe, capped drafting and the metrics snapshot. It does not import the sender.
- Dry runs skip enrichment and use deterministic drafts. The CLI dry run uses fictional data in memory; the dashboard button writes to the current database.
- Live enrichment skips accounts attempted in the last 7 days.
- The cron endpoint runs at most once per ISO week and also accepts `GET` for Vercel Cron.
- `rows_kept` counts unsuppressed accounts shortlisted that week. `drafts_queued` counts non-dropped drafts created that week. Bounces are counted against the week of their send. `replies_count` excludes hard bounces.
- `/api/health` returns 503 when the database or brain files fail.
- Cron alternatives are documented in `README.md` because `vercel.json` cannot hold comments.

### Open items

1. No Exa Monitor was registered and no deployment or scheduled run was performed.
2. The receiver checks one webhook secret, while Exa issues one per monitor.
3. The dashboard has no authentication and must be protected before public deployment.
4. Vercel deployment needs a move off local SQLite.
5. The Monday run lock only covers one process.

### Verification

- `npm run db:migrate`: applied to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 157 passed (146 from Steps 1-7, 11 Step 8).
- `npm run build`: succeeded.
- `npm run monday:run -- --dry-run`: 4 drafts queued, 0 emails sent.
- Browser and endpoint check on a temporary database: health, signed and duplicate webhooks, 401 responses and the Weekly & Ops tab worked.

## Hunter.io v2 and ZeroBounce v2 integration (2026-12-30)

Status: implemented and tested with mocked HTTP. Live paid calls were not made in Vitest.

### Decisions

- Layer 02 keeps the existing `PeopleDiscoveryProvider`, `EmailFinderProvider` and `EmailVerifierProvider` interfaces. Hunter and ZeroBounce sit behind those adapters.
- Hunter Email Finder sends `first_name` and `last_name`, uses a 10s timeout and the `X-API-KEY` header, and drops shared inboxes before returning a hit.
- People discovery asks Exa first. Hunter Domain Search (`type=personal`) runs only when Exa returns no decision-makers. Titles are matched against `gtm-brain/personas.md`. `linkedin` or `sources[0].uri` is stored as `source_url`.
- Email finder order stays `prospeo,hunter` unless `EMAIL_FINDER_ORDER` changes it. Finders without a key are skipped. The waterfall stops at the first usable email and never guesses.
- Verifier auto-selection: `ZEROBOUNCE_API_KEY` first, then Hunter Email Verifier if ZeroBounce is unset, then MillionVerifier if that legacy key is the only verifier key. `--dry-run` still uses fixtures.
- ZeroBounce `catch-all` maps to `catch_all` (HOLD). `spamtrap`, `abuse` and `do_not_mail` map to `invalid` (DROP_EMAIL). `{ error }` bodies and HTTP 429 become non-secret failures and leave the email unchecked.
- ZeroBounce puts `api_key` in the query string. Request URLs are never stored. Keys are redacted from attempts, events, raw logs, health output and thrown errors.
- `GET /api/health` reports `exaConfigured`, `hunterConfigured` and `zerobounceConfigured` as booleans. Workspace and Weekly & Ops show Live or Dry-run for those three providers.
- Inbound company lookup falls back to Hunter `GET /companies/find` only when Exa misses and `HUNTER_API_KEY` is set.
- `.gitattributes` keeps `gtm-brain/*.md` on LF so the existing Windows checkout does not break the Step 4 frontmatter test.

### Verification

- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 166 passed (157 existing, 9 Hunter/ZeroBounce).
- `npm run build`: succeeded.
- Vitest used mocked `fetch` only. No live Hunter or ZeroBounce calls were made.

## Step 9: GTM Agent rebrand, workspaces, onboarding (2026-12-30)

Status: complete, awaiting operator review.

### Decisions

- UI titles, metadata, inbound copy and default labels use **GTM Agent**, or the active workspace `product_name`. Default `gtm-brain/*.md` still holds the original workspace rules, including its verified claims.
- Migration `drizzle/0009_workspaces.sql` creates `workspaces` and `workspace_state`, seeds `default` / `Default Workspace` / `GTM Agent`, adds `workspace_id TEXT NOT NULL DEFAULT 'default'` to core tables, and rebuilds uniqueness as `(workspace_id, domain)`, `(workspace_id, type, value)` and `(workspace_id, week_start)`.
- SQLite cannot drop a unique constraint in place, so `0009` drops the old unique indexes and creates composite ones. Existing `'default'` rows stay in place.
- Suppression and opportunity insert triggers now match `s.workspace_id = NEW.workspace_id`.
- `getActiveWorkspaceId()` reads AsyncLocalStorage, then `GTM_WORKSPACE_ID`, then persisted `workspace_state`, then `default`. The cookie `gtm_workspace` is applied on dashboard, inbound and workspace actions. Auth in Step 15 plugs into this one resolver.
- Non-default brains live in `gtm-brain/workspaces/<slug>/`. Slugs must match `/^[a-z0-9-]+$/`. The folder is gitignored.
- Proof URLs are any https link without credentials or a port, so a new workspace can cite its own site. Coming-soon and do-not-pitch terms are read from that workspace's `proof.md` `coming_soon` and `voice.md` `never_pitch`.
- `validateDraft` still reports `coming_soon_product` for existing tests and also reports `do_not_pitch_violation`.
- `workspace_created` is logged with entity type `brain` because the events CHECK list does not include `workspace`.
- Product onboarding can prefill a tagline from Exa when `EXA_API_KEY` is set. A missing page or unset key stays manual. Prefill never writes proof claims.
- No login, signup or OAuth was added.

### Verification

- `npm run db:migrate`: applied `0009_workspaces` to `data/gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 171 passed (166 existing, 5 Step 9).
- `npm run build`: succeeded. Routes include `/onboarding`.
- Browser: dashboard title `GTM Agent`, created `review-devtools` from `/onboarding`, new workspace showed 0 accounts and 1 suppression, switching back to Default Workspace restored the original account list.

## Step 10: pre-filter, cache, BYOK, costs (2026-12-30)

Status: complete, awaiting operator review.

### Decisions

- Free pre-filter in `src/lib/enrichment/prefilter.ts` runs syntax, disposable domain, shared inbox, then MX lookup before any paid verifier. `ENOTFOUND`/`ENODATA` fail closed as `invalid`. `ETIMEOUT`/`ESERVFAIL` fail open and log `prefilter_dns_timeout`.
- Vitest never uses live DNS: tests inject a mock `DnsResolver`. When `VITEST` is set and no resolver is passed, a stub MX record is returned. Dry-run enrichment skips MX so `.example` fixture domains stay usable.
- `enrichment_cache` is unique on `(workspace_id, cache_kind, normalized_key)` with TTL `ENRICHMENT_CACHE_TTL_DAYS` (default 30). Live `findSignals`, `findPeople`, `findEmail` and `verifyEmail` read the cache first unless `forceRefresh` is set. Dry-run paths log `dry_run` and skip cache writes so existing Step 3–4 rerun tests keep calling fixture providers.
- Finder cache keys include the finder name so a miss from Provider A cannot hide a hit from Provider B.
- BYOK secrets are AES-256-GCM (`v1.iv.tag.ciphertext`) keyed by `APP_ENCRYPTION_KEY`. Missing or invalid keys refuse storage. Status APIs return only `{ configured, source, last4 }`. Runtime order is workspace BYOK, then `.env.local`, then dry-run.
- `api_usage_logs` records `paid_call`, `cache_hit`, `prefilter_saved` and `dry_run` with estimated and saved USD. Unit costs live in `src/lib/costs/rates.ts`.
- `GET /api/health` reports `encryptionConfigured` and per-key `providerSources` (`byok` | `env` | `dry-run`) without secret values.
- Settings & Costs is a dashboard tab. Save is disabled while `APP_ENCRYPTION_KEY` is unset. Auth remains deferred to Step 15.

### Verification

- `npm run db:migrate`: applied `0010_cache_byok_costs` to `data/gtm.db`. Tables `enrichment_cache`, `workspace_secrets` and `api_usage_logs` exist.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 176 passed (171 existing, 5 Step 10).
- `npm run build`: succeeded.
- Browser: Settings & Costs showed the encryption banner, Env badges with masked last4, $0 KPIs, and Purge Expired Cache reported `Purged 0 expired cache rows.` Workspace tab still listed accounts. `GET /api/health` returned `encryptionConfigured: false` and env sources for Exa, Hunter and ZeroBounce.
- Vitest used mock DNS and mock verifiers only. No live paid API or live DNS calls were made.
