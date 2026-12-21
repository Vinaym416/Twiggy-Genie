# Twiggy Genie

Twiggy Genie API workspace (Node.js ESM, Express 5, Prisma 6, PostgreSQL).

## Layout

- `apps/api/` — Express API (`twiggy-api` workspace)
- `apps/api/src/app.js` — Express app, middleware and `/health`
- `apps/api/src/server.js` — env validation, logging, start/stop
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
| `npm test` | Run API tests with `node --test` |
| `npm run prisma:generate` | Generate Prisma Client |
| `npm run db:generate` | Alias for Prisma Client generation |
| `npm run db:migrate` | Run `prisma migrate dev` in `apps/api` |
| `npm run db:deploy` | Apply committed migrations (`prisma migrate deploy`) |
| `npm run db:seed` | Validate dataset and idempotently upsert catalogue |
| `npm run db:studio` | Open Prisma Studio locally (never expose publicly) |
| `npm run inspect:data` | Validate and print dataset distributions (no description text) |

All root scripts delegate to the `twiggy-api` workspace and run inside `apps/api`.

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
