# Model group membership review

Snapshot: 2026-12-15T03:13:51.745503Z. Schema 18, policy 2.

## Four-group policy

| Group | Purpose | Rule |
| --- | --- | --- |
| frontier | Highest capability for difficult architecture, diagnosis and critical review. Prioritize quality over speed and cost. This group does not prescribe a reasoning effort. | Top quartile of Artificial Analysis intelligence scores among eligible Databricks models. |
| advanced | Strong general capability for substantial everyday work, including implementation, analysis and documents. | At or above the median Artificial Analysis intelligence score among eligible Databricks models. Includes Frontier models; prices do not restrict capability membership. |
| fast | Quick responses for focused questions, lookups, explanations and small changes. Inspect evidence freshness when latency matters. | Fastest quartile of comparable exact-model latency measurements collected within 90 days. If none are recent, use the latest valid historical measurements. |
| economy | Low cost for routine, bounded work such as extraction, formatting and short summaries. | Lowest quartile of average standard Databricks reference costs across eligible models. Each model uses the arithmetic mean across active clouds with complete token prices. |

Frontier and Advanced overlap by design. Advanced depends on capability alone, so missing prices or premium prices cannot remove a capable model. Economy uses the arithmetic mean of complete standard reference-request prices across active documented clouds. No cloud-specific groups are published. Workload evaluations and their settings remain in evidence; they no longer create memberships.

## Changes from schema v17

The inventory retains 108 records. Current memberships: 47. Group/model additions: 33; removals: 65. Frontier and Fast retain their previous memberships. Budget becomes Economy; Advanced replaces the price-constrained Value objective with upper-half capability. Coding, Agentic Coding, Document Analysis, Data Analysis and Reasoning groups are removed. Their source evidence remains available.

Schema v15, v16 and v17 artifacts are retained unchanged. Current SDKs target schema v18; consumers of the previous nine-group v17 format can retain the previous compatible SDK. Existing `tier` filter and `tiers` membership field names remain stable.

## Thresholds

| Group | Evaluation | Cohort | Thresholds |
| --- | --- | ---: | --- |
| frontier | artificial-analysis/intelligence_index | 33 | minimum_intelligence=55 |
| advanced | artificial-analysis/intelligence_index | 33 | minimum_intelligence=44 |
| fast | latency/response-512-tokens | 13 | maximum_score=4100 |
| economy | databricks-standard-price | 62 | maximum_reference_cost_usd=0.0042125 |

## Independent sanity checks

A separate audit recalculated intelligence percentiles, complete per-cloud prices, arithmetic means, latency cohorts and freshness from the source rows. It verified all memberships, supporting evidence, chronology, documented active eligibility and the exclusion of external-only models. Full Python/TypeScript feed parity passed for every scenario below.

| Scenario | Eligible unique models | Frontier | Advanced | Fast | Economy |
| --- | ---: | ---: | ---: | ---: | ---: |
| public | 64 | 10 | 17 | 4 | 16 |
| excluded | 32 | 4 | 8 | 1 | 8 |
| fevm | 45 | 6 | 10 | 3 | 13 |
| e2 | 51 | 6 | 11 | 4 | 13 |

Claude Haiku 5.5 costs $0.0008 on AWS/GCP and $0.0012 on Azure for the reference request: the global arithmetic mean is $0.0009333333. It receives one Economy membership. GPT-6.3 Astra is documented on all three clouds. OpenJev and TypeSafe Jev remain decision models without chat group memberships.

## Coverage and fallback

- All Fast memberships use historical exact-model observations and are explicitly `stale`. There are no eligible latency observations within 90 days.
- Missing-evidence singleton and empty-pool tests confirm that groups receive explicit fallback memberships only when eligible Databricks candidates exist; no scores, prices or thresholds are invented.
- Public Artificial Analysis metadata supplies retrieval dates but no evaluation dates or reasoning-effort settings. Missing dates and settings remain unknown.
- Authenticated OpenRouter enrichment remains optional and disabled without a key. Billing has not been verified with a supplied key.
- Missing, incomplete, hourly and priority-only prices do not enter Economy thresholds. No OpenRouter prices replace Databricks prices.

## Memberships and supporting evidence

