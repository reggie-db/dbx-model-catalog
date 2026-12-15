// Generated from the Python-owned selection rules. Do not edit.
export const SELECTION_RULES = {
  "policy_version": 2,
  "definitions": [
    {
      "id": "frontier",
      "kind": "objective",
      "description": "Highest capability for difficult architecture, diagnosis and critical review. Prioritize quality over speed and cost. This group does not prescribe a reasoning effort.",
      "rule": "Top quartile of Artificial Analysis intelligence scores among eligible Databricks models."
    },
    {
      "id": "advanced",
      "kind": "objective",
      "description": "Strong general capability for substantial everyday work, including implementation, analysis and documents.",
      "rule": "At or above the median Artificial Analysis intelligence score among eligible Databricks models. Includes Frontier models; prices do not restrict capability membership."
    },
    {
      "id": "fast",
      "kind": "objective",
      "description": "Quick responses for focused questions, lookups, explanations and small changes. Inspect evidence freshness when latency matters.",
      "rule": "Fastest quartile of comparable exact-model latency measurements collected within 90 days. If none are recent, use the latest valid historical measurements."
    },
    {
      "id": "economy",
      "kind": "objective",
      "description": "Low cost for routine, bounded work such as extraction, formatting and short summaries.",
      "rule": "Lowest quartile of average standard Databricks reference costs across eligible models. Each model uses the arithmetic mean across active clouds with complete token prices."
    }
  ],
  "stale_latency_issue": "Latency measurement is older than the speed tier's freshness window.",
  "historical_latency_issue": "Historical latency used because no recent measurements are available.",
  "fallbacks": [
    {
      "tier": "frontier",
      "source": "all",
      "reason": "No matched intelligence measurements are available; using all eligible candidates."
    },
    {
      "tier": "advanced",
      "source": "frontier",
      "reason": "No supporting intelligence measurements are available; using the Frontier candidates."
    },
    {
      "tier": "economy",
      "source": "advanced",
      "reason": "No comparable standard token prices are available; using the Advanced candidates."
    },
    {
      "tier": "fast",
      "source": "economy",
      "reason": "No supporting latency measurements are available; using the Economy candidates."
    }
  ],
  "intelligence": [
    {
      "tier": "frontier",
      "quartile": 3
    },
    {
      "tier": "advanced",
      "quartile": 2
    }
  ]
} as const;
