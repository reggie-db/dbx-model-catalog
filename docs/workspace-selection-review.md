# Workspace selection review

Verified 2026-12-15 against catalog snapshot 2026-12-15T03:13:51.745503Z, schema v17, policy 1.

## Availability and reproducibility

Selection filters the candidate pool before computing every tier. Repeated routes count one underlying public model. Tier filters and result limits apply afterward. Unknown custom routes remain discoverable without scored tiers; `NOT_READY` routes are excluded. Prices use arithmetic means across active documented clouds, including when a cloud restricts eligibility. Public published memberships remain unchanged by a consumer's restrictions.

FEVM live discovery used `FEVM-REGGIE-PIERCE-AWS` through the Python SDK. E2 live discovery used `E2-DOGFOOD-DBX-TOOLS-MODEL-GATEWAY` with the existing connection option and its workspace routing header. Plain SDK discovery on that E2 profile returned unauthenticated; CLI discovery and the routed connection both succeeded. The base `E2-DOGFOOD` profile was not used successfully. These checks listed inventories and computed selection; no inference requests were sent.

The final scorer was replayed against those captured live inventories after the cost-tie and historical-evidence changes. Full feeds, reasons, thresholds, costs, evidence and route IDs match exactly across Python and TypeScript. Raw private inventories remain outside git.

The publisher-restriction scenario excludes **Google and OpenAI** from the public active pool. It has no account-specific code or profile dependency. Each SDK builds the allowed publisher list from the current catalog, then calls `selection({publisher: allowed})`. This scenario is a permanent shared Python/TypeScript regression test.

| Scenario | Listed inventory | Selected routes or records | Eligible unique chat models | Intelligence evidence | Comparable costs |
| --- | ---: | ---: | ---: | ---: | ---: |
| FEVM | 64 | 52 | 45 | 20 | 45 |
| E2 | 269 | 111 | 51 | 22 | 51 |
| Excluded publishers | n/a | 37 | 32 | 16 | 31 |

## Sanity checks

An independent audit recomputed source-specific quartiles, objective memberships, average request costs, Pareto comparisons, eligible cohorts, chronology and all workload memberships from source rows. It caught a one-ULP split between mathematically equal costs; both implementations now publish and apply a relative cost comparison tolerance of `1e-12`. Missing prices remain unknown. Every member resolves to an eligible documented Databricks model.

All tiers have members in every scenario. Fresh speed data takes precedence; when none exists, each model/metric's latest valid historical measurement is usable and membership is marked `stale`. If measurements for a tier are absent, the shared ordered fallback policy keeps it populated and marks membership `fallback`. It does not invent a measured score, price, or threshold. No eligible models means no members.

| Tier | FEVM | E2 | Google/OpenAI excluded |
| --- | ---: | ---: | ---: |
| frontier | 6 | 6 | 4 |
| value | 3 | 3 | 3 |
| budget | 13 | 17 | 8 |
| fast | 3 | 5 | 1 |
| coding | 13 | 13 | 10 |
| agentic-coding | 8 | 9 | 7 |
| document-analysis | 5 | 6 | 3 |
| data-analysis | 7 | 8 | 6 |
| reasoning | 3 | 3 | 2 |

## Google/OpenAI exclusion memberships

