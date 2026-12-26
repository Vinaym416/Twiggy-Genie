# Twiggy Genie — architecture

Implemented design for the local checkout, based on the common contracts in the build playbook.

```mermaid
flowchart TD
  UI[React / Vite JSX] -->|Cookie-auth REST and NDJSON| API[Express API]
  API --> Auth[Auth and profile]
  API --> Agent[Agent service / state]
  Agent <--> Model[Free OpenAI-compatible provider]
  Agent --> Bridge[Official MCP client bridge]
  Client[External MCP client] --> MCP[Authenticated /mcp]
  Bridge --> MCP
  MCP --> Commerce[Commerce service]
  API --> Commerce
  API --> Bonus[Group drafts and meal suggestions]
  Bonus --> Policy
  Bonus --> DB
  Commerce --> Policy[Shared eligibility and transaction policy]
  Auth --> DB[(Prisma 6 PostgreSQL)]
  Agent --> DB
  Policy --> DB
  DB --> SSE[Authenticated order events]
  SSE --> UI
```

## Actual modules

- `apps/api/src/app.js`, `server.js`, `config/env.js`: Express route wiring, validated environment, readiness, shutdown, request IDs and limits.
- `auth/`, `commerce/`, `policy/`: owner-scoped authentication and transactional domain operations. No model or UI bypasses these policies.
- `mcp/{transport,schemas,tools,client}.js`: official v1 stateless Streamable HTTP transport, exact eight tools, typed inputs/outputs and SDK client.
- `agent/{agent-service,constraints,tool-policy,rules-planner,mcp-tool-bridge}.js` and `model/`: state, bounded free-provider tool calling, deterministic fallback, quota, guardrails; server-controlled final placement.
- `chat/routes.js`: NDJSON chat and authenticated SSE events; `commerce/order-service.js` derives status from persisted times.
- `apps/web/src`: existing Vite package and JSX/Tailwind UI, routes, components, `hooks/live-genie.jsx` and `lib/api.js` for actual authenticated API calls. The existing Lovable package is nested in src; root scripts deliberately delegate there rather than moving working files.
- `scripts/eval.js`, `evals/grader.js`, `evals/reports`: independent source-catalogue grading and actual evidence. Existing tests live in API and web packages.

## Database relationships

One User owns a Profile and Cart, many Sessions and Orders, and session-scoped Conversations. CartItem is unique by cart/dish; dishes reference Restaurant. Confirmation stores a token digest, immutable snapshot and cart version, expiry, stage and consumed/superseded state. Final Order confirmation ID is unique, and OrderItem snapshots names, amounts and metadata. Conversation owns Messages and AgentRuns with outcome, mode, counts and usage. Imported restaurant descriptions are dropped, so raw instructions never reach tools or the model.

## Agent and confirmation lifecycle

```mermaid
flowchart TD
  A[Load owner profile and conversation] --> B{Explicit valid approval?}
  B -->|No| C[Extract constraints; classify intent]
  C --> D{Ambiguous?}
  D -->|Yes| E[Wait clarification]
  D -->|No| F[Model or rules plan]
  F --> G[Validated MCP tool call and observed result]
  G --> H{Explicit order ready?}
  H -->|No| I[Grounded response or safe fallback]
  H -->|Yes| J[Persist and display exact preview]
  J --> K[Wait confirmation]
  B -->|Yes; exact current snapshot| L[Controller place_order]
  L --> M{Total > 2000 and first approval?}
  M -->|Yes| N[Rotate to second confirmation; no order]
  N --> K
  M -->|No| O[Atomic order plus cart clear]
```

Every turn is bounded (3 model calls, 6 tools, 60-second deadline). Profile and conversational constraints merge monotonically. Model-facing schemas are limited to relevant tools, and `place_order` is excluded from model dispatch. Only a subsequent human approval with the current owner-bound preview can place. Unknown, expired, superseded, foreign, mismatched and replayed confirmations fail closed. An uncertain committed placement is recovered from owned history, not blindly retried. Model fallback is labelled and the free-provider calls/usage are recorded.

## Commerce semantics

- Integer INR amounts and quantity; total is sum of actual price × quantity. Explicit user maximum is hard, while saved profile budget is an overage warning and acknowledgement. A total above INR 2,000 requires two separate approvals.
- Data-driven exact IDs, one restaurant/cart, city and static open flag filters, strict diet/allergen intersection before ranking. Search-only intents do not mutate cart; unknown dishes require alternative acceptance.
- Haversine distance in km using radius 6,371 km. Travel minutes = ceil(distance × 2.5) (24 km/h). Dish ETA = prep minutes + travel; cart ETA uses maximum prep plus shared travel. Eval addresses use explicitly approximate city-center coordinates.
- Simulated lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Cancellation only when allowed; persistent timestamps and terminal cancellation survive restart.
- Auth uses opaque digest-at-rest sessions and owner-scoped routes. Browser sessions use a Secure (production HTTPS), HttpOnly, SameSite=Lax cookie, same-origin API proxy and Origin/custom-header CSRF checks. A server-issued non-secret session ID prevents stale tabs changing a newly signed-in account. Dedicated short-lived MCP tokens are bound to their originating web session, and internal chat credentials are revoked after each turn. The evaluator bearer contract is unchanged; no credentials in browser storage or private keys in client bundles.
- Single Express service can serve the compiled SPA and HTTPS /mcp in one deploy. Separate persistent Neon PostgreSQL. Free host sleep and provider RPM/TPM are real limitations; no vector database, Redis, or extra service was needed.

## Bonus feature boundaries

GroupOrder belongs to its host and one Restaurant; GroupItem belongs to one group, authenticated participant and Dish, with uniqueness on group/user/dish. Invite secrets are hashed, expire in two hours and are passed in request bodies rather than URL paths. Participants cannot access another user's personal cart, orders, address or account details. Group edits are serialized by a row lock and version; participant selection applies combined dietary constraints and the group budget. Host import revalidates current profiles, locks the normal cart and reuses the existing mutateCart policy in one database transaction. It closes the draft only after a successful transfer, never calls place_order, and supersedes old previews through the usual cart-version mechanism. The core eight-tool MCP contract is unchanged.

Meal suggestions use the existing catalogue repository and eligibility/ranking policy, with a deterministic Asia/Kolkata meal period. Voice uses browser speech recognition and synthesis; transcript editing and explicit text submission are still required. No new LLM or weather service is required. Voice API support varies by browser/device.

## Trade-offs and release state

The local implementation is tested, with an actual local browser flow and 40-case rules baseline. The public Vercel frontend and Render backend passed the earlier live smoke test. The bonus changes are verified locally and require the additive GroupOrder/GroupItem migration and a fresh public test after redeploy. Real Groq evaluation is quota-limited; see [testing](docs/TESTING.md) for observed modes and failures, not hypothetical results.
