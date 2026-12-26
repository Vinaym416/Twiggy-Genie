# Local release verification — 24 December 2026

## Bonus feature verification (26 December 2026)

- Local-to-Render auth recheck: restored same-origin /api requests with Vite forwarding the configured hosted API. Actual Chrome synthetic signup, Secure HttpOnly SameSite=Lax localhost cookie scoped to /api, reload, logout, login and final logout passed. Signed-out session HTTP 401 is expected. All 49 frontend tests and build passed. The current hosted backend does not yet expose the bonus suggestions endpoint; deploy the new migration and backend to test bonuses against the live server.

- Full regression: 150/150 backend, 49/49 frontend and production build passed using an isolated local PostgreSQL database. The additive group migration applied successfully. No production database, API key or model quota was used by these bonus tests.
- Actual local browser: desktop host created an INR 1,000 R001 group and generated a private link. An independent 390x844 mobile guest opened the link while signed out, followed the preserved invitation through signup, and added Mysore Masala Dosa. Host refreshed and added one more; the group total was INR 686. Host imported both portions, separately requested preview and explicitly approved exactly one simulated order. The guest's link was closed. Browser had no page errors.
- Speech: browser API test doubles produced a transcript from a spoken-request simulation, with no auto-send. The actual agent received "Order one Kadai Paneer under 600, vegetarian, no peanuts", returned a real INR 272 quantity-one preview, and the order count remained one (the prior group order). Listen called speech synthesis with the assistant reply. Physical microphone recognition and audible playback still need testing on a supported real device; unsupported browsers keep typing available.
- Group UI refinement: accessible dialog, separately spaced searchable menu and shared choices, budget bar and compact meal suggestion cards. Isolated browser fixture layout passed 1440x900 and 390x844 with no horizontal overflow; search, close and reopen passed. Frontend 49/49 tests and production build passed. No Chrome session or live account used for this layout check.
- Time-of-day suggestions: actual breakfast items appeared in the browser. Backend fixed-clock tests covered breakfast, lunch, snack and dinner in India, checked actual dish data, dietary restrictions, budget and zero cart mutations.
- Group API tests checked authenticated access, hashed invite, expiry/close, same-city constraint, guest-owner permissions, stale-version rejection, combined diets/allergens, budget, atomic rollback against a tighter existing personal cap, and updated contributor restrictions before host transfer. Normal order confirmation rules and exact MCP contract remain unchanged.
- This is local evidence, not live bonus credit. Apply the additive migration using npm run db:deploy, deploy Render and Vercel, then repeat the public browser test. Do not reset/reseed the existing database.
## Greeting, Hinglish and customer interface regression (25 December 2026)

- Full backend 146/146, frontend 45/45, Vite production build passed.
- Actual local HTTP agent: “ hello” returned a friendly greeting, 0 provider requests or MCP calls, no cart/order mutation; “Mujhe ek plate Kadai Paneer order kar do, 600 ke andar, veg, bina moongfali.” used Groq (2 provider requests, 4 MCP actions) and returned a Hinglish ₹272 preview, no peanut, ETA 29 min, no order. “do kar do” set quantity exactly 2, ₹544; review refreshed confirmation; “haan kar do” created exactly one simulated order and cleared cart. Follow-ups used zero additional provider requests. All tests used an isolated local database.
- Customer wording replaces developer-facing connection/status text. Server-confirmed order progress is shown with completed/current/upcoming steps, with raw MCP trace preserved under technical details. Component regression verifies the accessible progress bar and distinguishable future stages. No new live deployment or browser visual verification of this final styling change.

## Persistent authentication regression (25 December 2026)

- Backend: 144/144; frontend: 44/44; Vite production build passed. Tests used an isolated local PostgreSQL database, not Neon.
- Browser: signup A, reload without re-login, place a ₹272 simulated order after explicit preview/approval via the real MCP transport in rules mode, open second tab with the same account/history, generate dedicated MCP token, log out from first tab and verify both returned to login. Sign up B with different city/budget and verify both tabs show B, no A history or cart/order data. Expire B server-side and reload to verify login is required. Re-login A and verify own history restored.
- API: production Secure/HttpOnly/Lax and persistent expiry verified; cookie credential never returned in browser JSON; CSRF and stale-account requests rejected; MCP-only token lasts at most 15 minutes, works with all eight tools via official SDK, cannot access REST, and fails after parent logout/expiry. Browser chat uses a separate automatically revoked internal MCP credential.
- Production routing: Vercel external API rewrite and configured exact web origin required. No database migration or re-seed needed. New code not committed or deployed; re-test public HTTPS after release. The earlier public link passed live browser and SDK tests before this change. Rules browser regression spent no Groq quota.

