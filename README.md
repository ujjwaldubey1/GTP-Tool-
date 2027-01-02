# GTM Agent

A multi-tenant GTM engineering system. It finds evidence-backed prospects, qualifies them against written rules and queues short drafts that a named person approves before anything is sent.

## Architecture

```
1. State and logs     SQLite + Drizzle: dedupe keys, suppression, append-only events
2. Data and routing   Exa discovery and monitors, email waterfall, verification
3. Context brain      gtm-brain/: icp, signals, personas, proof, voice, suppression
4. Coding agent       qualification, scoring, drafting and validation in src/lib
5. Outbound and CRM   named approval, dry-run sending, replies, CRM export, inbound
```

Hard limits live in TypeScript and SQLite constraints. Every mutation writes an event in the same transaction.

## Requirements

- Node.js 24 and npm 11 (verified with Node 24.16.0 and npm 11.13.0)
- An `EXA_API_KEY` for live discovery and signals. Everything else runs without one.

## Command cheat sheet

```bash
npm install                                               # install dependencies
npm run db:migrate                                        # create data/gtm.db and apply migrations
npm run dev                                               # open http://localhost:3000
npm test                                                  # run the Vitest suite
npm run lint                                              # ESLint
npm run typecheck                                         # TypeScript
npm run build                                             # production build

npm run trace:one -- --dry-run                            # discovery and signal scoring
npm run enrich:one -- nova-vault.example --dry-run        # contact waterfall
npm run qualify:batch -- --seed-25                        # qualification funnel
npm run draft:one -- nova-vault.example --dry-run         # validated draft
npm run export:crm                                        # CRM CSV
npm run inbound:test -- cto@nova-vault.example --dry-run  # inbound speed-to-lead
npm run monday:run -- --dry-run                           # weekly loop and metrics
```

The `--dry-run` forms above use fictional `.example` data in memory and make no API calls.

### Demo data

```bash
npm run db:seed-demo   # writes fictional .example records to data/demo.db
npm run dev:demo       # runs the app against data/demo.db with a DEMO DATA banner
```

The default database (`data/gtm.db`) never receives demo data.

### Export

```bash
npm run export             # data/gtm.db -> exports/<timestamp>/{accounts,events}.csv
npm run export -- --demo   # export the demo database
```

## Discovery and signals

Copy `.env.example` to `.env.local` and set `EXA_API_KEY`.

```bash
npm run trace:one -- --dry-run                     # fictional fixtures, no API calls
npm run trace:one -- company.xyz                   # live trace of one domain
npm run trace:one -- "B2B SaaS startups hiring engineers in 2026"
```

In the app, use the Discover panel and the Trace Signals button on an account row. Click an account name to open its signals and raw provider responses.

## Contact enrichment

Live enrichment needs `EXA_API_KEY` or `HUNTER_API_KEY`, at least one of `PROSPEO_API_KEY` or `HUNTER_API_KEY`, and `ZEROBOUNCE_API_KEY` (or `HUNTER_API_KEY` / `MILLIONVERIFIER_API_KEY` as verifier fallback).

```bash
npm run enrich:one -- nova-vault.example --dry-run   # fictional fixtures, no API calls
npm run enrich:one -- company.xyz                    # live enrichment of one stored account
```

In the app, use Enrich Contacts on a qualified account. Saved people appear in Contacts, where Trail shows each provider attempt.

## Brain and qualification

`gtm-brain/` holds the six context files. Edit them in the Brain tab, which shows a diff before saving.

```bash
npm run qualify:batch -- --seed-25   # 25 fictional accounts in memory
npm run qualify:batch                # qualify every account in data/gtm.db
```

Only shortlisted accounts can be enriched. Use `npm run enrich:one -- company.xyz --override "reason"` to override a hold or disqualification.

## Drafting

```bash
npm run draft:one -- nova-vault.example --dry-run   # fictional fixture in memory
npm run draft:one -- company.xyz                    # draft for a stored account
```

