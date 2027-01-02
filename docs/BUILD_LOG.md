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

## Step 11: Writing-style engine and voice learning loop (2027-01-02)

Status: complete, awaiting operator review.

### Decisions

- Four presets live in `src/lib/drafting/styles.ts`: `direct_founder`, `technical_peer`, `consultative_exec` and `short_punchy`. CTA styles are `question_only`, `sample_offer` and `soft_interest`.
- Hard code ceilings are `max_words <= 75` and `max_sentences <= 4`. Defaults stay 54 words and 3 sentences. `short_punchy` caps at 40 words. Effective limits are the minimum of the hard ceiling, `voice.md`, workspace settings and the active preset. Brain limits never relax.
- Migration `drizzle/0011_voice_styles.sql` rebuilds `drafts` with `style_preset` default `direct_founder` and raises the stored word/sentence CHECK to 75/4. Triggers that referenced `drafts` are dropped before the rebuild and recreated after. New tables: `workspace_voice_settings` and `voice_examples`.
- Missing settings return defaults with `lowercase_subject` and `no_exclamation_marks` both true. `validateDraft` applies those two checks only when the brief flags are present, so Step 5/9 unit tests that build a brief without a voice overlay stay compatible. Engine generation always overlays workspace voice.
- `buildResearchBrief` attaches the 3 most recent winning and 2 most recent rejected examples. `DeterministicDraftProvider` and the live LLM prompt both receive preset, CTA, directives and those examples.
- `previewDraftStyles` returns ephemeral validated previews and inserts 0 `drafts` rows. Queueing a chosen style calls the existing draft generator with that preset.
- `syncVoiceExamplesToBrain` rewrites `examples.winning` / `examples.rejected` in the workspace `voice.md`, revalidates with `parseBrainFile` / `loadBrain`, then writes through `saveBrainFile`. Sync copies every stored example; the brief few-shot cap stays 3/2. Tests sync a temp brain copy so live `gtm-brain/voice.md` is not rewritten by Vitest.
- Rejected examples require a reason. Saving the same draft and kind twice returns the existing row. Approval Queue and Sent & Replies can capture examples in one click. Sent capture is limited to `positive_meeting` / `interested` (winning) and `not_interested` (rejected).
- `tests/outbound.test.ts` now uses the lowercase edited subject `nova vault mainnet` because workspace default `lowercase_subject` is true.
- Auth remains deferred to Step 15. No auto-send or follow-up sequences were added.

### Verification

- `npm run db:migrate`: applied `0011_voice_styles` (later re-run: `Migrations applied to data\gtm.db`).
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 181 passed (176 existing, 5 Step 11). Vitest used `DeterministicDraftProvider` only.
- `npm run build`: succeeded.
- Browser on `http://localhost:3000`: Drafts showed Writing Style; Short punchy saved with max words 40; Compare Styles previewed `direct_founder` and `technical_peer` as two valid lowercase drafts and left Pending Review at 0; Generate Draft for June Ou produced a 30-word `short_punchy` draft; Approval Queue Save as Winning Example stored 1 example. Style was restored to Direct founder / 54 words. Live `voice.md` was not synced. The existing Mike Cagney send had no reply, so Sent example buttons stayed hidden.

## Step 12: auto-send after human approval and 2–3 step sequences (2027-01-02)

Status: complete, awaiting operator review.

### Decisions