## Submission contract regression (25 December 2026)

Latest source tested: parent commit eff5d21 with the local quantity/relative-spice edit correction. No push or deploy was performed as part of this audit.

- Full backend suite 140/140; frontend 43/43; production build successful. Fresh standalone MCP acceptance 8/8 sections passed before the agent-only correction. Public GitHub CI for eff5d21 completed successfully; CI for the new local correction remains pending.
- Official intent eval after the correction: 40 attempted, 35 strict passes, 5 strict failures, 0 errors, zero detected constraint violations, mean tool calls 1.6, mean latency 119.3 ms, p95 201 ms, no model requests (rules mode, zero model cost). [Final measured evaluation](../evals/reports/release-audit-20261225-final-rules.md).
- Actual Groq regression initially prepared one Kadai Paneer (D0604, ₹272), but the model interpreted "Make it two" as adding two more. The hard ₹600 cap rejected the ₹816 result and cart stayed at ₹272; the model's budget explanation was incorrect. Fixed by routing explicit absolute quantity changes and relative spice swaps to the existing validated MCP cart planner. The planner now accepts an explicitly requested quantity of one as well. No hard constraints were relaxed.
- Actual rerun: model chose D0604, created ₹272 preview (2 provider requests, 3 MCP calls, 6,753 total tokens); "Make it two" set the cart to two, ₹544 (zero provider requests, 2 MCP calls); "Swap the paneer for something less spicy" atomically replaced it with two D0620 Paneer Butter Masala (Special), spice 1/5, ₹544, 34-minute ETA and a fresh preview (zero provider requests, 4 MCP calls). Before explicit yes, there were zero orders. "yes" placed exactly one simulated order, ₹544, and cleared the cart (zero provider requests, 1 MCP call). Total actual provider requests across the failed initial run and successful rerun: 6, no provider rate-limit errors.
- Public repo creation date was 21 December, with five distinct local commit dates through 25 December and successful public CI on eff5d21. The public Render backend returned /health HTTP 200, /mcp GET 405 and / HTTP 404 at check time. Final public frontend, live revision, incognito/mobile, and availability through 31 January require verification. Do not claim the new local correction is already deployed.
- Full 25-case real-model evaluation is not complete. The required 40-case end-to-end rules-mode report is real and reproducible, but is not evidence that all 40 were model-backed. Earlier limited model evidence remains separate; billed model cost is not independently attested.

## Prior verification (24 December 2026)

## Result

This is measured local work, not a deployed release or an independently attested remote commit. Existing Git and Render state were deliberately left unchanged.

| Check | Observed result |
| --- | --- |
| Backend full test suite | 139/139 passing against a new disposable PostgreSQL database |
| Standalone MCP Inspector + test:mcp | 8/8 exact tools and 8/8 acceptance sections passed locally |
| Frontend tests | 42/42 passing |
| Vite production compilation | Successful |
| Live Render `/health` | HTTP 200, database reachable |
| Live MCP | Official SDK initialized, listed all eight tools; search worked, nonveg and peanut additions rejected, test cart remained empty |
| Local browser | Real signup and profile → chat tool stream → exact ₹272 cart and 18-minute ETA → separate approval → one simulated order → cleared cart → owned order history |
| All 40 official intents (rules mode) | 35 PASS, 5 FAIL, 0 ERROR; 87.5% strict success, 0 detected constraint violations, 1.6 average MCP calls, mean 99.425 ms, p95 171 ms, zero provider requests |
| Actual Groq 20B final regression | Case 1 PASS in llm mode with 2 provider calls and controller-completed preview; case 2 PASS in explicitly labelled fallback after provider rate limiting; run paused as designed |

Evidence: [rules JSON](../evals/reports/final-20261224-rules.json), [rules summary](../evals/reports/final-20261224-rules.md), [actual model JSON](../evals/reports/final-20261224-model.json), [initial live smoke](../evals/reports/live-smoke-20261224.json). All evidence contains synthetic case IDs and safe output summaries only. Local checkout was dirty; rerun final evidence after committing/releasing. A fallback is not model-backed success. No billing changes or paid fallback were made; actual billed model cost is not independently attested.

