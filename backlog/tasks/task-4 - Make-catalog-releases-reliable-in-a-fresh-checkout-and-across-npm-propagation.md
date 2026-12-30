---
id: TASK-4
title: Make catalog releases reliable in a fresh checkout and across npm propagation
status: Done
assignee: []
created_date: '2026-12-23T17:38:51Z'
updated_date: '2026-12-29T20:20:00Z'
labels: []
dependencies: []
references:
  - scripts/local-publish.ts
  - scripts/release.ts
  - .github/workflows/release.yml
priority: high
type: enhancement
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The first v0.6.0 release attempt failed in a fresh clone, because a test gave the Python server 5 seconds to start while `uv` was still building its environment. After publication, npm returned 404 for the new version for several minutes, which looked like a failed release and blocked dependents.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The release check passes when the Python environment has not been built
- [ ] #2 ~~The release workflow finishes only after npm serves the version~~ (dropped 2026-12-30: GitHub Actions no longer waits for npm)
- [x] #3 The released tarballs are published to a configured loopback registry
- [x] #4 The behavior is documented
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented in f675455 after v0.6.0 was released. The server test allows 2 minutes. `release.yml` polls `npm view` before finishing. `bun run release` then publishes the GitHub release tarballs to a loopback registry and checks their integrity; `bun run release:local vX.Y.Z` repeats that step.

`release:local` was run twice against v0.6.0. In the v0.7.0 release, the workflow waited 2m44s after npm accepted the package, until npm served it. The release command then published the same tarball to the loopback registry.

On 2026-12-30 the `Wait for npm availability` step was removed from `release.yml`. The workflow no longer waits for npm to serve a version; the loopback publication from `bun run release` is unchanged.
<!-- SECTION:NOTES:END -->