- Migration `drizzle/0012_sequences_autosend.sql` adds `workspace_send_settings`, `sequences` and `sequence_steps`. `sends.sequence_step_id` is nullable. Legacy one-send-per-draft uniqueness stays as a partial unique index where `sequence_step_id` IS NULL. Follow-up sends are unique on `sequence_step_id`.
- `sends_guard_insert` still requires an approved Touch 1 for legacy sends. Sequenced sends require an active sequence, a named sequence approver, matching step text plus the unsubscribe line, and a completed previous touch for steps 2 and 3.
- Sending rails resolve BYOK, then `.env.local`, then dry-run. `DryRunSendProvider` is mandatory unless `ENABLE_LIVE_SEND === "true"`. Live send uses Resend when configured, or `SmtpSendProvider` (`nodemailer`) when `SEND_PROVIDER=smtp` or only SMTP credentials exist. SMTP keys joined the Step 10 BYOK list and are never logged.
- `workspace_send_settings.auto_send_enabled` defaults to false. Window math uses `Intl.DateTimeFormat` with an injectable `now`. Outside the window, due steps stay `scheduled`. `min_gap_seconds` defaults to 180. `max_sends_per_day` is capped at 100.
- Touch 2 and Touch 3 are generated as 1–2 sentence bumps, validated against banned phrases, guilt phrases, `do_not_pitch`, workspace do-not-pitch terms and word caps (40 / 35), then stored only after a named approval in the same transaction as Touch 1.
- `processSendQueue` rechecks auto-send (unless manual), the send window, pacing and daily cap, named approval, suppression, valid email plus reply/bounce history, and idempotency. A reply, hard bounce or new suppression cancels remaining scheduled steps in the same transaction and logs `sequence_canceled`.
- Sequence events use entity type `send` because the events CHECK list has no `sequence` value. Queue runs reuse run kind `sending`.
- Manual `sendApprovedDraft` refuses a draft that is already enrolled in a sequence. Sequenced approved drafts show `In sequence` instead of the single-send button.
- `npm run queue:process -- --dry-run` and `POST`/`GET /api/cron/send-queue` dispatch the queue. Cron requires `Bearer <CRON_SECRET>` with `timingSafeEqual`. Cron stays dry-run while `ENABLE_LIVE_SEND` is not `true`.
- Auth remains deferred to Step 15. SPF/DKIM and inbox rotation stay in Step 13.

### Verification

- `npm run db:migrate`: applied `0012_sequences_autosend` to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 189 passed (181 existing, 8 Step 12). Vitest used dry-run providers only. No live SMTP or Resend calls.
- `npm run build`: succeeded. Routes include `/api/cron/send-queue`.
- `npm run queue:process -- --dry-run`: `sent=0 deferred=0 canceled=0 skipped=0` and `outside send window` (Saturday, weekdays-only window).
- Browser on `http://localhost:3000`: Approval Queue showed Approve & Auto-Send; enabling follow-ups previewed Touch 2 and Touch 3 with `Re:` subjects. Sequences & Queue showed LIVE SEND OFF, auto-send unchecked, and Process Due Queue (Dry-Run) reported `Dry-run queue: sent 0, deferred 0, canceled 0.` Settings listed SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and OUTBOUND_FROM_EMAIL. The pending June Ou draft was not approved.

## Step 13: deliverability and domain health guardrails (2027-01-02)

Status: complete, awaiting operator review.

### Decisions

- Migration `drizzle/0013_deliverability.sql` adds `sender_inboxes` and `domain_health_checks`, nullable `sequences.sender_inbox_id` and `sends.sender_inbox_id`, and `workspace_send_settings.bounce_breaker_paused`.
- If a workspace has zero sender inboxes, send paths keep the Step 6/12 default sender. Existing tests stay valid.
- DNS checks use an injectable `DnsTxtResolver`. Production uses `dns/promises.resolveTxt` with a 3000ms timeout. Vitest injects a mock and never performs live lookups. `~all` SPF still counts as pass so a complete healthy record set can score 100; the checker still recommends `-all`. Missing SPF/`+all` and missing DMARC are critical. Missing DKIM is a warning.
- Warmup cap is `min(max_daily_cap, base_daily_cap + fullDaysElapsed * ramp_step_per_day)`. Paused inboxes have cap 0.
- Touch 1 uses least-recently-used eligible inbox. Touch 2/3 reuse `sequences.sender_inbox_id`. If that inbox is paused or capped, the step is deferred and is not switched to another address.
- Circuit breaker: `(sends >= 10 && bounce rate >= 2%)` or `(sends < 10 && hard bounces >= 2)`. `logReply` increments inbox counters and evaluates inbox and workspace totals in the same transaction. Inbox pause sets `paused_bounce`. Workspace trigger sets `bounce_breaker_paused` and pauses active sequences. Only `resumeSenderInbox` with a named operator and reason can recover.
- Live sends can be blocked when the latest stored DNS check for the sending domain is critical. Dry-run sends are not blocked by DNS.
- Deliverability events use entity type `send`. Auth remains Step 15. Postgres/CRM sync remains Step 14.

