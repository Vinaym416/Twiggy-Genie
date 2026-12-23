# Twiggy Genie

Twiggy Genie API workspace (Node.js ESM, Express 5, Prisma 6, PostgreSQL).

## Layout

- `apps/api/` — Express API (`twiggy-api` workspace)
- `apps/api/src/app.js` — Express app, middleware and `/health`
- `apps/api/src/server.js` — env validation, logging, start/stop
- `apps/api/src/logger.js` — structured Pino logger with redaction
- `apps/api/src/middleware/request-id.js` — bounded `X-Request-Id` propagation
- `apps/api/src/mcp/` — stateless Streamable HTTP MCP endpoint (`schemas.js`, `tools.js`, `transport.js`, `client.js`)
- `apps/api/tests/mcp.test.js` — real HTTP official SDK client tests for `/mcp`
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
| `npm run start:test` | Start API against the guarded `twiggy_test` database (for external MCP/Inspector checks) |
| `npm test` | Run all API tests (policy + integration) with `node --test` |
| `npm run test:integration` | Run API integration tests against `twiggy_test` |
| `npm run test:mcp` | Run standalone real-HTTP MCP acceptance script against a separately running API |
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
- `npm test` runs pure policy tests plus all integration tests; `npm run test:integration` runs the HTTP/PostgreSQL integration suite (including real HTTP MCP tests).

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

## MCP endpoint

The API exposes the contract's exact eight MCP tools over stateless Streamable HTTP at **`POST /mcp`** using the official v1 MCP SDK:

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

- Authenticate every request with `Authorization: Bearer <token>`; tokens in the URL are not accepted. The owner is derived from the existing bearer session on each request (no session ID, no global user).
- Stateless transport: a fresh server and transport are created per request, JSON responses are enabled, and no `Mcp-Session-Id` is issued.
- `GET`/`DELETE /mcp` return `405` JSON-RPC error `-32000` (`Method not allowed.`); browser requests that send an `Origin` header must match `WEB_ORIGIN`, while non-browser clients may omit it.
- Tool results return typed `structuredContent` plus compatible JSON text; business failures return `isError: true` with `{ ok: false, error: { code, message, retryable } }`.
- Inputs use stored catalogue prices in integer INR and times in minutes. Wrappers call the existing Day 2 commerce services; cart math, safety, budget and confirmation rules are not duplicated.
- External clients **must** present the exact `preview_order` snapshot (items, quantities, total, warnings) and obtain explicit user confirmation before calling `place_order`. Orders above INR 2000 return `stage: "RECONFIRM_REQUIRED"` with a rotated `SECOND`-stage confirmation and create no order until the client presents it and gets a second explicit confirmation.

Get a fresh synthetic token (PowerShell):

```powershell
$body = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$token = (Invoke-RestMethod 'http://127.0.0.1:3000/api/eval/token' -Method Post -ContentType 'application/json' -Body $body).token
```

Connect with the official SDK client helper (`connectMcpClient` in `apps/api/src/mcp/client.js`):

```js
import { connectMcpClient } from './apps/api/src/mcp/client.js';

const { client, close } = await connectMcpClient({
  url: 'http://127.0.0.1:3000/mcp',
  token: process.env.TWIGGY_TOKEN,
});

const { tools } = await client.listTools();
const result = await client.callTool({ name: 'search_restaurants', arguments: {} });
console.log(tools.map((tool) => tool.name), result.structuredContent);
await close();
```

### Standalone real-HTTP MCP check (`test:mcp`)

The acceptance script connects like an external client; it does not import the Express app. Start the API separately against the guarded test database, then run the script from a second terminal:

```powershell
# Terminal 1 (leave running). Defaults to twiggy_test and port 3000.
npm run start:test

# Terminal 2
npm run test:mcp
```

If port 3000 is already occupied by another API process, start the test API on another port and point the script at it:

```powershell
# Terminal 1
$env:PORT = '3100'
npm run start:test

# Terminal 2
$env:TEST_URL = 'http://127.0.0.1:3100'
npm run test:mcp
```

`start:test` runs migrations and catalogue seeding on `twiggy_test` (or an explicitly designated demo database) and refuses `twiggy_dev`. The script fetches fresh synthetic eval tokens from the running API, verifies those sessions exist in the same script database, uses the official SDK client over real HTTP, and cleans up only the synthetic users/orders it created. It covers protocol/auth errors, schemas, unsafe dishes, invalid arguments, caps, replace, stale/superseded/cross-user/expired confirmations, >INR 2000 stage rotation, concurrent placement, terminal order tracking, and injection-record exclusion. The API rate limit is 100 requests per 15 minutes; if a rerun hits HTTP 429, restart the test API process.

### MCP Inspector

For the web UI, run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, set the server URL to `http://127.0.0.1:3000/mcp` (or your test port), and supply `Authorization: Bearer <token>` as a request header (keep Inspector's own proxy authentication separate). Use only synthetic users and never put tokens in screenshots.

The packaged Inspector CLI can validate the same endpoint non-interactively (using a fresh token; `--stored-auth-only` avoids interactive OAuth prompts on 401):

```powershell
npx --yes @modelcontextprotocol/inspector --cli --server-url 'http://127.0.0.1:3000/mcp' --transport http --header "Authorization: Bearer $token" --method tools/list --format json
```

## Environment variables

See `.env.example` for the full list with placeholder values. Config is validated with Zod on startup; invalid values stop the server with a readable error.
