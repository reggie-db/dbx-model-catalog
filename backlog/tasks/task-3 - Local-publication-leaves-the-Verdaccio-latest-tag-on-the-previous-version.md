---
id: TASK-3
title: Local publication leaves the Verdaccio latest tag on the previous version
status: Done
assignee: []
created_date: '2026-12-23T17:38:50Z'
updated_date: '2026-12-31T08:07:51Z'
labels: []
dependencies: []
references:
  - scripts/local-publish.ts
priority: medium
type: bug
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
`bun run release:local v0.6.0` made 0.6.0 installable from local Verdaccio, but `latest` still resolves to 0.5.2. An install without a version gets the old release. The corporate upstream holds new versions for seven days and still reports 0.5.2 as `latest`, which may be overriding the local tag; the cause has not been confirmed.

Until this is fixed, request the exact version when installing locally.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 After local publication, latest on the loopback registry is the newest stable release
- [x] #2 The tag stays correct after Verdaccio refreshes metadata from its upstream
- [x] #3 Publishing an older release again does not move latest backwards
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Checked 2026-12-31; no code change was needed. The original cause was not confirmed. Local Verdaccio reports latest 0.13.0, the newest stable release. Its stored metadata was last refreshed from the corporate upstream at 07:39 UTC, after 0.13.0 was published locally at 06:47 UTC, and the upstream still reports 0.6.0, so a refresh did not override the tag. For older releases, scripts/local-publish.ts skips versions the registry already has, and npm 11 refuses to apply latest implicitly to a version lower than the highest published one. An npm publish dry run of 0.5.9 against the local registry was rejected for that reason, and latest stayed at 0.13.0.
<!-- SECTION:NOTES:END -->