### Verification

- `npm run db:migrate`: applied `0013_deliverability` to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 195 passed (189 existing, 6 Step 13). First full run had one Monday-loop timeout; a rerun of `tests/production.test.ts` passed 11/11 and the full suite then passed 195/195. Vitest used mocked DNS and dry-run sends only.
- `npm run build`: succeeded.
- Browser on `http://localhost:3000/?tab=deliverability`: Deliverability tab showed Sender Inboxes empty state, Add Sender Inbox form, and Domain Health SPF/DKIM/DMARC form. No live inbox was registered on the operator database. The pending June Ou draft was not approved.

## Step 14: Supabase Postgres readiness and two-way HubSpot/Attio CRM sync (2027-01-02)

Status: complete, awaiting operator review.

### Decisions

- Local SQLite remains the runtime store when `DATABASE_URL` is unset. Vitest always reports `dbDialect: sqlite`. Setting a `postgres://` URI reports `dbDialect: postgres` on `GET /api/health` without exposing the URI. Repository methods stay on synchronous better-sqlite3; Postgres artifacts are schema, migrations, client and the transfer script.
- `src/lib/db/schema.pg.ts` mirrors all 29 SQLite tables, including `workspaces`, `sender_inboxes` and `crm_sync_links`. Timestamps stay UTC ISO text. SQLite 0/1 booleans become Postgres `boolean`. JSON text columns become `jsonb`.
- Migration `drizzle/0014_crm_sync.sql` adds `crm_sync_links` with UNIQUE `(workspace_id, provider, entity_type, local_id)`.
- `scripts/migrate-sqlite-to-pg.ts --dry-run` prints FK-safe table order and row counts from SQLite and does not require Postgres. A live transfer inserts with `ON CONFLICT DO NOTHING`, nulls circular FKs first (`accounts.raw_log_id`, `sequence_steps.send_id`), then backfills them and resets serial sequences.
- CRM providers sit behind `CrmSyncProvider`: HubSpot CRM v3, Attio REST v2 (`matching_attribute=domains` / `email_addresses`), and `DryRunCrmProvider` when no token is set or `dryRun` is true. HubSpot is preferred when both tokens exist. Blank CRM fields are never written. Tokens are redacted from errors and never logged.
- Push order is company, then valid contacts with approved or sent outreach, then send/reply activities. Suppression is checked first. `catch_all`, `invalid`, `unknown` and `unchecked` emails are skipped unless `includeUnverified` is set. `MAX_CRM_SYNCS_PER_RUN` defaults to 50 (ceiling 200) and logs `cap_reached`.
- Pulled deal stages write `crm_sync_links.remote_stage` and log `crm_stage_pulled`. Weekly meeting counts stay derived from logged replies; CRM stages surface on the Sent & Replies table.
- `HUBSPOT_ACCESS_TOKEN` and `ATTIO_API_KEY` joined the encrypted BYOK list. `GET /api/health` now opens the store before reading the workspace cookie so a closed HMR connection cannot 500 the health route.
- Auth remains Step 15. No login, sessions, RBAC or billing were added.

### Verification

- `npm run db:pg:generate`: wrote `drizzle-pg/0000_glamorous_klaw.sql` with 29 tables.
- `npm run db:migrate`: applied `0014_crm_sync` to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 201 passed (195 existing, 6 Step 14). Vitest mocked `fetch` and stayed on SQLite. No live HubSpot, Attio or Postgres calls.
- `npm run build`: succeeded.
- `npm run crm:sync -- --push --dry-run`: `provider=dry_run pushed=3 skipped=14 errors=0 capReached=false`.
- `npm run db:migrate:sqlite-to-pg -- --dry-run`: printed 29 tables in FK order; `crm_sync_links: 3`; no Postgres connection.
- `npm run db:pg:migrate`: NOT RUN (no live Postgres server).
- Browser: Sent & Replies showed CRM Sync Dry-run, Push to CRM, Pull Deal Stages, and three `dry_run` mappings. Pull Deal Stages returned `dry_run: pulled 0 deal stages.` Weekly & Ops showed `SQLite (Local)`, `HubSpot not set`, `Attio not set`. Settings listed `HUBSPOT_ACCESS_TOKEN` and `ATTIO_API_KEY`. `GET /api/health` returned `dbDialect: sqlite` with no connection string. The pending June Ou draft was not approved. No live CRM write was made.

