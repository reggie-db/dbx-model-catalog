---
id: TASK-2
title: Publish ordered capability tiers separately from speed and cost objectives
status: Done
assignee:
  - '@codex'
created_date: '2026-12-17T18:45:19Z'
updated_date: '2026-12-22T03:47:10Z'
labels: []
dependencies: []
references:
  - packages/py/core/src/dbx_model_catalog/models.py
  - packages/py/core/src/dbx_model_catalog/schema/selection-rules.json
  - packages/py/core/src/dbx_model_catalog/tiers.py
  - packages/js/client/src/tiers.ts
  - packages/js/client/src/catalog-index.ts
  - docs/research/model-selection-terminology/synthesis.md
  - >-
    https://github.com/reggie-db/dbx-tools/blob/main/backlog/tasks/task-122%20-%20Bound-OpenCode-retries-and-use-catalog-capability-tiers-consistently.md
priority: high
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
OpenCode needs a reliable answer to “is this model stronger?” for escalation, minimum capability and close decisions. In schema 19 all four definitions are objectives. Frontier is nested in Advanced, but Fast measures latency and Economy measures cost. In the Dec 16 feed all four Fast memberships are stale. With only GPT-5.4 Nano in scope, selection gives it fallback Frontier and Advanced, measured Economy and stale Fast. Inferring rank from set inclusion then turns all four into capability levels. This is distinct from the older TASK-1 bucket proposal: retain stable selector IDs, do not restore personas or own runtime routing here. Consumer: reggie-db/dbx-tools TASK-122 and its linked review doc-399.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Published selection metadata distinguishes ordered capability floors from independent latency and cost objectives. A consumer can determine the strongest supported level, strict improvements and minimum eligibility without names, array order, inferred set inclusion or interpreting prose.
- [x] #2 Measured, stale, fallback, tied and unknown evidence have explicit semantics. Missing evidence is not the lowest tier; fallback-only memberships never prove a promotion. A singleton or sparse cohort cannot manufacture a stronger model. Display and reasoning effort remain independent.
- [x] #3 Scoped results identify the comparison cohort and policy revision, distinguish relative availability from comparable capability, and support one deduplicated canonical pool across allowed profile inventories. Aliases or profile order never change rank; no workspace access is inferred from public membership.
- [x] #4 Python and TypeScript agree on exact results for public, restricted, duplicate, empty, singleton, tied, no-score, stale-only and reordered or extended definition fixtures, including GPT-5.4 Nano alone and with GPT-6.3 Astra. Thresholds, reasons, sources and freshness remain reproducible.
- [x] #5 Versioned schemas, generated SDKs, published feed and documented examples agree; compatibility tests cover prior feeds and consumers. Existing group filters and stable IDs retain their documented semantics or have an explicit migration. Include an example for dbx-tools TASK-122.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Publish machine-readable capability ordering distinct from latency and price, retaining stable group filters. 2. Separate comparable evidence from scoped fallbacks and preserve policy/cohort provenance across deduplicated inventories. 3. Regenerate schemas and feed from the current snapshot. Test Python/TypeScript parity, prior feeds and the OpenCode consumer.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Schema 19 / policy 2 now carries capability revision 1 through existing numeric extension maps. The public scorer assigns a level to usable intelligence measurements, including a measured zero. Available cohorts retain that public level. Latency, price and fallback filters never create one. Rebuilt the v19 artifacts from the checked-in snapshot; v15–18 untouched. The locked generator also omits two unused transport error definitions in its generated output.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Full bun run check passed: 67 core and 84 sync Python tests, 10 skipped, 208 Bun tests including cross-language parity and packed consumers, browser boundary, typechecks, web and Python builds. The dbx-tools 0.5.1 client parsed the generated catalog, search index and selection feed unchanged. Its empty inventory stayed empty, Nano alone and paired remained unknown, and Astra retained level 2 regardless of ordering. This is a source/artifact change; no release or deployment performed.
<!-- SECTION:FINAL_SUMMARY:END -->