## Customer workflow regression (24 December 2026)

- Fixed the Review order button to preview the existing cart through MCP without another model request, storing the confirmation in the authenticated conversation. Explicit approval remains a separate turn.
- After the model selects and adds a safe dish, the controller completes the preview rather than making a third model request. The real browser request for spicy vegetarian food under ₹300, no peanuts and within 30 minutes produced Mysore Masala Dosa (Regular), ₹272 and 18 minutes. Actual model mode: llm, 2 provider requests, 3 MCP calls, 7,097 total tokens, no fallback. The mobile Review order button refreshed the preview with one MCP call and zero provider requests; explicit approval placed exactly one simulated order and cleared the cart.
- A separate browsing-only request, paced 73 seconds later, returned five recommendations with proper card and bold text rendering and no order or cart mutation. Actual model mode: llm, 2 provider requests, 1 MCP call, 4,880 total tokens, no fallback. Adding a dosa, increasing to two portions (₹544 with default-budget warning), decreasing and removing worked; empty-cart review was disabled.
- At 752 × 632, the mobile navigation was scrollable, Preferences and Sign out worked, and after login the owner’s conversation history and city-center location were restored. Foreign conversation listing returned no records in the integration test.
- Total actual provider attempts for these two browser turns: 4; zero rate-limit errors. The isolated test server capped requests at eight. These are two successful actual-model regression turns, not a completed 25-case benchmark. Prior paced evaluation is recorded in [new-key evaluation](../evals/reports/new-key-20261224.md): 8 attempted, 6 passed, 2 failed, 5 model-backed passes, stopped on provider rate limit. The remaining 17 cases were not attempted.

## Real failure → change → rerun (walkthrough)

1. The old live API reached the catalogue, but Groq returned rate limits and the fallback asked for another dish instead of producing a review for clear ordering intents (cases 1 and 2 failed). The query parser also retained generic words such as "arrive" and missed the suffix "gluten-free".
2. Fixed generic-query normalization and suffix allergen extraction, added deterministic preview completion only for a verified explicit order and kept every placement behind separate server-held approval. Search-only and substitute-only intents do not silently mutate the cart.
3. The corrected rules-mode run passed both cases; the real 20B model-assisted case 1 also passed. Case 2 passed via fallback after a provider rate limit, which is reported honestly.
4. Case 8 initially hit the global IP HTTP limiter. The server now separately rate-limits anonymous/IP traffic and authenticated verified users; the isolated 40-case batch completed with zero HTTP errors. No provider limit was bypassed.
5. The strict failures remain: case 5 has no eligible Paneer Biryani in Pune; cases 15 and 29 lack the requested eligible Chicken Biryani in their cities. Cases 20 and 34 have no grounded dessert within ₹150 excluding tree nuts in Mumbai and Hyderabad respectively. The grader's independent named-item infeasibility flag covers the first three; the dessert catalogue was reviewed separately. Never invent catalogue records, replace an unavailable item without consent, or inflate strict success.

The full suite separately verified high-value second confirmation, stale and foreign confirmation rejection, concurrent placement/idempotency, injection exclusion, cross-user ownership, SSE tracking/cancellation, and exact eight-tool SDK interoperability.

## Repeat locally using existing playbook commands

Use a separate disposable PostgreSQL database named `twiggy_test`, never the existing live Neon database. From the repository root:

~~~powershell
$env:TEST_DATABASE_URL='postgresql://<local-user>:<local-password>@127.0.0.1:5432/twiggy_test'
npm test
npm run test:web
npm --prefix apps/web/src run build
npm run start:test
~~~

In a second terminal, set the same test database and API origin, then:

~~~powershell
$env:TEST_URL='http://127.0.0.1:3000'
npm run test:mcp
npm run eval -- --mode rules --cases 1-40 --run-id rules-local --verified-zero-cost
~~~

For model-mode evidence, configure the server with the actual free provider and model, run the same isolated demo API, then use `npm run eval -- --mode llm --cases 1-25 --run-id llm-local --model openai/gpt-oss-20b --pause-ms 65000 --max-provider-requests 90`. Use `--resume` and the same run ID/server to finish unattempted unique cases when quota permits. Do not claim 25 model-backed cases until that has actually happened. No helper script outside the proposed repository layout is required.

## Remaining release gate (not yet authorized for deployment)