- **frontier**: Anthropic Claude Fable 5.1, Anthropic Claude Fable 5.2, Anthropic Claude Opus 5.5, Anthropic Claude Sonnet 5.5.
- **value**: Anthropic Claude Sonnet 5.5, Moonshot AI Kimi K3.1 Pro, Zhipu AI GLM 5.4.
- **budget**: Alibaba Cloud Qwen3-Next 80B A3B Instruct, Alibaba Cloud Qwen3.5 122B A10B, Anthropic Claude Haiku 5.5, DeepSeek V4.1 Flash (1017), Meta Llama 3.1 8B Instruct, Meta Llama 3.3 70B Instruct, Meta Llama 4 Maverick, Zhipu AI GLM 5.3 Flash.
- **fast**: Zhipu AI GLM 5.2 (legacy).
- **coding**: Anthropic Claude Fable 5, Anthropic Claude Fable 5.1, Anthropic Claude Fable 5.2, Anthropic Claude Opus 4.7, Anthropic Claude Opus 5, Anthropic Claude Opus 5.5, Anthropic Claude Sonnet 5.5, Moonshot AI Kimi K3, Moonshot AI Kimi K3.1 Pro, Zhipu AI GLM 5.4.
- **agentic-coding**: Anthropic Claude Fable 5.2, Anthropic Claude Opus 4.8, Anthropic Claude Opus 5.5, Anthropic Claude Sonnet 5.5, Moonshot AI Kimi K3.1 Pro, Zhipu AI GLM 5.2 (legacy), Zhipu AI GLM 5.4.
- **document-analysis**: Anthropic Claude Fable 5.1, Anthropic Claude Opus 4.6, Anthropic Claude Opus 5.
- **data-analysis**: Anthropic Claude Fable 5, Anthropic Claude Fable 5.1, Anthropic Claude Fable 5.2, Anthropic Claude Opus 4.8, Moonshot AI Kimi K3.1 Pro, xAI Grok 4.7.
- **reasoning**: Anthropic Claude Opus 4.6, Anthropic Claude Opus 4.8.

Fast selects GLM 5.2 using historical latency evidence, dated August 3, 2026. Its display name includes “legacy,” while its documented catalog lifecycle remains active; no retired model was reinstated. Older document/reasoning selections reflect limited benchmark coverage for newer models, rather than a claim that newer models perform worse.

## Reasoning and thinking settings

Recommendation: add an optional model-configuration constraint in a subsequent change, keeping the existing buckets. A candidate's model, API, reasoning mode and supported effort determine which benchmark observations apply. Validate native controls against Databricks support, retain the evaluated settings, and exclude incompatible evidence before recomputing thresholds. Do not equate provider effort names or infer low-effort quality from max-effort results.

Of the 79 current memberships, 29 cite explicitly configured benchmark evidence and 21 rely exclusively on it. Frontier and Value intelligence observations do not record an effort setting. Strict configuration matching would expose substantial unknown coverage. Preserve the unconstrained feed; make unknown-configuration handling an explicit consumer policy.

Gemini 4 Neon's Coding evidence includes an Arena `xhigh` variant, while current Databricks reasoning documentation lists `low`, `medium`, and `high`; it also has independent code evidence with an unspecified setting. GPT-6.3 Astra permits `max` through Responses but not Chat Completions. Claude's native thinking and effort controls differ from OpenAI's and Gemini's. The current catalog records effort lists for 56 of 64 eligible active chat models but no defaults, and cannot represent every API-specific restriction. Some provider capability lists are merged with external metadata and need API-aware provenance before enforcing settings.

Token-rate reference costs remain useful for comparison, but effort can change token usage and latency. The catalog lacks measurements to predict those changes. No reasoning-setting filter or new inference benchmark harness was added in this task.

Sources: [Databricks reasoning controls](https://docs.databricks.com/aws/en/machine-learning/model-serving/query-reason-models) · [Anthropic effort](https://platform.claude.com/docs/en/build-with-claude/effort).

## UI verification

The default Tiers column remains before Clouds and benchmark columns. Model details deduplicate shared cloud status, identities and requirements while preserving cloud-specific differences. Documented `system.ai.*` IDs are canonical, and an existing `databricks-*` model link opens the correct details.

The table and document use `overscroll-behavior: none` on both axes; ordinary table scrolling and sticky headers are preserved. Chromium checks cover desktop and a 390×844 mobile viewport, both scroll boundaries, fixed toolbar position, alias deep links and cloud detail deduplication. Native iOS elastic scrolling needs Safari/device confirmation; Chromium cannot reproduce that compositor behavior exactly. No site deployment is included in this checkpoint.