## Step 15: authentication, tenant isolation and plan gating (2027-01-02)

Status: complete, awaiting operator review.

### Decisions

- Migration `drizzle/0015_auth_billing.sql` adds `users`, `sessions`, `workspace_members` and `workspace_plans`. The default workspace is seeded as `byok_pro` so existing operator data and live-send tests keep working. New workspaces start on `free`.
- Passwords are stored as `scrypt$salt$hash` with a 16-byte salt. Sessions store only the SHA-256 `token_hash`. The `gtm_session` cookie is HMAC-signed, `HttpOnly`, `SameSite=Lax`, and `Secure` in production. Password, token and signature checks use `timingSafeEqual`.
- The first signup becomes owner of `default`. Later signups get a fresh workspace, six generated brain files, a `free` plan and owner membership.
- `AUTH_ENABLED=false` is the only way to keep Steps 1–14 tests and local legacy flows unauthenticated. Production and `.env.example` default to enabled. Vitest sets `AUTH_ENABLED=false` globally; Step 15 tests stub it to `true`.
- `src/proxy.ts` keeps `/login`, `/signup`, `/inbound`, `/api/inbound`, `/api/health`, `/api/auth/*` except `/api/auth/me`, webhooks and Bearer crons public. Unauthenticated dashboard requests redirect to `/login`. Private APIs return `401`.
- `assertWorkspaceAccess` checks `workspace_members` and logs `workspace_access_denied` on the denied workspace. Workspace ALS and auth ALS live on `globalThis` so Turbopack chunk copies share one request store.
- Plan quotas are enforced in enrichment, drafting and live send. `BillingProvider` defaults to dry-run; `STRIPE_SECRET_KEY` switches to the Stripe stub. `POST /api/webhooks/stripe` verifies `STRIPE_WEBHOOK_SECRET`.
- SQLite and Postgres schemas stay in parity, including the four new tables. `SQLITE_TO_PG_TABLE_ORDER` copies them after `workspace_state`.

### Phase 2 summary

Phase 2 turned the local five-layer GTM Agent into a multi-tenant SaaS: workspaces and onboarding, free pre-filters and a 30-day enrichment cache, encrypted BYOK, the writing-style engine, auto-send sequences, deliverability guardrails, Postgres/CRM readiness, and self-contained auth with plan quotas. A named person still approves every send.

### Verification

- `npm run db:migrate`: applied migrations to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 206 passed in 18 files (201 existing, 5 Step 15).
- `npm run build`: succeeded. Routes include `/login`, `/signup`, `/api/auth/*` and `/api/webhooks/stripe`. Proxy is active.
- `npm run db:migrate:sqlite-to-pg -- --dry-run`: 33 tables; `users: 2`, `workspace_plans: 2`, `workspace_members: 2`, `sessions: 1`.
- `npm run db:pg:migrate`: NOT RUN (no live Postgres server).
- Browser on `http://localhost:3000` with `AUTH_ENABLED=true`: signed-out `/` redirected to `/login?next=%2F`. Bob saw 0 accounts and the free plan. Alice signed back in and saw Default Workspace with 15 accounts and `byok_pro`. `/inbound` and `/api/health` returned 200 while signed out. `GET /api/auth/me` returned 401. The pending June Ou draft was not approved.

## Phase 2 complete

All 15 steps are implemented. Stop for operator review before deploy.

## Operator: live Supabase migrate (2027-01-02)

