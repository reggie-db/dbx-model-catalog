# Tier membership review

Snapshot: 2026-12-15T03:13:51.745503Z. Schema 17, policy 1.

The catalog contains 108 Databricks records, 64 eligible active chat models, and 33 matched intelligence scores. The active selection feed has 72 candidates, including models without benchmark coverage.

## Independent checks

An independent read of the captured Databricks and OpenRouter rows reproduced the frontier cutoff (55), every frontier member, all cloud-specific budget cutoffs, and every value membership. Every supporting evidence ID resolves to usable evidence with source attribution. Every member has an active documented Databricks endpoint or model service.

- Amazon Ergo 1.0 contributes intelligence 38. Adding its missing publisher mapping restores the 33-model cohort and cutoff 55; GPT-6.1 Sol and Claude Sonnet 5.5 qualify at the cutoff.
- GPT-6.3 Astra has `system.ai.gpt-6-3-astra` on AWS, Azure, and GCP. Its requirements include Unity Gateway, Responses API for tools, and Azure ADI Services.
- Standard Databricks short-context USD rates reproduce GPT-6.2 Sol: 3,000 × $2/M + 1,000 × $10/M = $0.016; GPT-6.1 Terra: $1/M + $5/M = $0.008. Gemini 4 Hydrogen uses $1.875/M + $9.375/M = $0.015. Hydrogen is excluded on Azure because it is absent from that supported-models inventory.
- Claude Haiku 5.5 costs $0.0008 on AWS/GCP and $0.0012 on Azure for the reference request. The difference follows the Databricks Anthropic conversion rates in the pricing source.
- OpenJev and TypeSafe Jev use `decision` with decision output and have no chat tiers.
- Version/snapshot matching rejects inherited earlier-version latency and benchmark evaluations predating a release. No fast member qualifies; the retained exact-model latency observations are from August 3, outside 90 days.

## Changes from v16

Added memberships: 109. Removed memberships: 0. v16 did not publish tiers, so all v17 memberships are additions. Existing v15/v16 artifact files are unchanged. The 108-record inventory is retained. Azure availability for GPT-6.3 Astra is added from the refreshed documentation.

## Thresholds

| Tier | Cloud | Evaluation | Date | Cohort | Thresholds |
| --- | --- | --- | --- | ---: | --- |
| frontier | all | artificial-analysis/intelligence_index | not supplied | 33 | minimum_intelligence=55 |
| document-analysis | all | arena/document/overall | 2026-11-30 | 21 | maximum_rank=8 |
| coding | all | arena/webdev/overall | 2026-12-13 | 44 | maximum_rank=15.5 |
| agentic-coding | all | design-arena/agents/fullstack | not supplied | 29 | maximum_rank=8 |
| data-analysis | all | design-arena/agents/spreadsheet | not supplied | 25 | maximum_rank=11 |
| coding | all | design-arena/models/codecategories | not supplied | 40 | maximum_rank=13.75 |
| agentic-coding | all | livebench/Agentic Coding | 2026-06-25 | 12 | maximum_rank=3.75 |
| coding | all | livebench/Coding | 2026-06-25 | 12 | maximum_rank=7 |
| data-analysis | all | livebench/Data Analysis | 2026-06-25 | 12 | maximum_rank=4.75 |
| reasoning | all | livebench/Reasoning | 2026-06-25 | 12 | maximum_rank=5.75 |
| budget | aws | databricks-standard-price | not supplied | 62 | maximum_reference_cost_usd=0.0042125 |
| value | aws | artificial-analysis/intelligence_index+databricks-standard-price | not supplied | 33 | minimum_intelligence=44; maximum_reference_cost_usd=0.016 |
| budget | azure | databricks-standard-price | not supplied | 56 | maximum_reference_cost_usd=0.0035625 |
| value | azure | artificial-analysis/intelligence_index+databricks-standard-price | not supplied | 28 | minimum_intelligence=44; maximum_reference_cost_usd=0.0164375 |
| budget | gcp | databricks-standard-price | not supplied | 57 | maximum_reference_cost_usd=0.006 |
| value | gcp | artificial-analysis/intelligence_index+databricks-standard-price | not supplied | 32 | minimum_intelligence=43; maximum_reference_cost_usd=0.016 |

