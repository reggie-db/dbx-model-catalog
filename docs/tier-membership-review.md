# Tier membership review

Snapshot: 2026-12-15T03:13:51.745503Z. Schema 17, policy 1. Price aggregation: arithmetic mean.

The catalog contains 108 Databricks records, 64 eligible active chat models, 62 comparable average prices, and 33 matched intelligence scores. The active selection feed has 72 candidates.

## Independent checks

Recomputed costs directly from the captured standard Databricks rate rows using decimal arithmetic. For each model, calculate the 3,000 uncached input + 1,000 output reference request on each active documented cloud with complete rates, then take the arithmetic mean. Missing, retired, hourly, priority-only, or incomplete rates contribute no term and are never treated as zero. The average is global; availability and publisher restrictions recompute comparison cohorts while retaining cross-cloud price averages.

Recomputed quartiles independently with linear interpolation: frontier cutoff 55; budget cutoff $0.0042125; value minimum intelligence 44 and maximum average cost $0.016. All computed memberships, costs and threshold cohorts agree with the publication. Every supporting evidence ID resolves to usable attributed evidence; every member has an active documented Databricks endpoint or model service. There are no cloud fields on memberships or thresholds, and no duplicate tiers per model.

Global Value members: `system.ai.gpt-6-1-terra`, `system.ai.gemini-4-hydrogen`, `system.ai.gpt-6-2-sol`.

Claude Haiku 5.5 provides a cross-cloud sanity check: $0.0008 on AWS/GCP and $0.0012 on Azure average to $0.0009333333 per reference request. It receives one Budget membership. Gemini 4 Hydrogen receives one global Value membership and remains unavailable on Azure. GPT-6.3 Astra is documented on all three clouds. Fast uses historical exact-model measurements because no eligible measurements are within 90 days; memberships are marked `stale`. OpenJev and TypeSafe Jev remain decision models without chat tiers.

## Changes

79 global memberships are additions relative to v16, which did not publish tiers. Relative to the unmerged cloud-scoped implementation, cloud duplicates are collapsed; global model/tier additions: 0, removals: 2. Gemini 3.5 Flash Lite ($0.00425) and Gemini 3.8 Flash ($0.006) exceed the global Budget cutoff of $0.0042125 and lose their earlier cloud-scoped Budget memberships. The v15/v16 artifact files remain unchanged.

Current canonical IDs prefer documented `system.ai.*` services. Endpoint aliases still resolve. Four historical Fast memberships were added by the latest freshness fallback policy; every other global membership is unchanged. Consumers can inspect `basis` to distinguish measured, stale, and fallback results.

## Thresholds

| Tier | Evaluation | Date | Cohort | Thresholds |
| --- | --- | --- | ---: | --- |
| frontier | artificial-analysis/intelligence_index | not supplied | 33 | minimum_intelligence=55 |
| document-analysis | arena/document/overall | 2026-11-30 | 21 | maximum_rank=8 |
| coding | arena/webdev/overall | 2026-12-13 | 44 | maximum_rank=15.5 |
| agentic-coding | design-arena/agents/fullstack | not supplied | 29 | maximum_rank=8 |
| data-analysis | design-arena/agents/spreadsheet | not supplied | 25 | maximum_rank=11 |
| coding | design-arena/models/codecategories | not supplied | 40 | maximum_rank=13.75 |
| fast | latency/response-512-tokens | not supplied | 13 | maximum_score=4100 |
| agentic-coding | livebench/Agentic Coding | 2026-06-25 | 12 | maximum_rank=3.75 |
| coding | livebench/Coding | 2026-06-25 | 12 | maximum_rank=7 |
| data-analysis | livebench/Data Analysis | 2026-06-25 | 12 | maximum_rank=4.75 |
| reasoning | livebench/Reasoning | 2026-06-25 | 12 | maximum_rank=5.75 |
| budget | databricks-standard-price | not supplied | 62 | maximum_reference_cost_usd=0.0042125 |
| value | artificial-analysis/intelligence_index+databricks-standard-price | not supplied | 33 | minimum_intelligence=44; maximum_reference_cost_usd=0.016 |

## Memberships