| Model | Group | Basis | Reason | Evidence |
| --- | --- | --- | --- | --- |
| `system.ai.gpt-6-3-astra` | frontier | measured | Intelligence index 64 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.3-astra; date not supplied) |
| `system.ai.gpt-6-3-astra` | advanced | measured | Intelligence index 64 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6.3-astra; date not supplied) |
| `system.ai.gemini-4-neon` | frontier | measured | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-neon; date not supplied) |
| `system.ai.gemini-4-neon` | advanced | measured | Intelligence index 62 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (google/gemini-4-neon; date not supplied) |
| `system.ai.gpt-6-2-astra` | frontier | measured | Intelligence index 62 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-astra; date not supplied) |
| `system.ai.gpt-6-2-astra` | advanced | measured | Intelligence index 62 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6.2-astra; date not supplied) |
| `system.ai.gpt-6-2-sol` | frontier | measured | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; date not supplied) |
| `system.ai.gpt-6-2-sol` | advanced | measured | Intelligence index 57 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6.2-sol; date not supplied) |
| `system.ai.gemini-4-hydrogen` | advanced | measured | Intelligence index 54 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (google/gemini-4-hydrogen; date not supplied) |
| `system.ai.gemini-4-carbon` | frontier | measured | Intelligence index 60 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (google/gemini-4-carbon; date not supplied) |
| `system.ai.gemini-4-carbon` | advanced | measured | Intelligence index 60 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (google/gemini-4-carbon; date not supplied) |
| `system.ai.claude-fable-5-2` | frontier | measured | Intelligence index 65 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-fable-5.2; date not supplied) |
| `system.ai.claude-fable-5-2` | advanced | measured | Intelligence index 65 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (anthropic/claude-fable-5.2; date not supplied) |
| `system.ai.gpt-6-1-terra` | advanced | measured | Intelligence index 51 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6.1-terra; date not supplied) |
| `system.ai.databricks-gemini-4-argon` | advanced | measured | Intelligence index 51 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (google/gemini-4-argon; date not supplied) |
| `system.ai.gpt-6-1-sol` | frontier | measured | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6.1-sol; date not supplied) |
| `system.ai.gpt-6-1-sol` | advanced | measured | Intelligence index 55 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6.1-sol; date not supplied) |
| `system.ai.gpt-6-sol` | advanced | measured | Intelligence index 44 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6-sol; date not supplied) |
| `system.ai.gpt-6-luna` | economy | measured | Average standard reference request costs $0.0008, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-6-luna; date not supplied) |
| `system.ai.gpt-6-astra` | frontier | measured | Intelligence index 57 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (openai/gpt-6-astra; date not supplied) |
| `system.ai.gpt-6-astra` | advanced | measured | Intelligence index 57 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (openai/gpt-6-astra; date not supplied) |
| `system.ai.gpt-5-6-luna` | economy | measured | Average standard reference request costs $0.0018, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-5-6-luna; date not supplied) |
| `system.ai.gpt-5-4-mini` | fast | stale | latency response-512-tokens score 3840 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gpt-5-4-mini; date 2026-08-03) |
| `system.ai.gpt-5-4-nano` | fast | stale | latency response-512-tokens score 4100 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gpt-5-4-nano; date 2026-08-03) |
| `system.ai.gpt-5-4-nano` | economy | measured | Average standard reference request costs $0.00185, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-5-4-nano; date not supplied) |
| `system.ai.gemini-3-5-flash` | fast | stale | latency response-512-tokens score 3340 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gemini-3-5-flash; date 2026-08-03) |
| `system.ai.gemini-3-1-flash-lite` | fast | stale | latency response-512-tokens score 2551 meets the Databricks cohort cutoff 4100. | latency/response-512-tokens (system.ai.gemini-3-1-flash-lite; date 2026-08-03) |
| `system.ai.gemini-3-1-flash-lite` | economy | measured | Average standard reference request costs $0.00375, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gemini-3-1-flash-lite; date not supplied) |
| `system.ai.qwen35-122b-a10b` | economy | measured | Average standard reference request costs $0.00286, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.qwen35-122b-a10b; date not supplied) |
| `system.ai.qwen3-next-80b-a3b-instruct` | economy | measured | Average standard reference request costs $0.00165, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.qwen3-next-80b-a3b-instruct; date not supplied) |
| `system.ai.glm-5-3-flash` | economy | measured | Average standard reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.glm-5-3-flash; date not supplied) |
| `system.ai.kimi-k3-1-pro` | advanced | measured | Intelligence index 47 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (moonshotai/kimi-k3.1-pro; date not supplied) |
| `system.ai.deepseek-v4-1-flash-1017` | economy | measured | Average standard reference request costs $0.0021, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.deepseek-v4-1-flash-1017; date not supplied) |
| `system.ai.deepseek-v4-1-flash-1017-fast` | economy | measured | Average standard reference request costs $0.0042, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.deepseek-v4-1-flash-1017-fast; date not supplied) |
| `system.ai.gpt-oss-120b` | economy | measured | Average standard reference request costs $0.00105, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-oss-120b; date not supplied) |
| `system.ai.gpt-oss-20b` | economy | measured | Average standard reference request costs $0.00051, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gpt-oss-20b; date not supplied) |
| `system.ai.gemma-3-12b` | economy | measured | Average standard reference request costs $0.00095, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.gemma-3-12b; date not supplied) |
| `system.ai.llama-4-maverick` | economy | measured | Average standard reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.llama-4-maverick; date not supplied) |
| `system.ai.meta-llama-3-3-70b-instruct` | economy | measured | Average standard reference request costs $0.003, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.meta-llama-3-3-70b-instruct; date not supplied) |
| `system.ai.meta-llama-3-1-8b-instruct` | economy | measured | Average standard reference request costs $0.0009, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.meta-llama-3-1-8b-instruct; date not supplied) |
| `system.ai.claude-haiku-5-5` | economy | measured | Average standard reference request costs $0.000933333, within the least expensive quartile ($0.0042125). | databricks-standard-price/average_reference_cost (system.ai.claude-haiku-5-5; date not supplied) |
| `system.ai.claude-sonnet-5-5` | frontier | measured | Intelligence index 55 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-sonnet-5.5; date not supplied) |
| `system.ai.claude-sonnet-5-5` | advanced | measured | Intelligence index 55 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (anthropic/claude-sonnet-5.5; date not supplied) |
| `system.ai.claude-fable-5-1` | advanced | measured | Intelligence index 50 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (anthropic/claude-fable-5.1; date not supplied) |
| `system.ai.claude-opus-5-5` | frontier | measured | Intelligence index 59 meets the Databricks cohort cutoff 55. | artificial-analysis/intelligence_index (anthropic/claude-opus-5.5; date not supplied) |
| `system.ai.claude-opus-5-5` | advanced | measured | Intelligence index 59 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (anthropic/claude-opus-5.5; date not supplied) |
| `system.ai.claude-opus-5` | advanced | measured | Intelligence index 44 meets the Databricks cohort cutoff 44. | artificial-analysis/intelligence_index (anthropic/claude-opus-5; date not supplied) |