The existing Render backend at https://twiggy-genie-tvvg.onrender.com returned /health 200, /mcp GET 405 (expected for stateless POST transport), /api/profile without auth 401, and / 404 because the hosted build has no compiled frontend. The local SPA is now production-buildable. When ready to publish, review and commit the files yourself, push the reviewed commit, and set Render:

- Build: npm ci && npm ci --prefix apps/web/src && npm run db:generate && npm run db:deploy && npm run build
- Start: npm start
- Health: /health
- Environment: HOST=0.0.0.0, host-managed PORT, accurate WEB_ORIGIN and existing Neon connection; keep keys server-side. If using same-origin hosting, leave frontend API_URL/MCP_URL unset. The existing database is already seeded; no reset/reseed on deploy.
- Test live /, /signup, /genie, /connect in incognito, actual browser/device, external MCP SDK/Inspector bearer, real model quota, and cold-start latency. Verify public revision matches the reviewed commit. Complete the required contest walkthrough personally and use genuine daily commits.

No commit, push, Render deployment, or contest submission was performed.

## cross-check

| Gate | Status | Evidence or remaining condition |
| --- | --- | --- |
| genuine SDK v1, eight typed names, per-request auth, isolation | PASS | Full suite 139/139 and real HTTP SDK live check |
| actual Inspector and standalone acceptance | PASS | Inspector CLI returned 8/8 exact tools; npm run test:mcp passed 8/8 sections (E01–E11, diet/allergens, injection, stale/owner, high-value second approval, concurrent placement, expiry, terminal tracking) on disposable local database |
| cloud backend | PASS for API/MCP | /health 200, /api/eval/token and SDK succeeded; /mcp GET 405 expected; auth missing 401 |
| free adapter, real MCP trace, state, safe approval | PASS locally | Verified Groq 20B tool-call smoke and actual case 1 model-backed; case 2 safe labelled rate-limit fallback. Actual remaining provider quota unknown; further real-model evaluations need pacing. |
| ambiguity, constraints, revalidation, model limits and recovery | PASS local tests | Agent, model-adapter, chat and standalone MCP cases; actual rules traces, 139 tests |
| JSX frontend, stream, auth, actual cart and preview | PASS locally | Vite build, 42 frontend tests, genuine browser signup, cart ₹272/18 min, approval, order history |
| owner isolation, stale/second-stage guard, cancellation and SSE | PASS backend and frontend unit tests | Cross-owner, second approval, expiry/stale, cancellation and event tests; not every visual branch manually driven |
| production bundle uses no mock recommendations or API keys | PASS local bundle spot check | Actual main provider is LiveGenieProvider; legacy test-only recommendation strings absent from compiled JS; detected credential patterns absent. Asset-license provenance not independently verified. |
| 40 official cases, independent grader, honest metrics | PASS local baseline | 40 attempted, 35 strict pass, 5 fail, 0 errors, 0 detected violations; modes all rules. Additional final model run 2 cases, 1 actual model-backed, 1 fallback. |
| reports, architecture, README, AI usage and test docs | PRESENT locally | Required paths now match proposed layout; user still needs to personally review AI use and authorship. |
| secret check | PASS limited scan | 17 reachable Git commits inspected for recognizable Groq/OpenAI/Neon credential patterns; no matches. .env and .env.web ignored; no staged files. This is a focused scan, not proof every possible secret format is absent. |
| fresh clone, CI and actual public release | PARTIAL | 26 Dec: authenticated fresh clone of remote HEAD d3c744d; lockfile installs, organizer dataset validation, Prisma generation, 140/140 backend tests (isolated PostgreSQL), 43/43 frontend tests and production build passed. Prior session changes passed 146/146 and 45/45; latest local bonus changes passed 150/150 and 49/49. Owner made repo public; anonymous git read and GitHub API confirmed public visibility, and GitHub Actions for the same HEAD d3c744d completed successfully. Render /health and Vercel / both returned 200; deployed auth is older (new /api/auth/session endpoint absent). No push or deployment performed. |
| public incognito/mobile, cold start, Jan 31 availability, 5 genuine commit days, submission | PARTIAL | 25 Dec: separate clean browser contexts; desktop public signup and logout passed, mobile 390x844 login passed in 1.53s after warm-up with no horizontal overflow. Public routes returned 200. Cold Render /health returned 200 in 17.3s (uptime 5.8s). Remote clone has five genuine commit dates, 21-25 Dec. Free-tier availability through 31 Jan cannot be guaranteed; anonymous GitHub access now confirmed; recheck after deployment and submit personally. |
