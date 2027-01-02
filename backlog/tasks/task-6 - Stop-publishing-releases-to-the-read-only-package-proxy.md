---
id: TASK-6
title: Stop publishing releases to the read-only package proxy
status: Done
assignee:
  - '@claude'
created_date: '2027-01-02T20:55:53Z'
updated_date: '2027-01-02T20:56:37Z'
labels: []
dependencies: []
priority: high
type: bug
ordinal: 6000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
bun run release ends by running npm publish against a loopback registry. On this machine that registry is now a read-only package proxy that must not be published to, and it picks up new versions from GitHub release files by itself, so the step is obsolete and fails the release command after the tag is pushed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 bun run release publishes only through the tag workflow
- [x] #2 No script or document publishes to a loopback registry
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Remove scripts/local-publish.ts, its package.json script, its call in scripts/release.ts and its README paragraph.
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Removed the loopback publication step. The package proxy installs new versions from the GitHub release files.
<!-- SECTION:FINAL_SUMMARY:END -->
