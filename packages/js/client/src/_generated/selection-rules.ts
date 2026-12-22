// Generated from the Python-owned selection rules. Do not edit.
export const SELECTION_RULES = {
  "policy_version": 2,
  "definitions": [
    {
      "id": "frontier",
      "kind": "objective",
      "description": "Highest capability for difficult diagnosis, architecture and critical review where failure consequences justify prioritizing correctness over speed and cost. Reasoning effort remains a separate choice.",
      "use_cases": [
        "Difficult diagnosis with conflicting evidence or intermittent failures",
        "Architecture and cross-package migrations involving security, concurrency or data integrity",
        "Critical review of consequential decisions and contradictory completion evidence"
      ],
      "rule": "Top quartile of Artificial Analysis intelligence scores among eligible Databricks models."
    },
    {
      "id": "advanced",
      "kind": "objective",
      "description": "Strong general capability for substantial everyday work requiring investigation, interpretation and verification. Prefer this capability level when scope or completion criteria must be discovered.",
      "use_cases": [
        "Multi-file implementation, refactoring and code review requiring contextual judgment",
        "Open-ended repository or backlog cleanup requiring scope discovery and reconciliation of status, acceptance criteria and dependencies",
        "Analysis and document synthesis across multiple sources with consistency checks",
        "Requests that only reference a task, issue, document or branch whose content must be read before the scope is known"
      ],
      "rule": "At or above the median Artificial Analysis intelligence score among eligible Databricks models. Includes Frontier models; prices do not restrict capability membership."
    },
    {
      "id": "fast",
      "kind": "objective",
      "description": "Prioritize measured latency among models with sufficient capability for the complete task. A short prompt, a reference to a task or issue, or a small edit does not establish low complexity; inspect capability and evidence freshness.",
      "use_cases": [
        "Focused lookups and explanations with clear scope and limited investigation",
        "Precisely specified small changes with direct verification and low failure consequences",
        "Latency-sensitive interactions where applicable evidence establishes sufficient task capability"
      ],
      "rule": "Fastest quartile of comparable exact-model latency measurements collected within 90 days. If none are recent, use the latest valid historical measurements."
    },
    {
      "id": "economy",
      "kind": "objective",
      "description": "Prioritize cost for routine, explicitly bounded work with clear completion criteria. The request itself must state the targets and completion criteria; a reference to a task or issue does not. Do not assume open-ended cleanup is bounded before assessing investigation and verification needs.",
      "use_cases": [
        "Extraction, classification and formatting of supplied records using explicit rules",
        "Batch edits or archiving where target items, operations and completion criteria are already specified",
        "Short summaries and rewrites of supplied text without cross-source investigation"
      ],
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
      "quartile": 3,
      "capability_level": 2
    },
    {
      "tier": "advanced",
      "quartile": 2,
      "capability_level": 1
    }
  ],
  "capability_revision": 1
} as const;