- `npm run db:pg:migrate` failed because drizzle-kit does not load `.env.local`, so `drizzle.pg.config.ts` fell back to local Postgres and the CLI hid the error.
- `db:pg:migrate` now runs `scripts/migrate-pg.ts`, which loads `.env.local`, opens Supabase with SSL, and prints the real migration error. `drizzle.pg.config.ts` also loads `.env.local`.
- Live apply created 33 public tables on the connected Supabase project. The app runtime remains SQLite.
- `npm run db:migrate:sqlite-to-pg` first failed because JSON arrays were bound as Postgres arrays, then because `workspaces.id` is text and has no serial sequence. JSON is now inserted as text with a `::jsonb` cast, and sequence reset runs only when `pg_get_serial_sequence` returns a sequence.
- Live transfer copied 33 tables. Postgres counts match SQLite, including `accounts: 15`, `users: 2` and `events: 202`.

## Supabase schema and brain documents (2027-01-02)

Status: awaiting operator review.

### Audit

The live Step 1–15 schema keeps existing names for compatibility: `accounts.domain`, `suppression.value`, `events` / `details` / `timestamp`, `runs.ended_at`. The requested map’s `normalized_domain`, `event_log`, and `created_at` on events were not renamed, because that would break the repository and existing tests. Missing objects were `brain_documents` and `brain_document_revisions`. Postgres previously lacked several CHECK constraints, FK indexes, `numeric` money columns, and `timestamptz`.

### Decisions

- Brain files are stored in `brain_documents` with append-only `brain_document_revisions`. Disk remains the fallback for local development and for tests that pass a directory.
- Postgres timestamps are `timestamptz`. SQLite keeps UTC ISO text. Calendar dates stay `text`.
- Costs use `numeric(12,6)` and bounce rate uses `numeric(6,4)`.
- `DATABASE_URL` is the pooled 6543 URI. `DIRECT_URL` is the 5432 URI for migrations. The client sets `prepare: false`.
- RLS uses `current_setting('app.workspace_id', true)`. `withWorkspaceContext` sets that value inside a transaction.

### Verification

- `npm run db:migrate`: applied `0016_brain_documents` to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 211 passed in 19 files.
- `npm run build`: succeeded.
- `npm run db:migrate:sqlite-to-pg -- --dry-run`: 35 tables; `brain_documents: 6`, `brain_document_revisions: 6`.
- Live `npm run db:pg:migrate` for `0002`: NOT RUN in this step. Apply it, or paste `supabase/schema.sql` and `supabase/rls-and-triggers.sql`, before copying rows again.

## Product-agnostic cleanup (2027-01-02)

Status: implemented, awaiting operator review.

### Search inventory

The first pass across `src/`, `gtm-brain/`, `scripts/`, `supabase/` and `tests/` found leftover product defaults in the starter brain, Discover placeholder, inbound routing (`web3_audit_priority`, named owners), drafting proof preference, Exa prompts, inbound fixtures, README walkthrough copy, and tests that copied the default brain. After cleanup, repo search of `src/`, `gtm-brain/` and `supabase/` returns zero matches for `Web5 Audit` and `Knox Labs`. Remaining matches for the broader inventory strings:

- `tests/fixtures/brain/proof.md` and `voice.md`, plus drafting/outbound/qualification/inbound tests: `Site Guard`, `Agent Shield`, `Ops Hub` as fictional never-pitch terms.
- `tests/workspaces.test.ts`: asserts the validator source does not contain those terms or `Knox Labs`.
- `supabase/schema.sql`: migrates existing `web3_audit_priority` inbound rows to `icp_priority`.
- `package.json` / `package-lock.json`: npm package name `knoxlabs-gtm`.
- Historical notes in this build log.

`src/lib/qualification/fixtures.ts` still uses fictional `web3` / `defi` / `audit-firm` segments so the existing qualification tests keep working against `tests/fixtures/brain`. Those fixtures are dry-run data, not the default workspace brain.

### Decisions

