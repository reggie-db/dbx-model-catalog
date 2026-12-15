# Evidence matrix

| ID | Material claim | Primary evidence | Limitations / opposing evidence | Independent groups | Status | Confidence |
|---|---|---|---|---:|---|---|
| C1 | Terminology varies by product layer | [Google](sources/google-model-choice.md), [OpenRouter](sources/openrouter-collections.md), [HF](sources/huggingface-tasks.md), [LiteLLM](sources/litellm-routing-groups.md), [AWS](sources/aws-service-tiers.md) | Bounded sample | 5 | verified in sample | high |
| C2 | Tier can describe ordered model tradeoffs | [Google choice](sources/google-model-choice.md), [index context](sources/google-model-index.md) | Also used for API access | 1 | single-source product fact | high |
| C3 | Collections describes curated model subsets | [OpenRouter](sources/openrouter-collections.md) | Usage ranking is not quality | 1 | single-source product fact | high |
| C4 | Tasks / pipeline types and tags are official catalog vocabulary | [HF](sources/huggingface-tasks.md) | API shape, not measured strength | 1 | single-source product fact | high |
| C5 | Groups/families have operational/lineage meanings | [LiteLLM deployments](sources/litellm-deployments.md), [groups](sources/litellm-routing-groups.md), [AWS routing](sources/aws-prompt-routing.md) | Product-specific, not universal restrictions on the word group | 2 | verified | high |
| C6 | Service tier can mean processing policy | [AWS](sources/aws-service-tiers.md), [OpenAI](sources/openai-service-priority.md) | Does not invalidate model-tier usage | 2 | verified | high |
| C7 | Coding can include agentic repository work | [LiveBench](sources/livebench.md), [SWE-bench](sources/swebench.md), [Anthropic context](sources/anthropic-models.md) | Suite/version/harness dependent | 3 | supported | high |
| R1 | Use Categories, simplify prominent choices, combine Coding for browsing | C1–C7 | Product judgment, not mandated standard | 5+ | recommendation | medium |

Multiple pages from one organization count as one independence group.
