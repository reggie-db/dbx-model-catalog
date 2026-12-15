---
topic: model-selection-terminology
created: 2026-12-14
status: settled
freshness_window: current official documentation, verified 2026-12-14
---

# Research Plan: model-selection-terminology

## Question
Which terms do official model providers, catalogs and routers use for performance levels, overlapping use cases and pools of interchangeable models, and which fits this Databricks catalog?

## Decision or Deliverable
Recommend a smaller public taxonomy and whether coding and agentic coding belong together. Research only; the currently published UI and machine contract are not changed by this recommendation.

## Scope
- Included: current primary documentation from model providers, benchmark publishers, catalogs and gateways; counterexamples to the word tiers; exact meaning of coding evaluations.
- Excluded: a new classification algorithm, model recategorization, inference benchmarking, or UI implementation.
- Definitions: ordered performance/cost level; overlapping workload/strength label; router deployment pool; request service priority.
- Time horizon: terminology in current documentation. Live pages can change independently of package releases.

## Prior Knowledge
- Existing artifacts: `../../tier-membership-review.md`; Python tier definitions and generated contracts. Existing sources already inspected: Claude model overview and LiveBench README.
- Assumptions to verify: tiers implies an ordering; groups may refer to router deployment pools; agentic coding is an evaluation distinction rather than a necessary top-level UI category.

## Source Strategy
| Need | Preferred primary source | Independent secondary source | Fallback |
|---|---|---|---|
| Performance labels | Official provider model comparisons | Another provider | Provider product page |
| Catalog labels | OpenRouter model/category documentation | Hugging Face task documentation | Official API schema |
| Routing pools | LiteLLM and cloud router documentation | Independent gateway | Official source repository |
| Coding distinction | Benchmark definitions and model coding guides | Another evaluation publisher | Official benchmark repository |

## Freshness Model
- Expected change rate: medium for terminology; high for model names and evaluation suites.
- Freshness window: current official pages, recheck before changing the public contract.
- Reason: terms are reused for different product layers; current usage matters more than model release dates.

## Budget and Stopping Conditions
- Time or source budget: about 15 minutes, initially 6-9 primary pages; extended to 12 for counterexamples and four product layers from at least four independent organizations, plus focused search-engine discovery.
- Stop when: each of the four concepts has a sourced example and the leading naming recommendation has been challenged with counterexamples.
- Completion criteria: source notes, evidence matrix, counter-evidence, synthesis, explicit uncertainty, and concise user-facing recommendation.

## Promotion Targets
- Specifications: intentionally unpromoted pending the user's naming decision.
- ADRs: none; this task recommends rather than approves a contract change.
- Documentation: this research bundle and catalog index.
- Skills: none.
