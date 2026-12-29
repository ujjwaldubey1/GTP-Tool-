# Knox Labs GTM

Local GTM engineering workspace. Layer 01 covers state and logs. Layer 02 adds Exa account discovery, buying signals and verified contact enrichment.

## Requirements

- Node.js 24 and npm 11 (verified with Node 24.16.0 and npm 11.13.0)
- An `EXA_API_KEY` for live discovery and signals. Everything else runs without one.

## Commands

```bash
npm install          # install dependencies
npm run db:migrate   # create data/gtm.db and apply migrations
npm run dev          # open http://localhost:3000
npm test             # run the Vitest suite
npm run lint
npm run typecheck
npm run build
```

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
npm run trace:one -- "DeFi protocols launching mainnet Solidity"
```

In the app, use the Discover panel and the Trace Signals button on an account row. Click an account name to open its signals and raw provider responses.

## Contact enrichment

Live enrichment needs `EXA_API_KEY`, at least one of `PROSPEO_API_KEY` or `HUNTER_API_KEY`, and `MILLIONVERIFIER_API_KEY`.

```bash
npm run enrich:one -- nova-vault.example --dry-run   # fictional fixtures, no API calls
npm run enrich:one -- company.xyz                    # live enrichment of one stored account
```

In the app, use Enrich Contacts on a qualified account. Saved people appear in Contacts, where Trail shows each provider attempt.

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
| `src/app/`, `src/components/` | Dashboard and server actions |
| `scripts/` | Migrate, seed and export commands |
| `tests/` | Vitest suite |
| `docs/BUILD_LOG.md` | Decisions and progress |

## Configuration

Copy `.env.example` to `.env.local` to set `GTM_DB_PATH` or `GTM_OPERATOR`.
