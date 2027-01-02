---
id: TASK-5
title: Make the release workflow work with GitHub immutable releases
status: Done
assignee:
  - '@claude'
created_date: '2027-01-02T20:32:46Z'
updated_date: '2027-01-02T21:09:21Z'
labels: []
dependencies: []
references:
  - .github/workflows/release.yml
priority: high
type: enhancement
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Immutable releases are enabled for the repository, so the assets and tag of a published release are locked. The release-assets job uploads with --clobber even to a published release, publishes a draft without checking its file set, and attaches wheels but not the sdists that PyPI receives. A full rerun rebuilds packages, which can attach bytes that differ from the registry. The package proxy installs from these release files by exact name and rejects a changed hash.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A release draft is published only when it holds every npm tarball, wheel and sdist of the version with matching digests
- [x] #2 A rerun against a published release with matching files changes nothing
- [x] #3 A published release with missing or different files fails with an error that says a new version is needed
- [x] #4 A rerun cannot attach bytes that differ from what npm or PyPI holds, and no step waits or polls for a registry
- [x] #5 Tests cover the release asset rules and the release documentation describes them
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Move release asset handling into scripts/release-assets.ts: expected set from package manifests and the tag, draft verified by name and digest before publishing, published releases never changed.
2. Attach sdists with the wheels.
3. In publish-npm, replace the rebuilt tarball with the registry tarball whenever npm already holds the version; one registry read, no waiting.
4. Add tests for the asset rules and the npm step, and update the release docs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Asset rules are in scripts/release-assets.ts. Published releases are never changed, including older editable ones, so dispatching v0.13.0 or earlier fails at the last step because they have no sdists. A PyPI lookup that fails falls back to a build; uv publish then rejects a file that differs, so no differing bytes reach a release.

Confirmed by the v0.13.1 release on 2027-01-02: the draft published as an immutable release with all seven files, gh release verify passed, and the npm and PyPI digests match the release files. A Re-run all jobs about 2.5 minutes later failed in the npm job because npm did not serve 0.13.1 yet, as designed; the release stayed unchanged, and Re-run failed jobs then succeeded with the release left as is.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The release workflow now attaches sdists, publishes a draft only when every expected file has a matching digest, leaves published releases unchanged, and reuses npm and PyPI files on reruns instead of rebuilding them. bun run check passed and actionlint with shellcheck reported nothing. A read-only run against v0.13.0 failed as intended on its three missing sdists. Not yet confirmed by a real release: draft asset digests, publication under immutability, and artifact overwrite on Re-run all jobs.
<!-- SECTION:FINAL_SUMMARY:END -->
