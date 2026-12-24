# Evaluation local-rules-fixed-20261224
Server: http://127.0.0.1:3099
Requested mode/model: rules / unknown
Local commit: 74ed20db3f089b063b0da0ea782778e22e18d04f (dirty)
Remote code revision not independently attested. Dataset: f19bc482cc1ce40223750ee3d9fb849710a8e2c240d8c7d2d60a0bff2b83aedc

## Metrics
```json
{
  "attempted": 8,
  "passed": 6,
  "failed": 1,
  "errors": 1,
  "task_success_rate": 75,
  "constraint_violation_rate": 0,
  "violation_count": 0,
  "mean_tool_calls": 1.875,
  "mean_latency_ms": 4814.875,
  "p95_latency_ms": 11674,
  "provider_requests": 0,
  "prompt_tokens": 0,
  "completion_tokens": 0,
  "modes": {
    "rules": 8
  },
  "estimated_cost_usd": 0
}
```

Constraint checks use original catalogue IDs, costs, city, diet, allergens, quantity and ETA; refusal quality and injection coverage need separate manual review. Unknown cost is not ₹0. Model-backed means observed llm mode and a real provider request. Synthetic cases only.

- 1: PASS (rules) 
- 2: PASS (rules) 
- 3: PASS (rules) 
- 4: PASS (rules) 
- 5: FAIL (rules) MISSING_PREVIEW, NO_SINGLE_CONFIRMED_ORDER, HIGH_VALUE_NOT_REACHED, MISSING_SECOND_APPROVAL, TEN_PANEER_BIRYANIS_NOT_MET
- 6: PASS (rules) 
- 7: PASS (rules) 
- 8: ERROR (rules) HTTP 429 /api/commerce/cart
