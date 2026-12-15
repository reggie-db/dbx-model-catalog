// Generated from the Python-owned selection rules. Do not edit.
export const SELECTION_RULES = {
  "policy_version": 1,
  "definitions": [
    {
      "id": "frontier",
      "kind": "objective",
      "rule": "Top quartile of Artificial Analysis intelligence scores among eligible Databricks models."
    },
    {
      "id": "value",
      "kind": "objective",
      "rule": "At least median intelligence and at most median reference cost, with no dominating intelligence/cost peer. Reference cost is the arithmetic mean across active clouds with complete standard Databricks token prices."
    },
    {
      "id": "budget",
      "kind": "objective",
      "rule": "Lowest quartile of average standard Databricks reference costs across eligible models. Each model uses the arithmetic mean across active clouds with complete token prices."
    },
    {
      "id": "fast",
      "kind": "objective",
      "rule": "Fastest quartile of comparable exact-model latency measurements collected within 90 days."
    },
    {
      "id": "coding",
      "kind": "workload",
      "rule": "Top quartile within a coding evaluation among eligible Databricks models."
    },
    {
      "id": "agentic-coding",
      "kind": "workload",
      "rule": "Top quartile within an agentic coding evaluation among eligible Databricks models."
    },
    {
      "id": "document-analysis",
      "kind": "workload",
      "rule": "Top quartile within a document evaluation among eligible Databricks models."
    },
    {
      "id": "data-analysis",
      "kind": "workload",
      "rule": "Top quartile within a data analysis evaluation among eligible Databricks models."
    },
    {
      "id": "reasoning",
      "kind": "workload",
      "rule": "Top quartile within a reasoning evaluation among eligible Databricks models."
    }
  ],
  "workloads": [
    {
      "dataset": "arena",
      "name": "webdev/overall",
      "tier": "coding"
    },
    {
      "dataset": "arena",
      "name": "document/overall",
      "tier": "document-analysis"
    },
    {
      "dataset": "livebench",
      "name": "Coding",
      "tier": "coding"
    },
    {
      "dataset": "livebench",
      "name": "Agentic Coding",
      "tier": "agentic-coding"
    },
    {
      "dataset": "livebench",
      "name": "Reasoning",
      "tier": "reasoning"
    },
    {
      "dataset": "livebench",
      "name": "Data Analysis",
      "tier": "data-analysis"
    },
    {
      "dataset": "design-arena",
      "name": "models/codecategories",
      "tier": "coding"
    },
    {
      "dataset": "design-arena",
      "name": "agents/fullstack",
      "tier": "agentic-coding"
    },
    {
      "dataset": "design-arena",
      "name": "agents/spreadsheet",
      "tier": "data-analysis"
    },
    {
      "dataset": "openrouter-benchmarks",
      "name": "gpqa_diamond",
      "tier": "reasoning"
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
      "tier": "budget",
      "source": "frontier",
      "reason": "No comparable standard token prices are available; using general-purpose candidates."
    },
    {
      "tier": "value",
      "source": "budget",
      "reason": "No candidates meet the measured intelligence and cost rules; using the budget candidates."
    },
    {
      "tier": "fast",
      "source": "frontier",
      "reason": "No supporting fast measurements are available; using general-purpose candidates."
    },
    {
      "tier": "coding",
      "source": "frontier",
      "reason": "No supporting coding measurements are available; using general-purpose candidates."
    },
    {
      "tier": "agentic-coding",
      "source": "frontier",
      "reason": "No supporting agentic-coding measurements are available; using general-purpose candidates."
    },
    {
      "tier": "document-analysis",
      "source": "frontier",
      "reason": "No supporting document-analysis measurements are available; using general-purpose candidates."
    },
    {
      "tier": "data-analysis",
      "source": "frontier",
      "reason": "No supporting data-analysis measurements are available; using general-purpose candidates."
    },
    {
      "tier": "reasoning",
      "source": "frontier",
      "reason": "No supporting reasoning measurements are available; using general-purpose candidates."
    }
  ]
} as const;
