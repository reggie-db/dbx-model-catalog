# Synthesis: model selection terminology

## Answer

The reviewed official products do not share one taxonomy or enum. Recommend **Categories** for this catalog's overlapping labels; **Collections** is the closest verified product precedent. Confidence is high about observed terminology and medium about the preferred product wording.

## Official terminology

| Product | Term | Meaning / evidence |
|---|---|---|
| Google Gemini | Tier | Ordered model alternatives with different thinking, speed and price: [choice](sources/google-model-choice.md), [index context](sources/google-model-index.md). |
| Anthropic Claude | Models and tradeoff descriptions | Selection guidance differentiates latency, intelligence and work: [overview](sources/anthropic-models.md). |
| OpenRouter | Collections | Curated subsets such as Coding, Free and Vision, often ranked by usage: [source](sources/openrouter-collections.md). |
| Hugging Face | Tasks / pipeline types; model tags | API input/output shape plus finer labels: [source](sources/huggingface-tasks.md). |
| LiteLLM | Model names / routing groups | Deployment routing and callable virtual models: [deployments](sources/litellm-deployments.md), [groups](sources/litellm-routing-groups.md). |
| Amazon Bedrock | Model family; prompt router | Related provider models; selection using predicted quality and cost: [source](sources/aws-prompt-routing.md). |
| AWS and OpenAI | Service tier | Request processing/capacity/priority policy: [AWS](sources/aws-service-tiers.md), [OpenAI](sources/openai-service-priority.md). |

These facts establish each product's wording, not an industry-wide naming mandate.

## Coding

**Fact:** current [LiveBench](sources/livebench.md) Coding uses an agent harness, tools and a Linux sandbox; its earlier one-shot suite is frozen separately. [SWE-bench](sources/swebench.md) evaluates repository issue patches. [Anthropic](sources/anthropic-models.md) describes agentic coding as a model use case.

**Inference:** category names alone cannot establish whether a task is one-shot, tool-assisted, repository-wide or long-horizon. No stable universal Coding versus Agentic Coding boundary is supported.

**Recommendation:** one Coding browsing label, preserving original benchmark name/version, date, evaluated variant, task and harness in evidence. Do not average unrelated scores to combine a label.

## Smaller public set

Keep Frontier, Value and Budget prominent. Show Fast when evidence supports membership. Put workload strengths in details and optional filtering, with one Coding label rather than turning each benchmark heading into a permanent top-level choice.

The categories still overlap. Tier remains reasonable for a future intentionally ordered ladder; [Google](sources/google-model-choice.md) disproves a blanket claim that it is incorrect.

## Document creation and design

Document analysis measures reading/understanding; it does not establish document creation quality. Creation needs evaluations of correctness, structure, writing, formatting and the resulting artifact. Current LiveBench includes a Design category whose example produces a PDF menu; this is relevant to investigate, not evidence that the catalog already has comparable design scores for eligible models.

Human-friendly proposed labels are Most capable, Best value, Lowest cost, Coding, Writing & documents, and Design. Fastest should appear when measured evidence supports it. These are recommendations, not new computed memberships. Writing/design need suitable evidence before publication; a preference for Claude's design output alone does not establish a cross-model benchmark ranking.

## Confidence and gaps

- High: terminology differs across layers; primary evidence spans eight organizations.
- High: coding comparison requires task/harness context.
- Medium: Categories is clearer for this product; Collections is also defensible.
- Unknown: user preference between Categories and Collections without usability feedback.
- These conclusions need review if a common vendor standard emerges or the catalog adopts exclusive ordered levels.

## Hypothesis results

| Hypothesis | Result |
|---|---|
| H1: common umbrella term | Refuted within sample |
| H2: identical coding work | Mixed; source/version dependent |
| H3: Categories fits better | Supported design recommendation, not universal standard |

## Promotion

Decided on 2026-12-23: the user chose **Tier** for the product, SDK and documentation. This overrides the Categories recommendation above. Frontier and Advanced are ordered by capability; Fast and Economy measure latency and cost, and memberships still overlap. The decision changed names only, not membership rules.
