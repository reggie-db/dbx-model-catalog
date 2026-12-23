# Workspace selection review

Verified 2026-12-15 against snapshot 2026-12-15T03:13:51.745503Z, schema v18, policy 2.

## Availability and reproducibility

Selection applies candidate restrictions before computing all four tiers. Repeated routes count one underlying public model. Tier filters and limits apply afterward. Unknown or ambiguous custom routes remain discoverable without inherited scores; `NOT_READY` routes are excluded. Cloud filters constrain availability while prices retain their arithmetic means across active documented clouds.

FEVM and E2 inventories were captured earlier in this task through the existing optional workspace connection. The final four-tier scorer was replayed against those saved inventories locally; this replay made no new workspace or inference requests. No account-specific exclusion code was added. The generic publisher scenario excludes Google and OpenAI.

## Independent audit and SDK parity

| Scenario | Selected records/routes | Eligible unique chat models | Frontier | Advanced | Fast | Economy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| public | 72 | 64 | 10 | 17 | 4 | 16 |
| excluded | 37 | 32 | 4 | 8 | 1 | 8 |
| fevm | 52 | 45 | 6 | 10 | 3 | 13 |
| e2 | 111 | 51 | 6 | 11 | 4 | 13 |

All four tiers have members in every scenario. Independently computed source quartiles, prices and memberships pass, and the complete Python and TypeScript feeds match, including reasons, thresholds, costs, evidence and route identities. Adding an external-only extreme-score, zero-price model leaves thresholds and eligible memberships unchanged. Empty and missing-evidence cases have permanent deterministic regression tests.

The E2 replay uses the current captured inventory with 51 eligible unique chat models. Earlier review counts used an older snapshot; the four-tier results above use the same raw inventory in both languages.

## Excluded-publisher examples

- **frontier**: Anthropic Claude Fable 5.1, Anthropic Claude Fable 5.2, Anthropic Claude Opus 5.5, Anthropic Claude Sonnet 5.5.
- **advanced**: Amazon Ergo 1.0, Anthropic Claude Fable 5.1, Anthropic Claude Fable 5.2, Anthropic Claude Opus 5, Anthropic Claude Opus 5.5.
- **fast**: Zhipu AI GLM 5.2 (legacy).
- **economy**: Anthropic Claude Haiku 5.5, DeepSeek V4.1 Flash (1017), Zhipu AI GLM 5.3 Flash, Meta Llama 4 Maverick, Meta Llama 3.1 8B Instruct.

Fast selects GLM 5.2 using historical latency evidence and labels the membership `stale`. Its display name contains legacy, while documented lifecycle remains active. No retired model is reinstated.

## Reasoning and thinking settings

Reasoning effort remains a separate supported model configuration. Frontier and Advanced describe relative capability; neither implies a literal maximum effort value. Artificial Analysis intelligence observations currently omit effort settings, so the feed cannot claim performance at a specific effort. Workload benchmarks retain source-specific evaluated settings in evidence, including cases with API-specific compatibility restrictions.

Consumers can compose the described Python `Tier` enum into Pydantic models, or use `TierSchema` in Node/browser Zod tool schemas. Supported reasoning controls should be selected and validated separately against the model and API. The catalog does not predict effort-dependent token usage or latency.

Sources: [Databricks reasoning controls](https://docs.databricks.com/aws/en/machine-learning/model-serving/query-reason-models) · [Anthropic effort](https://platform.claude.com/docs/en/build-with-claude/effort).

## UI and release verification

The default Tiers column follows Reasoning controls and precedes the ranking and benchmark columns. Details use the same four contract definitions and preserve original source evidence. Canonical services use documented `system.ai.*` identities, with `databricks-*` aliases retained. Shared cloud details remain deduplicated. Table and document overscroll containment is preserved.

Desktop and mobile browser validation and release verification are recorded in the task results. Native iOS compositor behavior still requires device confirmation; Chromium cannot reproduce that behavior exactly.
