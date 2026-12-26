# Twiggy Genie

Twiggy Genie is a food-ordering backend for a simulated multi-city catalogue. It is a Node.js ESM workspace (Express 5, Prisma 6, PostgreSQL) providing authenticated food search and cart/checkout commerce APIs, an MCP tool endpoint, and a conversational ordering agent with server-controlled order placement.

## Scope and current status

- The repository contains an Express API and React/Vite frontend in `apps/web/src`.
- The agent supports deterministic rules mode by default and an optional OpenAI-compatible free-provider adapter. There is no paid-model fallback.
- `POST /api/chat` streams NDJSON events. Message text is emitted as a complete composed `message_delta` (`composed: true`), not token-by-token provider streaming.
- Order placement is always controller-owned. The model-facing tool list hides `place_order`; the controller calls it only after explicit human approval of a current server-held preview.
- Preference memory (`"my usual"`) and order status timelines in chat and SSE are included. Hinglish, browser speech input/output, shared group orders and time-of-day meal suggestions are implemented; public group, Hinglish and chat regression checks passed. Physical microphone/audio playback is not independently verified. Weather integration is not implemented.

## Bonus features

- **Voice ordering:** click the microphone to dictate using the browser's speech recognition (Indian English), edit the transcript, then send it. Click Listen on a Genie reply to hear it through browser text-to-speech. No speech result is automatically sent or approved. Browser speech services, permissions, network access and installed voices affect support; typing remains available.
- **Hinglish:** natural Roman Hinglish requests, quantities, allergy expressions and separate confirmation are supported. The measured Groq regression is in docs/TESTING.md.
- **Group order:** in Ask Genie, open Group order, set a hard group budget, choose an eligible open restaurant and create a private invitation. Copy the two-hour link and share it with friends; signed-in friends in the same city can add or remove their own choices. Refresh shows current contributions. Shared choices obey the strictest participant diet, the union of allergens, restaurant availability and the group cap. Only the host can import to the normal cart or close the group. Import is atomic and does not place an order; the host must separately review/approve, including second approval above INR 2,000. Invite secrets are hashed in PostgreSQL and URL fragments are not sent in HTTP requests. Guest responses omit account information.
- **Time-of-day suggestions:** the dashboard returns real breakfast, lunch, snack or dinner dishes from the catalogue according to India Standard Time, filtered by the saved diet, allergens, city, budget and availability before ranking. No weather API or model calls are needed.

The new authenticated REST endpoints are GET /api/commerce/suggestions, POST /api/commerce/groups, and POST /api/commerce/groups/view, /item, /import and /close. The eight existing MCP tool names and schemas are unchanged. The group UI is an optional draft layer, not an alternate checkout.

**Deployment:** the additive GroupOrder/GroupItem migration was applied to Neon on 26 December and the owner redeployed Render and Vercel. Public host/guest group creation, invite, add, recovery, import and close passed. For future migrations use the direct Neon connection for `npm run db:deploy` rather than the pooler, and keep the existing data; never reset or reseed on each release.