- Default `gtm-brain/*.md` files are product-agnostic B2B starters. `proof.md` has zero verified claims.
- Tests copy `tests/fixtures/brain` (fictional Example Mail) instead of the starter brain.
- `workspaces.onboarding_completed` defaults to false in SQLite (`drizzle/0017_onboarding_completed.sql`) and Postgres (`drizzle-pg/0003_onboarding_completed.sql`, `supabase/schema.sql`). Completing Product Onboarding, creating a workspace with verified https proof, or saving verified product details plus proof in Brain sets it true.
- Unconfigured workspaces show a Product Setup banner and `/onboarding`. Discover uses the first ICP segment after setup, otherwise `B2B SaaS startups hiring engineers in 2026`.
- Inbound routes are `icp_priority`, `specialist_review`, `general_inbound`, `fallback_human`. The owner comes from `workspace.default_owner` or `Workspace Owner`.
- Drafting returns `DROP` with reason `product_not_configured` when `proof.md` has no verified non-TODO claim.
- The live default workspace `brain_documents` still held the previous product copy after the disk starter rewrite, because the loader reads the database first. Those six documents were rewritten from the new starter files. Suppression sync does not delete older `.example` rows, so `example-audit-competitor.example` and `example-scanner-competitor.example` remain in the suppression table until an operator removes them. Append-only brain revisions still contain the previous copy.

### Verification

- `npm run db:migrate`: applied migrations to `data\gtm.db`.
- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 211 passed in 19 files.
- `npm run build`: succeeded. Routes include `/onboarding`.
- Grep of `src/`, `gtm-brain/` and `supabase/` for `Web5 Audit` and `Knox Labs`: 0 matches.
- `npm run db:pg:migrate` for `0003_onboarding_completed`: NOT RUN.
- Browser on `http://localhost:3000` with an existing session: Workspace showed the incomplete Product Setup banner. Discover placeholder was `B2B SaaS startups hiring engineers in 2026`. `/onboarding` showed Product setup with empty product name, website URL, ICP, signals, personas, proof and suppression fields. Brain `icp.md` started with `min_score: 60` and `b2b_saas`. Brain `proof.md` started with the TODO product-claim slot. Product setup was not submitted. The pending June Ou draft was not approved. Next.js showed a hydration overlay in the Cursor browser; the overlay did not identify a changed component.

## Product setup save fix (2027-01-02)

Status: implemented, awaiting operator review.

### Failure

Save product setup returned `repo.updateWorkspace is not a function`. The long-running `next dev` process kept a `globalThis` store from before `updateWorkspace` existed. `storeIsUsable()` did not check that method, so `getStore()` reused the stale repository.

The same save also wrote the six default-workspace brain files and `brain_documents` even though the form was filled for `Ujjwal Dubey's workspace`. Server actions authenticated with `enterWith`, then called `completeProductOnboarding()` after an `await`. That path fell back to workspace `default`. The workspace row stayed unconfigured: `product_name` `GTM Agent`, `product_url` null, `onboarding_completed` 0. `ujjwal07dubey-gmail-com` stayed on the signup stub.

### Decisions

- `storeIsUsable()` now requires `typeof store.repo.updateWorkspace === "function"`. A stale HMR store is closed and reopened.
- Server actions capture the session workspace after auth, then run the mutation inside `runWithAuth` / `runWithWorkspace`. Product setup, workspace create, workspace switch, and brain save use that path.
- `completeProductOnboarding()` accepts an explicit `workspaceId`.
- Default starter brain files and `brain_documents` were restored from the pre-failure revision. Suppression sync never deletes, so `knoxlabs.io` remains on the default suppression list until an operator removes it.

### Verification

- `npm run lint`: exit 0.
- `npm run typecheck`: exit 0.
- `npm test`: 212 passed in 19 files, including `example 6: product onboarding stays on the active workspace`.
- `npm run build`: NOT RUN in this step.
- Browser: `/onboarding` loaded on `http://localhost:3000` after the code change. The Cursor browser session was Default Workspace, so Product setup was not submitted there. Live retry of the Knox Post-Quantum Tools save is pending the operator. `ujjwal07dubey-gmail-com` is still unconfigured. The pending June Ou draft was not approved.