Value publishes both the intelligence cohort and reference-cost cohort in `comparison_cohorts`; their coverage differs. Workload ranks stay within their source and evaluation release. Ties qualify. Membership can be supported independently by several evaluations.

## Coverage gaps

- Authenticated OpenRouter enrichment is disabled because no API key was supplied. Authenticated response parsing is tested using documented response shapes; paid access and billing remain unverified.
- Public Artificial Analysis and Design Arena metadata provide retrieval dates but no evaluation dates. The feed leaves evaluation dates absent. Retired/null Artificial Analysis coding and agentic indices do not support tiers.
- LiveBench workload results use the June 25 release. They remain dated evidence; speed alone has the explicit 90-day age limit. Newer models can qualify through Arena or Design Arena without inheriting older LiveBench measurements.
- Amazon Ergo has no comparable complete standard USD rate pair in the captured pricing tables. Its free-launch documentation does not establish complete gateway billing, so it contributes intelligence but no price membership.
- 31 eligible chat models lack a usable matched intelligence score and cannot qualify for frontier or value. They remain in the capability feed.
- Price cohorts exclude unsupported clouds, missing prices, incomplete input/output pairs, and hourly billing. No OpenRouter price is used.

## Memberships and supporting evidence

| Model | Tier | Cloud | Reason | Evidence |
| --- | --- | --- | --- | --- |
| `databricks-claude-fable-5` | document-analysis | all | arena document/overall rank 5 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Fable 5 (High); evaluated 2026-11-30; variant {"reasoning_effort": "high"}) |
| `databricks-claude-fable-5` | coding | all | livebench Coding rank 2 meets the Databricks cohort cutoff 7. | livebench/Coding (claude-fable-5-xhigh-effort; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-claude-fable-5` | data-analysis | all | livebench Data Analysis rank 4 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (claude-fable-5-xhigh-effort; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-claude-fable-5-1` | document-analysis | all | arena document/overall rank 1 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Fable 5.1 (Max); evaluated 2026-11-30; variant {"reasoning_effort": "max"}) |
| `databricks-claude-fable-5-1` | coding | all | arena webdev/overall rank 11 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 13 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Fable 5.1 (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (anthropic/claude-fable-5.1; evaluated date not supplied) |
| `databricks-claude-fable-5-1` | agentic-coding | all | design-arena agents/fullstack rank 7 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-fable-5.1; evaluated date not supplied) |
| `databricks-claude-fable-5-1` | data-analysis | all | design-arena agents/spreadsheet rank 3 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-fable-5.1; evaluated date not supplied) |
| `databricks-claude-fable-5-2` | frontier | all | Intelligence index 65 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-fable-5.2; evaluated date not supplied) |
| `databricks-claude-fable-5-2` | coding | all | arena webdev/overall rank 3 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 2 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Fable 5.2 (xHigh); evaluated 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (anthropic/claude-fable-5.2; evaluated date not supplied) |
| `databricks-claude-fable-5-2` | agentic-coding | all | design-arena agents/fullstack rank 1 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-fable-5.2; evaluated date not supplied) |
| `databricks-claude-fable-5-2` | data-analysis | all | design-arena agents/spreadsheet rank 1 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-fable-5.2; evaluated date not supplied) |
| `databricks-claude-haiku-5-5` | budget | aws | Standard aws reference request costs $0.0008, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-claude-haiku-5-5; evaluated date not supplied) |
| `databricks-claude-haiku-5-5` | budget | azure | Standard azure reference request costs $0.0012, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-claude-haiku-5-5; evaluated date not supplied) |
| `databricks-claude-haiku-5-5` | budget | gcp | Standard gcp reference request costs $0.0008, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-claude-haiku-5-5; evaluated date not supplied) |
| `databricks-claude-opus-4-6` | document-analysis | all | arena document/overall rank 3 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 4.6 (High); evaluated 2026-11-30; variant {"reasoning_effort": "high"}) |
| `databricks-claude-opus-4-6` | reasoning | all | livebench Reasoning rank 5 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (claude-opus-4-6-thinking-auto-high-effort; evaluated 2026-06-25; variant {"reasoning": true, "reasoning_effort": "high", "reasoning_mode": "thinking"}) |
| `databricks-claude-opus-4-7` | document-analysis | all | arena document/overall rank 6 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 4.7 (High); evaluated 2026-11-30; variant {"reasoning_effort": "high"}) |
| `databricks-claude-opus-4-7` | coding | all | livebench Coding rank 4 meets the Databricks cohort cutoff 7. | livebench/Coding (claude-opus-4-7-xhigh-effort; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-claude-opus-4-8` | agentic-coding | all | livebench Agentic Coding rank 1 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (claude-opus-4-8-xhigh-effort; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-claude-opus-4-8` | reasoning | all | livebench Reasoning rank 1 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (claude-opus-4-8-xhigh-effort; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-claude-opus-5` | document-analysis | all | arena document/overall rank 2 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 5 (High); evaluated 2026-11-30; variant {"reasoning_effort": "high"}) |
| `databricks-claude-opus-5-5` | frontier | all | Intelligence index 59 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-opus-5.5; evaluated date not supplied) |
| `databricks-claude-opus-5-5` | coding | all | arena webdev/overall rank 2 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 4 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Opus 5.5 (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (anthropic/claude-opus-5.5; evaluated date not supplied) |
| `databricks-claude-opus-5-5` | agentic-coding | all | design-arena agents/fullstack rank 2 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-opus-5.5; evaluated date not supplied) |
| `databricks-claude-opus-5-5` | data-analysis | all | design-arena agents/spreadsheet rank 9 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-opus-5.5; evaluated date not supplied) |
| `databricks-claude-sonnet-5-5` | frontier | all | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-sonnet-5.5; evaluated date not supplied) |
| `databricks-claude-sonnet-5-5` | coding | all | arena webdev/overall rank 5 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 7 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Sonnet 5.5 (xHigh); evaluated 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (anthropic/claude-sonnet-5.5; evaluated date not supplied) |
| `databricks-claude-sonnet-5-5` | agentic-coding | all | design-arena agents/fullstack rank 3 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-sonnet-5.5; evaluated date not supplied) |
| `databricks-deepseek-v4-1-flash-1017` | budget | aws | Standard aws reference request costs $0.0021, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-deepseek-v4-1-flash-1017; evaluated date not supplied) |
| `databricks-deepseek-v4-1-flash-1017` | budget | azure | Standard azure reference request costs $0.0021, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-deepseek-v4-1-flash-1017; evaluated date not supplied) |
| `databricks-deepseek-v4-1-flash-1017` | budget | gcp | Standard gcp reference request costs $0.0021, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-deepseek-v4-1-flash-1017; evaluated date not supplied) |
| `databricks-deepseek-v4-1-flash-1017-fast` | budget | aws | Standard aws reference request costs $0.0042, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-deepseek-v4-1-flash-1017-fast; evaluated date not supplied) |
| `databricks-gemini-3-1-flash-lite` | budget | aws | Standard aws reference request costs $0.00375, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gemini-3-1-flash-lite; evaluated date not supplied) |
| `databricks-gemini-3-1-flash-lite` | budget | gcp | Standard gcp reference request costs $0.00375, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gemini-3-1-flash-lite; evaluated date not supplied) |
| `databricks-gemini-3-5-flash-lite` | budget | gcp | Standard gcp reference request costs $0.00425, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gemini-3-5-flash-lite; evaluated date not supplied) |
| `databricks-gemini-3-8-flash` | budget | gcp | Standard gcp reference request costs $0.006, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gemini-3-8-flash; evaluated date not supplied) |
| `databricks-gemini-4-carbon` | frontier | all | Intelligence index 60 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-carbon; evaluated date not supplied) |
| `databricks-gemini-4-carbon` | coding | all | arena webdev/overall rank 7 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 5 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Gemini 4 Carbon (High); evaluated 2026-12-13; variant {"reasoning_effort": "high"}); design-arena/models/codecategories (google/gemini-4-carbon; evaluated date not supplied) |
| `databricks-gemini-4-neon` | frontier | all | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-neon; evaluated date not supplied) |
| `databricks-gemini-4-neon` | coding | all | arena webdev/overall rank 8 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 6 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Gemini 4 Neon (xHigh); evaluated 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (google/gemini-4-neon; evaluated date not supplied) |
| `databricks-gemini-4-neon` | agentic-coding | all | design-arena agents/fullstack rank 5 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (google/gemini-4-neon; evaluated date not supplied) |
| `databricks-gemini-4-neon` | data-analysis | all | design-arena agents/spreadsheet rank 10 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (google/gemini-4-neon; evaluated date not supplied) |
| `databricks-gemma-3-12b` | budget | aws | Standard aws reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gemma-3-12b; evaluated date not supplied) |
| `databricks-gemma-3-12b` | budget | azure | Standard azure reference request costs $0.00095, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gemma-3-12b; evaluated date not supplied) |
| `databricks-gemma-3-12b` | budget | gcp | Standard gcp reference request costs $0.00095, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gemma-3-12b; evaluated date not supplied) |
| `databricks-glm-5-3-flash` | budget | aws | Standard aws reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-glm-5-3-flash; evaluated date not supplied) |
| `databricks-glm-5-3-flash` | budget | azure | Standard azure reference request costs $0.00095, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-glm-5-3-flash; evaluated date not supplied) |
| `databricks-glm-5-3-flash` | budget | gcp | Standard gcp reference request costs $0.00095, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-glm-5-3-flash; evaluated date not supplied) |
| `databricks-glm-5-4` | agentic-coding | all | design-arena agents/fullstack rank 6 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (z-ai/glm-5.4; evaluated date not supplied) |
| `databricks-gpt-5-4` | agentic-coding | all | livebench Agentic Coding rank 2 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (gpt-5.4-xhigh; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-gpt-5-4` | data-analysis | all | livebench Data Analysis rank 3 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (gpt-5.4-xhigh; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-gpt-5-4-nano` | budget | aws | Standard aws reference request costs $0.00185, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gpt-5-4-nano; evaluated date not supplied) |
| `databricks-gpt-5-4-nano` | budget | azure | Standard azure reference request costs $0.00185, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gpt-5-4-nano; evaluated date not supplied) |
| `databricks-gpt-5-4-nano` | budget | gcp | Standard gcp reference request costs $0.00185, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gpt-5-4-nano; evaluated date not supplied) |
| `databricks-gpt-5-5` | document-analysis | all | arena document/overall rank 8 meets the Databricks cohort cutoff 8. | arena/document/overall (GPT-5.5 (High); evaluated 2026-11-30; variant {"reasoning_effort": "high"}) |
| `databricks-gpt-5-5` | agentic-coding | all | livebench Agentic Coding rank 3 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (gpt-5.5-xhigh; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-gpt-5-5` | coding | all | livebench Coding rank 3 meets the Databricks cohort cutoff 7. | livebench/Coding (gpt-5.5-xhigh; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-gpt-5-5` | data-analysis | all | livebench Data Analysis rank 1 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (gpt-5.5-xhigh; evaluated 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `databricks-gpt-5-5` | reasoning | all | livebench Reasoning rank 2 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (gpt-5.5-high; evaluated 2026-06-25; variant {"reasoning_effort": "high"}) |
| `databricks-gpt-5-6-luna` | budget | aws | Standard aws reference request costs $0.0018, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gpt-5-6-luna; evaluated date not supplied) |
| `databricks-gpt-5-6-luna` | budget | azure | Standard azure reference request costs $0.0018, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gpt-5-6-luna; evaluated date not supplied) |
| `databricks-gpt-5-6-luna` | budget | gcp | Standard gcp reference request costs $0.0018, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gpt-5-6-luna; evaluated date not supplied) |
| `databricks-gpt-6-1-sol` | frontier | all | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.1-sol; evaluated date not supplied) |
| `databricks-gpt-6-1-sol` | coding | all | arena webdev/overall rank 10 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 8 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (GPT-6.1 Sol (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (openai/gpt-6.1-sol; evaluated date not supplied) |
| `databricks-gpt-6-1-terra` | value | aws | Intelligence 51 and $0.008 reference cost meet the aws medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.1-terra; evaluated date not supplied); databricks-standard-price/aws (databricks-gpt-6-1-terra; evaluated date not supplied) |
| `databricks-gpt-6-1-terra` | value | azure | Intelligence 51 and $0.008 reference cost meet the azure medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.1-terra; evaluated date not supplied); databricks-standard-price/azure (databricks-gpt-6-1-terra; evaluated date not supplied) |
| `databricks-gpt-6-1-terra` | value | gcp | Intelligence 51 and $0.008 reference cost meet the gcp medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.1-terra; evaluated date not supplied); databricks-standard-price/gcp (databricks-gpt-6-1-terra; evaluated date not supplied) |
| `databricks-gpt-6-astra` | frontier | all | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6-astra; evaluated date not supplied) |
| `databricks-gpt-6-astra` | coding | all | arena webdev/overall rank 6 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6 Astra (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}) |
| `databricks-gpt-6-luna` | budget | aws | Standard aws reference request costs $0.0008, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gpt-6-luna; evaluated date not supplied) |
| `databricks-gpt-6-luna` | budget | azure | Standard azure reference request costs $0.0008, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gpt-6-luna; evaluated date not supplied) |
| `databricks-gpt-6-luna` | budget | gcp | Standard gcp reference request costs $0.0008, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gpt-6-luna; evaluated date not supplied) |
| `databricks-gpt-oss-120b` | budget | aws | Standard aws reference request costs $0.00105, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gpt-oss-120b; evaluated date not supplied) |
| `databricks-gpt-oss-120b` | budget | azure | Standard azure reference request costs $0.00105, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gpt-oss-120b; evaluated date not supplied) |
| `databricks-gpt-oss-120b` | budget | gcp | Standard gcp reference request costs $0.00105, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gpt-oss-120b; evaluated date not supplied) |
| `databricks-gpt-oss-20b` | budget | aws | Standard aws reference request costs $0.00051, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-gpt-oss-20b; evaluated date not supplied) |
| `databricks-gpt-oss-20b` | budget | azure | Standard azure reference request costs $0.00051, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-gpt-oss-20b; evaluated date not supplied) |
| `databricks-gpt-oss-20b` | budget | gcp | Standard gcp reference request costs $0.00051, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-gpt-oss-20b; evaluated date not supplied) |
| `databricks-grok-4-6` | data-analysis | all | design-arena agents/spreadsheet rank 11 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (x-ai/grok-4.6; evaluated date not supplied) |
| `databricks-grok-4-7` | data-analysis | all | design-arena agents/spreadsheet rank 2 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (x-ai/grok-4.7; evaluated date not supplied) |
| `databricks-kimi-k3` | agentic-coding | all | design-arena agents/fullstack rank 8 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (moonshotai/kimi-k3; evaluated date not supplied) |
| `databricks-kimi-k3` | coding | all | design-arena models/codecategories rank 9 meets the Databricks cohort cutoff 13.75. | design-arena/models/codecategories (moonshotai/kimi-k3; evaluated date not supplied) |
| `databricks-kimi-k3-1-pro` | agentic-coding | all | design-arena agents/fullstack rank 4 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (moonshotai/kimi-k3.1-pro; evaluated date not supplied) |
| `databricks-kimi-k3-1-pro` | data-analysis | all | design-arena agents/spreadsheet rank 6 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (moonshotai/kimi-k3.1-pro; evaluated date not supplied) |
| `databricks-kimi-k3-1-pro` | coding | all | design-arena models/codecategories rank 11 meets the Databricks cohort cutoff 13.75. | design-arena/models/codecategories (moonshotai/kimi-k3.1-pro; evaluated date not supplied) |
| `databricks-llama-4-maverick` | budget | aws | Standard aws reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-llama-4-maverick; evaluated date not supplied) |
| `databricks-llama-4-maverick` | budget | azure | Standard azure reference request costs $0.003, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-llama-4-maverick; evaluated date not supplied) |
| `databricks-meta-llama-3-1-8b-instruct` | budget | aws | Standard aws reference request costs $0.0009, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-meta-llama-3-1-8b-instruct; evaluated date not supplied) |
| `databricks-meta-llama-3-1-8b-instruct` | budget | azure | Standard azure reference request costs $0.0009, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-meta-llama-3-1-8b-instruct; evaluated date not supplied) |
| `databricks-meta-llama-3-3-70b-instruct` | budget | aws | Standard aws reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-meta-llama-3-3-70b-instruct; evaluated date not supplied) |
| `databricks-meta-llama-3-3-70b-instruct` | budget | azure | Standard azure reference request costs $0.003, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-meta-llama-3-3-70b-instruct; evaluated date not supplied) |
| `databricks-meta-llama-3-3-70b-instruct` | budget | gcp | Standard gcp reference request costs $0.003, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-meta-llama-3-3-70b-instruct; evaluated date not supplied) |
| `databricks-qwen3-next-80b-a3b-instruct` | budget | aws | Standard aws reference request costs $0.00165, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-qwen3-next-80b-a3b-instruct; evaluated date not supplied) |
| `databricks-qwen3-next-80b-a3b-instruct` | budget | azure | Standard azure reference request costs $0.00165, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-qwen3-next-80b-a3b-instruct; evaluated date not supplied) |
| `databricks-qwen3-next-80b-a3b-instruct` | budget | gcp | Standard gcp reference request costs $0.00165, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-qwen3-next-80b-a3b-instruct; evaluated date not supplied) |
| `databricks-qwen35-122b-a10b` | budget | aws | Standard aws reference request costs $0.00286, within the least expensive quartile ($0.0042125). | databricks-standard-price/aws (databricks-qwen35-122b-a10b; evaluated date not supplied) |
| `databricks-qwen35-122b-a10b` | budget | azure | Standard azure reference request costs $0.00286, within the least expensive quartile ($0.0035625). | databricks-standard-price/azure (databricks-qwen35-122b-a10b; evaluated date not supplied) |
| `databricks-qwen35-122b-a10b` | budget | gcp | Standard gcp reference request costs $0.00286, within the least expensive quartile ($0.006). | databricks-standard-price/gcp (databricks-qwen35-122b-a10b; evaluated date not supplied) |
| `system.ai.gemini-4-hydrogen` | value | aws | Intelligence 54 and $0.015 reference cost meet the aws medians and have no dominating peer. | artificial-analysis/intelligence_index (google/gemini-4-hydrogen; evaluated date not supplied); databricks-standard-price/aws (system.ai.gemini-4-hydrogen; evaluated date not supplied) |
| `system.ai.gemini-4-hydrogen` | value | gcp | Intelligence 54 and $0.015 reference cost meet the gcp medians and have no dominating peer. | artificial-analysis/intelligence_index (google/gemini-4-hydrogen; evaluated date not supplied); databricks-standard-price/gcp (system.ai.gemini-4-hydrogen; evaluated date not supplied) |
| `system.ai.gpt-6-2-astra` | frontier | all | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-astra; evaluated date not supplied) |
| `system.ai.gpt-6-2-astra` | coding | all | arena webdev/overall rank 4 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6.2 Astra (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}) |
| `system.ai.gpt-6-2-sol` | frontier | all | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; evaluated date not supplied) |
| `system.ai.gpt-6-2-sol` | coding | all | arena webdev/overall rank 9 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6.2 Sol (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}) |
| `system.ai.gpt-6-2-sol` | value | aws | Intelligence 57 and $0.016 reference cost meet the aws medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; evaluated date not supplied); databricks-standard-price/aws (system.ai.gpt-6-2-sol; evaluated date not supplied) |
| `system.ai.gpt-6-2-sol` | value | azure | Intelligence 57 and $0.016 reference cost meet the azure medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; evaluated date not supplied); databricks-standard-price/azure (system.ai.gpt-6-2-sol; evaluated date not supplied) |
| `system.ai.gpt-6-2-sol` | value | gcp | Intelligence 57 and $0.016 reference cost meet the gcp medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; evaluated date not supplied); databricks-standard-price/gcp (system.ai.gpt-6-2-sol; evaluated date not supplied) |
| `system.ai.gpt-6-3-astra` | frontier | all | Intelligence index 64 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.3-astra; evaluated date not supplied) |
| `system.ai.gpt-6-3-astra` | coding | all | arena webdev/overall rank 1 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 1 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (GPT-6.3 Astra (Max); evaluated 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (openai/gpt-6.3-astra; evaluated date not supplied) |
