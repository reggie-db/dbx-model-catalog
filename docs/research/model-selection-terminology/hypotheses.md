# Hypotheses

## H1: Official products use one common umbrella term for performance, workloads, router pools and service priority

- Status: refuted within the reviewed sample.
- Supports if: independent products consistently use the same term for all four concepts.
- Refutes if: products use different terms or reuse a word for different concepts.
- Evidence needed: current primary pages from at least four organizations.
- Sources: [Google](sources/google-model-choice.md), [OpenRouter](sources/openrouter-collections.md), [HF](sources/huggingface-tasks.md), [LiteLLM](sources/litellm-routing-groups.md), [AWS](sources/aws-service-tiers.md).
- Resolution: the sources establish variation, not exhaustive proof that no standard exists elsewhere.

## H2: Coding and agentic coding measure identical work

- Status: mixed; source and version dependent.
- Supports if: compared suites have identical tasks, tools, turns and harness.
- Refutes if: any of those differ.
- Evidence needed: benchmark definitions rather than category names alone.
- Sources: [LiveBench](sources/livebench.md), [SWE-bench](sources/swebench.md), [Anthropic](sources/anthropic-models.md).
- Resolution: Coding already includes agentic work in current LiveBench. Names neither prove equivalence nor a timeless divide. One browsing label can preserve distinct evaluations.

## H3: Categories fits the overlapping catalog labels better than ordered tiers

- Status: mixed as an industry claim; supported as a design recommendation.
- Supports if: official catalogs use subsets/tasks for overlapping labels while providers use tiers for ordered tradeoffs.
- Refutes if: official examples consistently call overlapping workload strengths tiers.
- Evidence needed: catalog/provider examples, including counterexamples.
- Sources: [OpenRouter](sources/openrouter-collections.md), [HF](sources/huggingface-tasks.md).
- Counterexample: [Google](sources/google-model-choice.md) legitimately uses tier for model alternatives and also API access.
- Resolution: Categories is neutral for this product. Tier would fit an intentionally ordered ladder. No reviewed source mandates a universal label.
