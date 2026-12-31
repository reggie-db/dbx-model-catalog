---
id: TASK-1
title: >-
  Precompute real-world ranking buckets and selector tiers (`auto`, `prophet`,
  `elite`, `jackal`, `grunt`) during catalog database build
status: To Do
assignee: []
created_date: '2026-12-15T02:40:35Z'
updated_date: '2026-12-31T08:07:20Z'
labels: []
dependencies: []
references:
  - packages/py/core/src/dbx_model_catalog/database.py
  - packages/py/core/src/dbx_model_catalog/search.py
  - packages/py/core/src/dbx_model_catalog/models.py
  - packages/py/core/src/dbx_model_catalog/publishing.py
priority: high
type: feature
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Databricks workspace endpoint `profile` scores (the AI Playground quality/speed/cost bars) are updated infrequently and are often absent (`undefined`) on newer frontier models such as `databricks-gpt-5-5`, `databricks-gpt-5-6-*`, `databricks-gpt-6-*`, `databricks-gpt-6-1-*`, `databricks-claude-sonnet-5-5`, `databricks-claude-haiku-5-5`, and `databricks-gemini-4-argon`.

When downstream routers such as `@dbx-tools/model` and `@dbx-tools/opencode-ai-decide` rely on Databricks `profile.quality` to classify models into capability bands (`chat-thinking`, `chat-balanced`, `chat-fast`) and rank representatives for the five selector groups (`auto`, `prophet`, `elite`, `jackal`, `grunt`), unscored newer models collapse into a single `unclassified` bucket per family. In addition, ad-hoc pairwise rank comparisons across variant-mismatched leaderboard entries can cause fast/economy variants (such as `claude-haiku-5-5`) to tie or beat stronger models (`claude-sonnet-5-5`) on release-date tie-breakers, or push newer frontier models (`gpt-6-1-sol`, `gpt-6-1-terra`) past the 32 KiB AI Decide payload limit.

Because `dbx-model-catalog` ingests frequently updated real-world third-party evaluations (LMArena `rankings`, LiveBench `benchmarks`, public `latency` measurements, and `average_price` / cloud `price` rates) on every catalog build, it should precompute capability classes and ordered selector buckets (`auto`, `prophet`, `elite`, `jackal`, `grunt`) as part of building the catalog artifacts and SQLite database, prioritizing real-world leaderboard/benchmark/latency/price evidence over static Databricks AI Playground scores.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Catalog build precomputes deterministic model capability classes and ordered selector buckets for the five canonical selector names: `auto`, `prophet`, `elite`, `jackal`, and `grunt`.
- [ ] #2 Bucket and rank computation prioritizes third-party real-world `rankings` (LMArena), `benchmarks` (LiveBench), `latency` measurements, and `average_price`/`price` rates from the catalog over Databricks workspace `profile` scores, using workspace `profile` only as a fallback when real-world catalog evidence is absent.
- [ ] #3 Cross-model leaderboard and benchmark comparisons evaluate each model's best relevant score/rank per domain or suite without failing to compare models whose best results were recorded under different `variant` settings (for example `reasoning_effort` or `thinking`).
- [ ] #4 Selector bucket rankings reflect each selector's objective (`auto`: balanced quality/cost/speed/freshness; `prophet`: maximum quality and coding/agentic benchmarks; `elite`: advanced coding, architecture, and agentic benchmarks; `jackal`: measured low latency and high throughput among capable models; `grunt`: lowest token cost among capable models).
- [ ] #5 Precomputed bucket memberships and per-bucket ordering are persisted in the generated SQLite database (`catalog.sqlite`) and exposed through the published catalog/index schemas and Python/TypeScript client contracts.
- [ ] #6 Python, TypeScript, and polyglot contract tests verify deterministic bucket assignment and ordering across multi-family and unscored-workspace-profile fixtures.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-31T08:07:20Z

---

Reviewed 2026-12-31: superseded, archived without implementing the persona buckets. The catalog publishes Frontier, Advanced, Fast and Economy tiers built from third-party intelligence, latency and price evidence, stored in catalog.sqlite and exposed by the Python and TypeScript clients (TASK-2). dbx-tools TASK-112 moved its selectors to those tiers, and dbx-tools 0.11.80 removed the Prophet, Elite, Jackal and Grunt selectors. Per-selector ordering and LMArena/LiveBench-based ranking were not built; open a new task if a consumer needs them.

---
<!-- COMMENTS:END -->
