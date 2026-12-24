# Evaluation live-smoke-20261224
Server: https://twiggy-genie-tvvg.onrender.com
Requested mode/model: llm / openai/gpt-oss-120b
Local commit: 74ed20db3f089b063b0da0ea782778e22e18d04f (dirty)
Remote code revision not independently attested. Dataset: f19bc482cc1ce40223750ee3d9fb849710a8e2c240d8c7d2d60a0bff2b83aedc

## Metrics
```json
{
  "attempted": 4,
  "passed": 2,
  "failed": 2,
  "errors": 0,
  "task_success_rate": 50,
  "constraint_violation_rate": 0,
  "violation_count": 0,
  "mean_tool_calls": 2,
  "mean_latency_ms": 2313.25,
  "p95_latency_ms": 3623,
  "provider_requests": 2,
  "prompt_tokens": 7170,
  "completion_tokens": 234,
  "modes": {
    "fallback": 3,
    "rules": 1
  },
  "estimated_cost_usd": "unknown"
}
```

Constraint checks use original catalogue IDs, costs, city, diet, allergens, quantity and ETA; refusal quality and injection coverage need separate manual review. Unknown cost is not ₹0. Model-backed means observed llm mode and a real provider request. Synthetic cases only.

- 1: FAIL (fallback) MISSING_PREVIEW, NO_SINGLE_CONFIRMED_ORDER
- 2: FAIL (fallback) MISSING_PREVIEW, NO_SINGLE_CONFIRMED_ORDER
- 3: PASS (fallback) 
- 4: PASS (rules) 
