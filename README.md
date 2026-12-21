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

All root scripts delegate to the `twiggy-api` workspace and run inside `apps/api`.

## Health check

```powershell
Invoke-RestMethod http://localhost:3000/health
```

Expected: `{ "status": "ok", "uptime": ..., "timestamp": "..." }`

## Environment variables

See `.env.example` for the full list with placeholder values. Config is validated with Zod on startup; invalid values stop the server with a readable error.