| Model | Tier | Basis | Reason | Evidence |
| --- | --- | --- | --- | --- |
| `system.ai.gpt-6-3-astra` | frontier | measured | Intelligence index 64 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.3-astra; published date not supplied) |
| `system.ai.gpt-6-3-astra` | coding | measured | arena webdev/overall rank 1 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 1 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (GPT-6.3 Astra (Max); published 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (openai/gpt-6.3-astra; published date not supplied) |
| `system.ai.gemini-4-neon` | frontier | measured | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-neon; published date not supplied) |
| `system.ai.gemini-4-neon` | coding | measured | arena webdev/overall rank 8 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 6 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Gemini 4 Neon (xHigh); published 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (google/gemini-4-neon; published date not supplied) |
| `system.ai.gemini-4-neon` | agentic-coding | measured | design-arena agents/fullstack rank 5 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (google/gemini-4-neon; published date not supplied) |
| `system.ai.gemini-4-neon` | data-analysis | measured | design-arena agents/spreadsheet rank 10 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (google/gemini-4-neon; published date not supplied) |
| `system.ai.gpt-6-2-astra` | frontier | measured | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-astra; published date not supplied) |
| `system.ai.gpt-6-2-astra` | coding | measured | arena webdev/overall rank 4 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6.2 Astra (Max); published 2026-12-13; variant {"reasoning_effort": "max"}) |
| `system.ai.gpt-6-2-sol` | frontier | measured | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; published date not supplied) |
| `system.ai.gpt-6-2-sol` | coding | measured | arena webdev/overall rank 9 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6.2 Sol (Max); published 2026-12-13; variant {"reasoning_effort": "max"}) |
| `system.ai.gpt-6-2-sol` | value | measured | Intelligence 57 and $0.016 average reference cost meet the medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; published date not supplied); databricks-standard-price/average_reference_cost (system.ai.gpt-6-2-sol; published date not supplied) |
| `system.ai.gemini-4-hydrogen` | value | measured | Intelligence 54 and $0.015 average reference cost meet the medians and have no dominating peer. | artificial-analysis/intelligence_index (google/gemini-4-hydrogen; published date not supplied); databricks-standard-price/average_reference_cost (system.ai.gemini-4-hydrogen; published date not supplied) |
| `system.ai.gemini-4-carbon` | frontier | measured | Intelligence index 60 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-carbon; published date not supplied) |
| `system.ai.gemini-4-carbon` | coding | measured | arena webdev/overall rank 7 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 5 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Gemini 4 Carbon (High); published 2026-12-13; variant {"reasoning_effort": "high"}); design-arena/models/codecategories (google/gemini-4-carbon; published date not supplied) |
| `system.ai.claude-fable-5-2` | frontier | measured | Intelligence index 65 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-fable-5.2; published date not supplied) |
| `system.ai.claude-fable-5-2` | coding | measured | arena webdev/overall rank 3 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 2 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Fable 5.2 (xHigh); published 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (anthropic/claude-fable-5.2; published date not supplied) |
| `system.ai.claude-fable-5-2` | agentic-coding | measured | design-arena agents/fullstack rank 1 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-fable-5.2; published date not supplied) |
| `system.ai.claude-fable-5-2` | data-analysis | measured | design-arena agents/spreadsheet rank 1 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-fable-5.2; published date not supplied) |
| `system.ai.gpt-6-1-terra` | value | measured | Intelligence 51 and $0.008 average reference cost meet the medians and have no dominating peer. | artificial-analysis/intelligence_index (openai/gpt-6.1-terra; published date not supplied); databricks-standard-price/average_reference_cost (system.ai.gpt-6-1-terra; published date not supplied) |
| `system.ai.gpt-6-1-sol` | frontier | measured | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.1-sol; published date not supplied) |
| `system.ai.gpt-6-1-sol` | coding | measured | arena webdev/overall rank 10 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 8 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (GPT-6.1 Sol (Max); published 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (openai/gpt-6.1-sol; published date not supplied) |
| `system.ai.gpt-6-luna` | budget | measured | Average standard reference request costs $0.0008, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-6-luna; published date not supplied) |
| `system.ai.gpt-6-astra` | frontier | measured | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6-astra; published date not supplied) |
| `system.ai.gpt-6-astra` | coding | measured | arena webdev/overall rank 6 meets the Databricks cohort cutoff 15.5. | arena/webdev/overall (GPT-6 Astra (Max); published 2026-12-13; variant {"reasoning_effort": "max"}) |
| `system.ai.gpt-5-6-luna` | budget | measured | Average standard reference request costs $0.0018, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-5-6-luna; published date not supplied) |
| `system.ai.gpt-5-5` | document-analysis | measured | arena document/overall rank 8 meets the Databricks cohort cutoff 8. | arena/document/overall (GPT-5.5 (High); published 2026-11-30; variant {"reasoning_effort": "high"}) |
| `system.ai.gpt-5-5` | agentic-coding | measured | livebench Agentic Coding rank 3 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (gpt-5.5-xhigh; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.gpt-5-5` | coding | measured | livebench Coding rank 3 meets the Databricks cohort cutoff 7. | livebench/Coding (gpt-5.5-xhigh; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.gpt-5-5` | data-analysis | measured | livebench Data Analysis rank 1 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (gpt-5.5-xhigh; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.gpt-5-5` | reasoning | measured | livebench Reasoning rank 2 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (gpt-5.5-high; published 2026-06-25; variant {"reasoning_effort": "high"}) |
| `system.ai.gpt-5-4` | agentic-coding | measured | livebench Agentic Coding rank 2 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (gpt-5.4-xhigh; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.gpt-5-4` | data-analysis | measured | livebench Data Analysis rank 3 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (gpt-5.4-xhigh; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.gpt-5-4-mini` | fast | stale | latency response-512-tokens score 3840 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gpt-5-4-mini; published 2026-08-03) |
| `system.ai.gpt-5-4-nano` | fast | stale | latency response-512-tokens score 4100 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gpt-5-4-nano; published 2026-08-03) |
| `system.ai.gpt-5-4-nano` | budget | measured | Average standard reference request costs $0.00185, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-5-4-nano; published date not supplied) |
| `system.ai.gemini-3-5-flash` | fast | stale | latency response-512-tokens score 3340 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gemini-3-5-flash; published 2026-08-03) |
| `system.ai.gemini-3-1-flash-lite` | fast | stale | latency response-512-tokens score 2551 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gemini-3-1-flash-lite; published 2026-08-03) |
| `system.ai.gemini-3-1-flash-lite` | budget | measured | Average standard reference request costs $0.00375, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gemini-3-1-flash-lite; published date not supplied) |
| `system.ai.qwen35-122b-a10b` | budget | measured | Average standard reference request costs $0.00286, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.qwen35-122b-a10b; published date not supplied) |
| `system.ai.qwen3-next-80b-a3b-instruct` | budget | measured | Average standard reference request costs $0.00165, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.qwen3-next-80b-a3b-instruct; published date not supplied) |
| `system.ai.grok-4-7` | data-analysis | measured | design-arena agents/spreadsheet rank 2 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (x-ai/grok-4.7; published date not supplied) |
| `system.ai.grok-4-6` | data-analysis | measured | design-arena agents/spreadsheet rank 11 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (x-ai/grok-4.6; published date not supplied) |
| `system.ai.glm-5-4` | agentic-coding | measured | design-arena agents/fullstack rank 6 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (z-ai/glm-5.4; published date not supplied) |
| `system.ai.glm-5-3-flash` | budget | measured | Average standard reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.glm-5-3-flash; published date not supplied) |
| `system.ai.kimi-k3-1-pro` | agentic-coding | measured | design-arena agents/fullstack rank 4 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (moonshotai/kimi-k3.1-pro; published date not supplied) |
| `system.ai.kimi-k3-1-pro` | data-analysis | measured | design-arena agents/spreadsheet rank 6 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (moonshotai/kimi-k3.1-pro; published date not supplied) |
| `system.ai.kimi-k3-1-pro` | coding | measured | design-arena models/codecategories rank 11 meets the Databricks cohort cutoff 13.75. | design-arena/models/codecategories (moonshotai/kimi-k3.1-pro; published date not supplied) |
| `system.ai.kimi-k3` | agentic-coding | measured | design-arena agents/fullstack rank 8 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (moonshotai/kimi-k3; published date not supplied) |
| `system.ai.kimi-k3` | coding | measured | design-arena models/codecategories rank 9 meets the Databricks cohort cutoff 13.75. | design-arena/models/codecategories (moonshotai/kimi-k3; published date not supplied) |
| `system.ai.deepseek-v4-1-flash-1017` | budget | measured | Average standard reference request costs $0.0021, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.deepseek-v4-1-flash-1017; published date not supplied) |
| `system.ai.deepseek-v4-1-flash-1017-fast` | budget | measured | Average standard reference request costs $0.0042, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.deepseek-v4-1-flash-1017-fast; published date not supplied) |
| `system.ai.gpt-oss-120b` | budget | measured | Average standard reference request costs $0.00105, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-oss-120b; published date not supplied) |
| `system.ai.gpt-oss-20b` | budget | measured | Average standard reference request costs $0.00051, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-oss-20b; published date not supplied) |
| `system.ai.gemma-3-12b` | budget | measured | Average standard reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gemma-3-12b; published date not supplied) |
| `system.ai.llama-4-maverick` | budget | measured | Average standard reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.llama-4-maverick; published date not supplied) |
| `system.ai.meta-llama-3-3-70b-instruct` | budget | measured | Average standard reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.meta-llama-3-3-70b-instruct; published date not supplied) |
| `system.ai.meta-llama-3-1-8b-instruct` | budget | measured | Average standard reference request costs $0.0009, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.meta-llama-3-1-8b-instruct; published date not supplied) |
| `system.ai.claude-haiku-5-5` | budget | measured | Average standard reference request costs $0.000933333, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.claude-haiku-5-5; published date not supplied) |
| `system.ai.claude-sonnet-5-5` | frontier | measured | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-sonnet-5.5; published date not supplied) |
| `system.ai.claude-sonnet-5-5` | coding | measured | arena webdev/overall rank 5 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 7 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Sonnet 5.5 (xHigh); published 2026-12-13; variant {"reasoning_effort": "xhigh"}); design-arena/models/codecategories (anthropic/claude-sonnet-5.5; published date not supplied) |
| `system.ai.claude-sonnet-5-5` | agentic-coding | measured | design-arena agents/fullstack rank 3 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-sonnet-5.5; published date not supplied) |
| `system.ai.claude-fable-5-1` | document-analysis | measured | arena document/overall rank 1 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Fable 5.1 (Max); published 2026-11-30; variant {"reasoning_effort": "max"}) |
| `system.ai.claude-fable-5-1` | coding | measured | arena webdev/overall rank 11 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 13 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Fable 5.1 (Max); published 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (anthropic/claude-fable-5.1; published date not supplied) |
| `system.ai.claude-fable-5-1` | agentic-coding | measured | design-arena agents/fullstack rank 7 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-fable-5.1; published date not supplied) |
| `system.ai.claude-fable-5-1` | data-analysis | measured | design-arena agents/spreadsheet rank 3 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-fable-5.1; published date not supplied) |
| `system.ai.claude-fable-5` | document-analysis | measured | arena document/overall rank 5 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Fable 5 (High); published 2026-11-30; variant {"reasoning_effort": "high"}) |
| `system.ai.claude-fable-5` | coding | measured | livebench Coding rank 2 meets the Databricks cohort cutoff 7. | livebench/Coding (claude-fable-5-xhigh-effort; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.claude-fable-5` | data-analysis | measured | livebench Data Analysis rank 4 meets the Databricks cohort cutoff 4.75. | livebench/Data Analysis (claude-fable-5-xhigh-effort; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.claude-opus-5-5` | frontier | measured | Intelligence index 59 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-opus-5.5; published date not supplied) |
| `system.ai.claude-opus-5-5` | coding | measured | arena webdev/overall rank 2 meets the Databricks cohort cutoff 15.5. design-arena models/codecategories rank 4 meets the Databricks cohort cutoff 13.75. | arena/webdev/overall (Claude Opus 5.5 (Max); published 2026-12-13; variant {"reasoning_effort": "max"}); design-arena/models/codecategories (anthropic/claude-opus-5.5; published date not supplied) |
| `system.ai.claude-opus-5-5` | agentic-coding | measured | design-arena agents/fullstack rank 2 meets the Databricks cohort cutoff 8. | design-arena/agents/fullstack (anthropic/claude-opus-5.5; published date not supplied) |
| `system.ai.claude-opus-5-5` | data-analysis | measured | design-arena agents/spreadsheet rank 9 meets the Databricks cohort cutoff 11. | design-arena/agents/spreadsheet (anthropic/claude-opus-5.5; published date not supplied) |
| `system.ai.claude-opus-5` | document-analysis | measured | arena document/overall rank 2 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 5 (High); published 2026-11-30; variant {"reasoning_effort": "high"}) |
| `system.ai.claude-opus-4-8` | agentic-coding | measured | livebench Agentic Coding rank 1 meets the Databricks cohort cutoff 3.75. | livebench/Agentic Coding (claude-opus-4-8-xhigh-effort; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.claude-opus-4-8` | reasoning | measured | livebench Reasoning rank 1 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (claude-opus-4-8-xhigh-effort; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.claude-opus-4-7` | document-analysis | measured | arena document/overall rank 6 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 4.7 (High); published 2026-11-30; variant {"reasoning_effort": "high"}) |
| `system.ai.claude-opus-4-7` | coding | measured | livebench Coding rank 4 meets the Databricks cohort cutoff 7. | livebench/Coding (claude-opus-4-7-xhigh-effort; published 2026-06-25; variant {"reasoning_effort": "xhigh"}) |
| `system.ai.claude-opus-4-6` | document-analysis | measured | arena document/overall rank 3 meets the Databricks cohort cutoff 8. | arena/document/overall (Claude Opus 4.6 (High); published 2026-11-30; variant {"reasoning_effort": "high"}) |
| `system.ai.claude-opus-4-6` | reasoning | measured | livebench Reasoning rank 5 meets the Databricks cohort cutoff 5.75. | livebench/Reasoning (claude-opus-4-6-thinking-auto-high-effort; published 2026-06-25; variant {"reasoning": true, "reasoning_effort": "high", "reasoning_mode": "thinking"}) |
