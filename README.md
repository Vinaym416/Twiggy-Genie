# Twiggy Genie

Twiggy Genie API workspace (Node.js ESM, Express 5, Prisma 6, PostgreSQL).

## Layout

- `apps/api/` — Express API (`twiggy-api` workspace)
- `apps/api/src/app.js` — Express app, middleware and `/health`
- `apps/api/src/server.js` — env validation, logging, start/stop
- `apps/api/src/logger.js` — structured Pino logger with redaction
- `apps/api/src/middleware/request-id.js` — bounded `X-Request-Id` propagation
- `apps/api/support/db-setup.js` — isolated test DB URL guard and migrations
- `.env.example` — placeholder environment variables (never put real secrets here)

## Requirements

- Node.js 24 (LTS line)
- npm 11+
- PostgreSQL (for upcoming Prisma work)

## Setup

```powershell
npm install
Copy-Item .env.example apps/api/.env   # then fill in real local values
```

`apps/api/.env` is the local API/migration env file and is git-ignored.
CI/cloud environment variables override local files. Never commit real `.env` files or keys.

## Scripts (from repository root)

| Command | Description |
| --- | --- |
| `npm run dev:api` | Start API with `node --watch` |
| `npm start` | Start API with `node` |
| `npm test` | Run all API tests (policy + integration) with `node --test` |
| `npm run test:integration` | Run API integration tests against `twiggy_test` |
| `npm run prisma:generate` | Generate Prisma Client |
| `npm run db:generate` | Alias for Prisma Client generation |
| `npm run db:migrate` | Run `prisma migrate dev` in `apps/api` |
| `npm run db:deploy` | Apply committed migrations (`prisma migrate deploy`) |
| `npm run db:seed` | Validate dataset and idempotently upsert catalogue |
| `npm run db:studio` | Open Prisma Studio locally (never expose publicly) |
| `npm run inspect:data` | Validate and print dataset distributions (no description text) |

All root scripts delegate to the `twiggy-api` workspace and run inside `apps/api`.

## Tests

- Tests run against an isolated `twiggy_test` database. By default the test URL is derived from `DATABASE_URL` by replacing the database name with `twiggy_test`; `prisma migrate deploy` runs before app imports.
- Test writes are guarded: `support/db-setup.js` rejects any non-test database. Explicitly targeting a designated demo requires `TEST_DATABASE_URL`, `TWIGGY_ALLOW_DESIGNATED_DEMO_DB=1`, and a database name matching `twiggy_demo` (override the allowed name only with `TWIGGY_DESIGNATED_DEMO_DATABASE`). The development/user database can never be selected as a test target.
- `support/catalogue.js` seeds fixtures only into the isolated test database. Suite cleanup removes only test users/orders in `twiggy_test`; it never deletes catalogue or touches `twiggy_dev`.
- Test files share `twiggy_test`, so files are serialized with `--test-concurrency=1`. Run `npm test` and `npm run test:integration` **one at a time**, never in parallel.
- `npm test` runs pure policy tests plus all integration tests; `npm run test:integration` runs the HTTP/PostgreSQL integration suite.

## Dataset and seeding

- Dataset folder (absolute): `D:\Twiggy Genie\data\twiggy_genie_v1` (git-ignored `data/`).
- Override only with an absolute `DATA_DIR` env var if the dataset moves.
- Run `npm run inspect:data` before seeding to validate counts/distributions.
- `npm run db:seed` validates every row, then upserts 120 restaurants and 3000 dishes with stable IDs in one transaction. It never deletes unrelated user/order data; repeating it does not duplicate rows.
- Restaurant `description` fields are treated as untrusted data: validated as strings, never logged, and dropped at import (not stored). `intents.json` is evaluation-only and is not imported.
- Direct API run: `cd apps/api && npm run db:seed` (loads `apps/api/.env`). Prefer root scripts from the repo root.

## Health check

```powershell
Invoke-RestMethod http://localhost:3000/health
```

Expected: `{ "status": "ok", "uptime": ..., "timestamp": "..." }`

## Environment variables

See `.env.example` for the full list with placeholder values. Config is validated with Zod on startup; invalid values stop the server with a readable error.