Drafts are saved as `pending_review` or `dropped` and shown in the Drafts tab. Nothing is sent. Set `DRAFT_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`, or `DRAFT_PROVIDER=openai` with `OPENAI_API_KEY`, for live LLM drafts.

## Approval and outbound

Review drafts in the Approval Queue tab and log replies in Sent & Replies. Sending is a dry run unless `ENABLE_LIVE_SEND=true` and `RESEND_API_KEY` and `OUTBOUND_FROM_EMAIL` are set.

```bash
npm run sandbox                      # four fictional drafts in data/sandbox.db
npm run send:approved -- --dry-run   # dry-run every approved draft
npm run export:crm                   # CRM CSV in exports/ (add -- --stdout to print)
```

## Inbound

`/inbound` takes one work email. The lead is saved first, then enriched, routed to a named owner and summarized in a 5-line brief in the Inbound tab. `EXA_API_KEY` enables live enrichment and `SLACK_INBOUND_WEBHOOK_URL` enables Slack posting.

```bash
npm run inbound:test -- cto@nova-vault.example --dry-run   # fictional fixture, in-memory
npm run inbound:test -- you@company.com                    # saves to the configured database
```

## Production and weekly loop

```bash
npm run monday:run -- --dry-run   # six fictional accounts in memory
npm run monday:run                # run against the configured database
```