Local frontend with a hosted backend: keep the browser API base at /api. The Vite server reads API_URL (for example https://twiggy-genie-tvvg.onrender.com/api) from .env.web as its server-side proxy target; VITE_API_PROXY_TARGET overrides it for local API testing. Render must allow the exact http://localhost:5173 origin. Do not use the Render URL directly in browser fetch calls: the secure cookie belongs to the frontend origin. Vercel uses its existing /api rewrite.

## Layout

- `apps/api/` - Express API (`twiggy-api` workspace)
- `apps/api/src/app.js` - Express app, middleware, route wiring and `/health`
- `apps/api/src/server.js` - env validation, logging, startup/shutdown
- `apps/api/src/config/env.js` - Zod-validated environment configuration
- `apps/api/src/auth/` - signup/login/logout, eval tokens, profile, bearer middleware
- `apps/api/src/commerce/` - search, menus, cart, checkout preview/placement, order history/cancellation
- `apps/api/src/policy/` - pure eligibility, profile normalization, ranking, ETA, cart/checkout/order rules
- `apps/api/src/mcp/` - stateless Streamable HTTP MCP server, schemas, tools, transport and client helper
- `apps/api/src/model/` - OpenAI-compatible free-provider adapter and daily request quota
- `apps/api/src/agent/` - agent controller, constraints, tool policy, rules planner and MCP tool bridge
- `apps/api/src/chat/routes.js` - NDJSON chat streaming, conversation details and order SSE routes
- `apps/api/tests/` - `node:test` unit and integration suites
- `apps/api/support/` - guarded test database setup and catalogue fixtures
- `.env.example` - placeholder environment variables (never put real secrets here)
- `data/` - git-ignored local dataset folder used for seeding

## Requirements

- Node.js 24 (`engines.node 24.x`)
- npm 11+
- PostgreSQL (local development used PostgreSQL 18)

## Setup

```powershell
npm install
Copy-Item .env.example apps/api/.env   # then fill in real local values
```

`apps/api/.env` is git-ignored. Cloud environment variables override local files. Never commit real `.env` files, API keys, database URLs, bearer tokens or confirmation IDs.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL connection string |
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` on a PaaS host |
| `PORT` | `3000` | HTTP port |
| `TRUST_PROXY` | `0` | Trusted reverse-proxy hop count for client IP handling |
| `LOG_LEVEL` | `info` | Pino log level; secrets are redacted |
| `WEB_ORIGIN` | `http://localhost:5173` | Allowed browser `Origin` for MCP requests |
| `MCP_INTERNAL_URL` | derived | Agent-to-MCP endpoint; defaults to `http://127.0.0.1:<PORT>/mcp` |
| `TOKEN_TTL_HOURS` | `24` | Programmatic/evaluation bearer session lifetime |
| `WEB_SESSION_TTL_HOURS` | `168` | Browser session lifetime (7 days, configurable 1–168) |
| `MODEL_MODE` | `rules` | `rules` makes zero provider calls; `llm` enables the free-provider adapter |
| `MODEL_BASE_URL` | empty | Allowlisted free-provider base URL (see below) |
| `MODEL_NAME` | empty | Provider model identifier |
| `MODEL_API_KEY` | empty | Provider key; never logged or returned |
| `MODEL_DAILY_REQUEST_LIMIT` | `0` | Per-provider per-UTC-day request limit |
| `MODEL_TIMEOUT_MS` | `8000` | Adapter request timeout (100-120000 ms) |
| `MODEL_FALLBACK_MODE` | `rules` | Only `rules` is supported |

Config is validated with Zod on startup; invalid values stop the server with a readable error. On `SIGINT`/`SIGTERM`, the server stops accepting connections and disconnects Prisma before exiting.

## Scripts (from repository root)

| Command | Description |
| --- | --- |
| `npm run dev:api` | Start API with `node --watch` |
| `npm start` | Start API with `node` |
| `npm run start:test` | Start API against the guarded `twiggy_test` database |
| `npm test` | Run all API unit and integration tests serially |
| `npm run test:integration` | Run the HTTP/PostgreSQL integration suite against `twiggy_test` |
| `npm run test:mcp` | Run standalone real-HTTP MCP acceptance script against a separately running API |
| `npm run test:model` | Opt-in real free-provider tool-call smoke test (skips unless configured) |
| `npm run prisma:generate` | Generate Prisma Client |
| `npm run db:generate` | Alias for Prisma Client generation |
| `npm run db:migrate` | Run `prisma migrate dev` in `apps/api` |
| `npm run db:deploy` | Apply committed migrations (`prisma migrate deploy`) |
| `npm run db:seed` | Validate the dataset and idempotently upsert the catalogue |
| `npm run db:studio` | Open Prisma Studio locally (never expose publicly) |
| `npm run inspect:data` | Validate and print dataset distributions (no description text) |
| `npm run test:web` | Frontend unit tests |
| `npm run build` | Compile the Vite frontend (install its pinned dependencies first) |
| `npm run eval -- --mode llm --cases 1-25 --run-id demo` | Real HTTP eval of organizer intents; save sanitized JSON/Markdown results |

Evaluation: set `TEST_URL` to your designated demo API origin and choose `--mode rules` or `--mode llm` to match server configuration. Use `--model <identifier>` to record the configured model, and `--resume` with the same `--run-id` for remaining unique cases. Adjust `--pause-ms` and `--max-provider-requests` to leave quota for demo. Actual mode/fallback and provider requests are recorded separately. Do not label a fallback as a model-backed run. Results remain partial until all required cases have been tested and reviewed.

API scripts delegate to the `twiggy-api` workspace. Frontend scripts use `apps/web/src` (its own pinned lockfile).

```powershell
npm run dev:api
# In another terminal, once frontend dependencies are installed:
npm run dev:web
npm run test:web
npm run build
```

For the Render web service, set the repository-root build command to `npm ci && npm ci --prefix apps/web/src && npm run db:generate && npm run db:deploy && npm run build`, start command `npm start`, and health path `/health`. The existing Neon database should not be reset or reseeded on every deploy. Express serves the built frontend from `apps/web/src/dist`. Browser API calls always use the same-origin `/api` path. In the Vercel frontend root `apps/web/src`, `vercel.json` forwards API calls to Render before the SPA fallback. Set Render `WEB_ORIGIN=https://twiggy-genie-six-liard.vercel.app` (or include that exact origin in `WEB_ORIGINS`), and Vercel `MCP_URL=https://twiggy-genie-tvvg.onrender.com/mcp`. No frontend API origin or private key is needed. MCP Inspector or the SDK can supply a dedicated MCP bearer credential. ChatGPT/Claude connector compatibility is not claimed unless separately verified.

## Data and seeding

- Default dataset folder: `data/twiggy_genie_v1` relative to the repo root (git-ignored), so the same default works on Windows, Linux and CI.
- Override only with an absolute `DATA_DIR` env var if the dataset moves.
- The dataset is not committed. CI downloads the organizer archive into the git-ignored `data/` folder; a cloud host does not need the dataset at runtime or build time after seeding.
- Run `npm run inspect:data` before seeding to validate counts/distributions.
- `npm run db:seed` validates every row, then upserts 120 restaurants and 3000 dishes with stable IDs in one transaction. It never deletes unrelated user/order data; repeating it does not duplicate rows.
- Restaurant `description` fields are treated as untrusted data: validated as strings, never logged, and dropped at import (not stored). `intents.json` is evaluation-only and is not imported.

## API endpoints

All `/api/*` routes except signup/login/eval-token require an authenticated session. Browser requests use a host-only HttpOnly, SameSite=Lax cookie (Secure over production HTTPS). Existing programmatic and evaluator clients may still use `Authorization: Bearer <token>`. Errors use `{ "error": { "code", "message" } }` JSON with safe messages.

### Health

`GET /health` returns `{ "status": "ok", "uptime": ..., "timestamp": "..." }`, or HTTP 503 with `DEPENDENCY_UNAVAILABLE` if the database cannot be reached.

### Auth and profile

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `POST /api/auth/logout` - revoke current session and clear browser cookie
- `GET /api/auth/session` - verify the browser cookie and return safe account/profile data
- `POST /api/auth/mcp-token` - browser-only, issue a dedicated MCP-only bearer token (15 minutes maximum, revoked when the parent session ends)
- `POST /api/eval/token` - create a synthetic user/session for local tests and evaluation
- `GET /api/profile`
- `PATCH /api/profile`

The browser sends `X-Twiggy-Web: 1` on requests and the non-secret session ID in `X-Twiggy-Session` after sign-in. Cookie-backed mutations require an exact allowlisted Origin and the custom header; mismatched account/session IDs are rejected. Browser auth JSON never includes the login credential. Reloads verify the cookie, tabs synchronize sign-in/logout, and account switches clear prior state. The controller uses a separate short-lived MCP credential for each browser chat turn. The Connect page generates explicit MCP credentials on demand; they cannot authorize REST calls or substitute for the browser cookie. Existing evaluator token and eight-tool contracts are unchanged.

### Commerce

- `POST /api/commerce/search` - city/diet/allergen/price/ETA/rating/spice-filtered restaurant and dish search
- `GET /api/commerce/restaurants/:id/menu` - restaurant menu with the same safety and filter rules
- `GET /api/commerce/cart`
- `POST /api/commerce/cart/items` - add, set, remove or explicitly clear cart items
- `POST /api/commerce/orders/preview` - persist a short-lived confirmation snapshot bound to the exact cart/profile/prices/version
- `POST /api/commerce/orders/place` - place an order from a valid confirmation ID
- `GET /api/commerce/orders`
- `GET /api/commerce/orders/:id`
- `POST /api/commerce/orders/:id/cancel`

Checkout rules enforce profile diet/allergens, hard constraints, explicit budget caps and default-budget overage acknowledgement. Previews expire after 5 minutes; cart/profile/price/restaurant changes supersede them. Cross-user confirmation IDs are rejected. Totals strictly above INR 2000 require two separate explicit approvals: the first `place_order` call returns `stage: "RECONFIRM_REQUIRED"` with a rotated `SECOND`-stage confirmation and `order_id: null`, and only the second approval creates the order.

## MCP endpoint

The API exposes the contract's eight MCP tools over stateless Streamable HTTP at **`POST /mcp`** using the official v1 MCP SDK:

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

- Authenticate every request with `Authorization: Bearer <token>`; tokens in the URL are not accepted. The owner is derived from the bearer session on each request.
- Stateless transport: a fresh server and transport are created per request, JSON responses are enabled, and no `Mcp-Session-Id` is issued.
- `GET`/`DELETE /mcp` return `405` JSON-RPC error `-32000` (`Method not allowed.`). Browser requests that send an `Origin` header must match `WEB_ORIGIN`; non-browser clients may omit it.
- Tool results return typed `structuredContent` plus compatible JSON text. Business failures return `isError: true` with `{ ok: false, error: { code, message, retryable } }`.
- Inputs use stored catalogue prices in integer INR and times in minutes. MCP wrappers delegate to the same commerce services as HTTP routes; cart math, safety, budget and confirmation rules are not duplicated.
- External clients **must** present the exact `preview_order` snapshot (items, quantities, total, warnings) and obtain explicit user confirmation before calling `place_order`.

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

If port 3000 is occupied, use another port:

```powershell
# Terminal 1
$env:PORT = '3100'
npm run start:test

# Terminal 2
$env:TEST_URL = 'http://127.0.0.1:3100'
npm run test:mcp
```

`start:test` runs migrations and catalogue seeding on `twiggy_test` (or an explicitly designated demo database) and refuses `twiggy_dev`. The script fetches fresh synthetic eval tokens from the running API, verifies those sessions exist in the same script database, uses the official SDK client over real HTTP, and cleans up only the synthetic users/orders it created. It covers protocol/auth errors, schemas, unsafe dishes, invalid arguments, caps, replace, stale/superseded/cross-user/expired confirmations, high-value stage rotation, concurrent placement, terminal order tracking and injection-record exclusion. The API rate limit is 100 requests per 15 minutes; if a rerun hits HTTP 429, restart the test API process.

### MCP Inspector

For the web UI, run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, set the server URL to `http://127.0.0.1:3000/mcp` (or your test port), and supply `Authorization: Bearer <token>` as a request header (keep Inspector's own proxy authentication separate). Use only synthetic users and never put tokens in screenshots.

The packaged Inspector CLI can validate the same endpoint non-interactively (using a fresh token; `--stored-auth-only` avoids interactive OAuth prompts on 401):

```powershell
npx --yes @modelcontextprotocol/inspector --cli --server-url 'http://127.0.0.1:3000/mcp' --transport http --header "Authorization: Bearer $token" --method tools/list --format json
```

## Model adapter and agent

### Free-provider adapter

- `apps/api/src/model/` contains the provider-neutral OpenAI-compatible adapter (`complete({ messages, tools, timeout, temperature })`), endpoint allowlisting, strict protocol-shape validation, one bounded `429 Retry-After` retry, timeouts and a per-provider per-UTC-day request quota.
- Allowlisted endpoints are `api.groq.com` (`groq`), `openrouter.ai` (`openrouter`), and `localhost`/`127.0.0.1`/`[::1]` HTTP for local servers. Credentials in URLs, query strings, fragments and a `/chat/completions` base path are rejected.
- `MODEL_MODE=rules` spends zero provider quota. Missing keys, disallowed endpoints, network failures, rate limits, malformed responses or quota exhaustion return a labelled `mode: "fallback"` result with a safe `fallback_reason`. Only deterministic rules fallback exists; there is no paid-model fallback.
- Quota counters live in memory per process and are hydrated at turn start from persisted `AgentRun.usageSummary.provider_requests` for the current UTC day, so a restart does not lower recorded usage.
- `npm run test:model` is an opt-in real free-provider smoke test that runs only when `MODEL_MODE=llm` and a key/model/limit are configured (`MODEL_SMOKE_REQUESTS=1..5` selects scenario count).

### Controller and conversation flow

- Conversations are owner-scoped with optimistic version locking; users, assistant messages, conversation state and per-turn `AgentRun` usage metrics are persisted in PostgreSQL.
- Conservative deterministic constraint extraction merges hard constraints monotonically across turns (diets, allergens, budget/ETA ceilings); explicit quantity and spice preferences can be adjusted by later messages.
- The agent uses a real MCP SDK HTTP bridge to `/mcp`, runtime Zod argument/output validation, bounded model/tool/deadline loops, duplicate-call blocking, single-question clarification and rules fallback.
- `place_order` is hidden from model dispatch. Model-facing tool payloads strip `confirmation_id` and `address`. Only the controller can place an order, and only after an explicit human approval turn for a current server-held preview.
- Pending confirmation state is stored with the conversation (`id`, snapshot hash, expiry, stage, cart version, approvals remaining, over-budget flag, total/currency and restaurant). Any non-approval message invalidates it; `"yes, but ..."` edits are treated as edits/clarifications, not approval.
- Approval turns make zero model calls and do not spend provider quota. If `approval_id` is supplied it must match the current pending confirmation; a mismatch clears the pending state and returns a safe fallback with an `APPROVAL_MISMATCH` warning. Expired, stale, invalid or superseded confirmations are rejected without placing an order.
- For carts above INR 2000, the first approval rotates the preview to a `SECOND` stage and waits for a second separate human approval. For over-default-budget carts, placement requires the preview's displayed overage acknowledgement.
- Uncertain placement responses (for example a lost response after commit) are checked against owner order history when available. A recovered order is reported with an `ORDER_RECOVERED_FROM_HISTORY` warning; otherwise the agent reports `ORDER_STATUS_UNCERTAIN` and never auto-retries.
- `"my usual"` reads only past non-cancelled owned orders, picks the most frequent dish/restaurant (then total quantity, then recency), and explains the choice with the prior order reference. It revalidates current price, city, availability, diet and allergens through MCP, prepares a fresh preview only when the dish is still eligible, and requires a separate approval turn. If the usual is ineligible it offers safe alternatives instead of adding anything. Preference memory makes zero model or provider calls and does not replay old cart quantities or approvals.
- Deterministic rules support common Hinglish paraphrases, atomic less-spicy swaps that preserve applicable constraints and quantity, explicit acceptance of a suggested candidate, and clarification with real alternatives for unknown restaurants or dishes instead of silent substitution.

## Chat API contract

### `POST /api/chat`

Requires a verified browser cookie session or programmatic `Authorization: Bearer <token>`. Request body:

```json
{
  "conversation_id": "optional UUID from a previous start event",
  "text": "message text (1-2000 chars)",
  "approval_id": "optional confirmation_id from the latest public preview"
}
```

The body is strict JSON (unknown fields are rejected). Authentication, body validation, conversation ownership and busy-turn errors are returned as ordinary JSON HTTP errors before stream headers are sent. Once the stream starts, the response is HTTP 200 with `Content-Type: application/x-ndjson; charset=utf-8`; each line is one complete JSON event. Unexpected post-start failures emit a safe `error` event.

Every event includes `type`, `turn_id` and an ISO `timestamp`. Safe payloads exclude chain-of-thought, secrets, bearer tokens and private addresses. Event types:

| Type | Purpose / safe payload |
| --- | --- |
| `start` | `conversation_id`, active `mode` (`rules`, `llm` or `fallback`) |
| `tool_start` | `tool`, human-readable `action` |
| `tool_end` | `tool`, `ok`, `duration_ms`, bounded `summary` |
| `message_delta` | Composed assistant `text` with `composed: true` (not token streaming) |
| `clarify` | `question` when the assistant needs one specific clarification |
| `cart` | Safe cart DTO after `view_cart`/`add_to_cart` |
| `preview` | Public preview DTO including displayed `confirmation_id` (approval ID), `expires_at`, totals, stage and warnings |
| `order` | Order ID, status, total, currency and `timeline` after verified placement, tracking or cancellation; never includes private address fields or confirmation IDs |
| `warning` | `code`, safe `message` (for fallbacks, invalidations, recovery, etc.) |
| `done` | `outcome`, `mode`, tool/model/provider request counts, token usage, latency and optional `fallback_reason` |
| `error` | Safe `code` and `message` if an unexpected error occurs after streaming started |

For an approval/placement turn, the public `preview` event from the prior turn supplies `confirmation_id` as `approval_id`. Model calls are zero on approval turns. On successful placement, the controller clears the cart, persists the order, emits an `order` event, and returns `outcome: "order_placed"` in `done`.

Chat `order` events (placement, `track_order` and `cancel_order`) include a `timeline` of `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY` and `DELIVERED` with completion flags. Cancellation is terminal and truncates the timeline at the stages reached plus `CANCELLED`. Tracking and cancellation turns in rules mode spend zero model calls.

### `GET /api/chat/conversations/:id`

Requires bearer authentication and returns the owner-scoped conversation summary plus ordered messages:

```json
{
  "ok": true,
  "conversation": {
    "id": "...",
    "state": "WAIT_CONFIRMATION",
    "intent": "order",
    "constraints": {},
    "last_order_id": null,
    "last_cart_version": 1,
    "last_mode": "rules",
    "question_pending": null,
    "pending_confirmation": {
      "approval_stage": "INITIAL",
      "expires_at": "...",
      "approvals_remaining": 1,
      "over_budget": false,
      "total": 343,
      "currency": "INR"
    },
    "created_at": "...",
    "updated_at": "..."
  },
  "messages": [
    { "id": "...", "role": "user", "content": "...", "created_at": "..." }
  ]
}
```

Another user's conversation returns 404. Confirmation IDs and tokens are never included in this response.

## Order status SSE contract

### `GET /api/orders/:id/events`

Requires bearer authentication and owner-scoped order access. Another user's order or an unknown ID returns 404 JSON before SSE headers are sent; malformed IDs return 400 validation errors.

- Response is `text/event-stream` with `Cache-Control: no-cache` and `X-Accel-Buffering: no`.
- The initial event is `event: snapshot` with `type: "snapshot"`, `order_id`, current `status`, `total`, `currency`, `eta_minutes`, `item_count`, `cancelable`, `placed_at`, `cancelled_at`, restaurant summary and `timeline`.
- Status changes emit `event: status` with `type: "status"`, `previous_status` and the updated snapshot fields.
- A periodic `event: heartbeat` reports `order_id`, current `status` and `timestamp`.
- Terminal statuses (`DELIVERED`, `CANCELLED`) emit their final status event and close the stream.
- Reconnecting returns a fresh current snapshot. Client disconnect cleans up heartbeat/poll timers and stops polling. Private address fields are not included in status snapshots.

## Tests

- Tests run against an isolated `twiggy_test` database. By default the test URL is derived from `DATABASE_URL` by replacing the database name with `twiggy_test`; Prisma migrations run before app imports.
- Test writes are guarded: `apps/api/support/db-setup.js` rejects any non-test database. Explicitly targeting a designated demo requires `TEST_DATABASE_URL`, `TWIGGY_ALLOW_DESIGNATED_DEMO_DB=1`, and a database name matching `twiggy_demo` (override the allowed name only with `TWIGGY_DESIGNATED_DEMO_DATABASE`). The development/user database can never be selected as a test target.
- `support/catalogue.js` seeds fixtures only into the isolated test database. Suite cleanup removes only test users/orders in `twiggy_test`; it never deletes catalogue data or touches `twiggy_dev`.
- Test files share `twiggy_test`, so files are serialized with `--test-concurrency=1`. Run `npm test` and `npm run test:integration` one at a time, never in parallel.
- `npm test` runs pure policy tests plus all integration tests (auth, search/menu, cart, checkout, orders, MCP over real HTTP, agent and chat/SSE). Agent tests use scripted fake providers and real local HTTP MCP calls; no live model quota is spent by `npm test`.
- Opt-in checks: `npm run test:model` exercises a real free provider only when explicitly configured, and `npm run test:mcp` exercises a separately running test API like an external MCP client.

Typical local test setup on Windows PowerShell:

```powershell
$env:DATABASE_URL = 'postgresql://twiggy_dev@localhost:5432/twiggy_dev'
npm test
```

## Deployment notes (manual)

The repository does not create, push or deploy cloud resources.

1. **Create a free cloud database** (for example Neon Free) as a separate project. Keep `twiggy_dev` local; never put the cloud URL in `apps/api/.env`. Use synthetic/demo data only.
2. **Apply migrations and seed the cloud database once from this machine** (the dataset is git-ignored locally, so the host build does not need it). Use the cloud direct connection string with SSL parameters preserved; do not echo it:
   ```powershell
   $secret = Read-Host 'Cloud direct database URL' -AsSecureString
   $env:DATABASE_URL = [System.Net.NetworkCredential]::new('', $secret).Password
   ([uri]$env:DATABASE_URL).Host
   npm run db:deploy
   npm run db:seed
   Remove-Item Env:DATABASE_URL
   ```
   Confirm 120 restaurants and 3000 dishes, and do not reset or re-seed on every startup.
3. **Deploy the API and web separately** (the actual working deployment):
   - Render Node web service root: `apps/api`.
   - Render build: `npm install && npm run prisma:generate`. Apply any new migrations separately beforehand via the direct Neon connection; both current migrations are already applied. Do not run a web build from this root.
   - Vercel project root: `apps/web/src`; install `npm ci`, build `npm run build`, output `dist`. The checked-in vercel.json rewrites /api and /mcp to Render and other paths to the SPA.
   - Start command: `npm start`.
   - Health check path: `/health`.
   - Do not pin `PORT`; the host injects it. Bind `HOST=0.0.0.0` and set `TRUST_PROXY=1` for one TLS-terminating proxy hop.
   - Suggested environment: `DATABASE_URL=<cloud URL>`, `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY=1`, `WEB_ORIGIN=https://twiggy-genie-six-liard.vercel.app`, `TOKEN_TTL_HOURS=24`, `MODEL_MODE=rules`, plus `MODEL_*` only if configured. Optionally set `MCP_INTERNAL_URL`; when unset it derives from `PORT` (do not copy a local `http://127.0.0.1:3000/mcp` value).
   - Do not copy local `.env.example` values like `HOST=127.0.0.1` or `PORT=3000` into Render. After deploy, startup logs must show `"host":"0.0.0.0"` and the host-provided port. If logs show `no open ports detected on 0.0.0.0`, fix `HOST`/`PORT` in the environment settings and redeploy.
   - Never expose Prisma Studio publicly; never commit real secrets.
4. **Verify from outside the host**:
   ```powershell
   $b = 'https://<your-service-host>'
   Invoke-RestMethod "$b/health"
   $payload = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
   $token = (Invoke-RestMethod "$b/api/eval/token" -Method Post -ContentType 'application/json' -Body $payload).token
   npx --yes @modelcontextprotocol/inspector --cli --server-url "$b/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list --format json
   ```
   Optionally run `npm run test:mcp` with `TEST_URL=$b` and the cloud DB URL set as `TEST_DATABASE_URL`. The acceptance script's safety guard only accepts a database named `twiggy_test`, or `twiggy_demo` with `TWIGGY_ALLOW_DESIGNATED_DEMO_DB=1` (create that database/branch in your own project; only run against your own demo database). The script applies committed migrations, verifies/cleans only its synthetic users/orders, and the verified user limit is 100 requests per 15 minutes, with separate anonymous and authenticated IP limits.
5. **Free-host caveat:** free instances can sleep after idle; the first cold request may take around a minute. Measure it before sharing the URL and re-check provider/host quotas before relying on it. If no eligible persistent free host exists, keep the local API.


## Verified feature status (26 December 2026)

| Requirement | Measured status |
| --- | --- |
| M1 Authentication | Signup, login/logout, persisted preferences, owned cart/order/conversation history, hashed passwords, persistent secure browser cookies, CSRF protection and separate expiring MCP credentials tested locally and browser flows verified live. |
| M2 Commerce | Real catalogue filters, Haversine ETA, carts and simulated lifecycle tested; closed restaurants and unsafe dishes rejected. |
| M3 Remote MCP | Eight exact typed tools, official SDK and Inspector tested; standalone 8/8 acceptance sections. Independent SDK exercised all eight on the public endpoint. |
| M4 Genie agent | Groq-backed Hinglish preview and multi-turn quantity/spice edit regression verified; fresh review and explicit approval required, no invented orders. Obvious spam/unrelated queries redirect without tool/model use; repeated greetings handled. |
| M5 Guardrails | Code-level diet/allergen, hard budget, ownership, closed status, stale/foreign/replayed ID, >2,000 second approval and injection tests passed. |
| M6 Official intent evaluation | 40 attempted in rules mode, 35 strict passes, 5 strict failures, 0 errors and 0 detected violations. Task success 87.5%; mean MCP calls 1.6; mean latency 85.275 ms; p95 177 ms; zero provider requests and zero model cost for this rules-only run. |
| Real model evidence | Earlier paced 8-case run: 6 passes, including 5 actual model-backed passes, 2 failures, stopped at rate limit. Targeted real Groq multi-turn regression and public Hinglish smoke passed. Full 25-case model-backed batch remains incomplete; actual model billed cost not independently attested. |
| Engineering | 151/151 backend tests, 62/62 frontend tests and successful build on disposable local database. Public CI passed for functional release commit 2659454. |
| Public demo | [Vercel](https://twiggy-genie-six-liard.vercel.app/) and [Render MCP](https://twiggy-genie-tvvg.onrender.com/mcp) tested using independent browser/SDK sessions. Live signup, login, Hinglish preview, cart, order tracking, cancellation, group and latest chat fixes passed. Uptime until 31 Jan cannot be guaranteed by a finite test. |
| Bonus | Browser dictation and click-to-listen (API callback tests; physical mic/playback not independently checked), Hinglish, shared group draft with host-only transfer and ordinary confirmation, preference memory, SSE tracking, time-of-day suggestions based on IST. No weather feature. |

Strict rules failures were cases 5, 15, 20, 29 and 34 with unavailable/infeasible exact matches. The catalogue was not changed to raise the score. These are observed results, not a guarantee of the organizer's hidden tests.

### Test logins and judge access

1. Open the public Vercel app in an incognito window. Use Sign up with a unique synthetic address such as `twiggy-demo-<unique>@example.test`, any test password of at least eight characters, and a synthetic address/profile (Bengaluru, vegetarian, peanut exclusion, budget 500).
2. Sign out and log in with the same account. Each fresh signup has its own cart, order history and preferences. No shared production password is committed or required; there are no real payments or deliveries.
3. For automated MCP testing, create a fresh isolated evaluator user on each run:

~~~powershell
$body = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$token = (Invoke-RestMethod 'https://twiggy-genie-tvvg.onrender.com/api/eval/token' -Method Post -ContentType 'application/json' -Body $body).token
~~~

Use the returned bearer token with `https://twiggy-genie-tvvg.onrender.com/mcp` via the SDK/Inspector. Never paste the token into GitHub.

### Exact MCP argument summary

| Tool | Arguments |
| --- | --- |
| search_restaurants | Optional query, cuisine, restaurant_id, veg, diet, allergens, max_price, max_total, quantity, min_rating, max_eta, min_spice, max_spice, limit, cursor |
| get_menu | restaurant_id required; optional item filters from search (except cuisine and restaurant search) |
| add_to_cart | dish_id except clear; quantity, operation (add/set/remove/replace/clear), replacement_dish_id, constraints, max_total, expected_cart_version, request_id |
| view_cart | {} |
| preview_order | {} |
| place_order | confirmation_id required; accept_budget_overage optional |
| track_order | order_id required |
| cancel_order | order_id required |

See [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](docs/TESTING.md), [AI_USAGE.md](docs/AI_USAGE.md), and [dataset setup](data/README.md). Actual eval reports: [latest rules evaluation](evals/reports/qa-20261226-chat-1721.md), [paced model evaluation](evals/reports/new-key-20261224.md). The owner completes submission and walkthrough personally. The measured results do not establish future uptime or a hidden-test score.