`runMondayLoop` runs suppress, qualify, capped enrichment, dedupe, capped drafting and a `weekly_metrics` snapshot. Drafts stop at `pending_review`.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/webhooks/exa-monitor` | Signed Exa Monitor deliveries (`EXA_MONITOR_WEBHOOK_SECRET`) |
| `POST /api/cron/monday` | Monday loop, `Authorization: Bearer <CRON_SECRET>`. `GET` is accepted for Vercel Cron. |
| `GET /api/health` | Database, brain files, send mode and integration flags |

### Exa Monitors

Create a search monitor subscribed to `monitor.run.completed` and store its one-time `webhookSecret` in `EXA_MONITOR_WEBHOOK_SECRET`. Each monitor has its own secret, and this receiver checks one. Give the monitor an object `outputSchema` with a `signals` array whose items carry `domain`, `company_name`, `segment`, `signal_type`, `description`, `source_url`, `signal_date` and `evidence_kind`. For a single-company monitor, put `domain` and `signal_type` in the monitor `metadata` instead.

### Scheduling

`vercel.json` schedules `/api/cron/monday` for Mondays at 08:00 UTC. JSON has no comments, so the alternatives are listed here:

- **Trigger.dev or Inngest:** a scheduled task that calls `POST /api/cron/monday` with the bearer header.
- **Hostinger cron:** `0 8 * * 1 curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-domain/api/cron/monday`, with the secret read from a protected file on the server.

## Authentication and billing

Set `AUTH_ENABLED=true` (the production default). Sign up at `/signup` and sign in at `/login`. The first user owns the existing `default` workspace. Later users get a new workspace.

Public without a session: `/login`, `/signup`, `/inbound`, `POST /api/inbound`, `GET /api/health`, signed Exa and Stripe webhooks, and `Bearer <CRON_SECRET>` cron routes.

Plan quotas live in `workspace_plans` and are enforced before enrichment, drafting and live send. Settings & Costs shows Plan & Usage. Leave `STRIPE_SECRET_KEY` blank to keep dry-run plan changes.

## Deployment

Production checklist:

1. Copy `.env.example` to `.env.local`. Set `AUTH_ENABLED=true`, `SESSION_SECRET` (or `APP_ENCRYPTION_KEY`), `APP_ENCRYPTION_KEY`, and `CRON_SECRET`.
2. Run `npm run db:migrate`, then `npm run build` and `npm start` on a host with persistent disk for SQLite and `gtm-brain/`.
3. Open `/signup` and create the first owner account. Confirm `/` redirects to `/login` when signed out.
4. Keep `/inbound`, `/api/health`, `/api/webhooks/*` and `/api/cron/*` reachable. Put TLS in front of the app so session cookies can use `Secure`.
5. Optional: set `DATABASE_URL` for Postgres artifacts, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` for the billing stub, and provider keys or workspace BYOK.
6. `AUTH_ENABLED=false` is only for local legacy tests. Do not use it on a public host.

- **Hostinger or another VPS:** run `npm run build` and `npm start` as one long-running Node process. Keep `GTM_DB_PATH` and `GTM_BRAIN_DIR` on persistent disk and back up the SQLite file.
- **Vercel:** the cron entry works there, but SQLite files and editable brain files do not persist on serverless functions. Move storage first.
- **Supabase Postgres:** set pooled `DATABASE_URL` (port 6543) and `DIRECT_URL` (port 5432). Apply `supabase/schema.sql` then `supabase/rls-and-triggers.sql`, or run `npm run db:pg:migrate`. Copy SQLite rows with `npm run db:migrate:sqlite-to-pg`. Brain files can live in `brain_documents`. The local runtime stays on SQLite until the repository is moved to Postgres.

## Five-minute interview walkthrough

Prepare with `npm run sandbox`, then start the app on that database in PowerShell: `$env:GTM_DB_PATH="data/sandbox.db"; npm run dev`.

1. **0:00 Problem.** GTM Agent finds teams with a public reason to evaluate the configured product now. Show the Workspace tab and the activity log.
2. **0:45 Evidence.** Open an account to show its dated, linked signal. Explain "no link, no signal" and suppression first.
3. **1:30 Rules.** Open the Brain tab and the Qualification tab. Rules live in files and are enforced in code.
4. **2:15 Drafts and approval.** Show a draft's validator checks, approve it in the Approval Queue and dry-run send it.
5. **3:15 Inbound.** Submit `cto@nova-vault.example` and `alex.dev@gmail.com` in the Inbound tab and expand both briefs.
6. **4:00 Weekly loop.** In Weekly & Ops, run the Monday loop and point out the funnel, the KPIs and the health pills.
7. **4:45 Close.** Run `npm test` and explain that automation stops at human approval.

## CSV import

Required header: `name,website,segment,source_url,source_date`

`segment` may be blank. `source_date` uses `YYYY-MM-DD`. Limits: 1 MB and 1,000 rows.
`samples/accounts.csv` is a fictional file for trying the importer. Uploading it writes to whichever database the app is running against, so try it with `npm run dev:demo`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/lib/db/` | Schema, connection and repository. The only database access. |
| `drizzle/` | Versioned SQL migrations |
| `src/lib/domain/` | Normalization, validation, limits and contact rules |
| `src/lib/import/` | CSV account import |
| `src/lib/providers/` | Provider interfaces, Exa adapter, caps and shared rules |
| `src/lib/scoring/` | Signal scoring and "Why now" |
| `src/lib/discovery/` | Discovery, signal lookup and trace runs |
| `src/lib/enrichment/` | Email waterfall, verification rules and bounce health |
| `gtm-brain/` | Six context files |
| `src/lib/brain/` | Brain schemas, loading, saving and suppression sync |
| `src/lib/qualification/` | Qualification engine and fixtures |
| `src/lib/drafting/` | Research briefs, draft providers, validator and engine |
| `src/lib/outbound/` | Approval, sending, replies and CRM export |
| `src/lib/inbound/` | Inbound capture, enrichment, routing and briefs |
| `src/lib/production/` | Webhooks, Monday loop, weekly metrics and health |
| `src/lib/auth/` | Password hashing, sessions and workspace access checks |
| `src/lib/billing/` | Plan quotas, dry-run billing and the Stripe webhook stub |
| `src/app/`, `src/components/` | Dashboard, login, signup and server actions |
| `scripts/` | Migrate, seed and export commands |
| `tests/` | Vitest suite |
| `docs/BUILD_LOG.md` | Decisions and progress |

## Configuration

Copy `.env.example` to `.env.local` to set `AUTH_ENABLED`, `GTM_DB_PATH` or `GTM_OPERATOR`.
