# Proposal

## Why

The published `@dbx-tools/dbx-model-catalog/browser` entry is not isolated from optional Node and WebSocket runtime dependencies. This blocks downstream browser applications from upgrading to dbx-tools releases that consume model catalog `0.3.x`, including a RaceTrac upgrade needed for Direct Genie result-placement fixes.

## What Changes

- Make the published `./browser` export consumable by browser bundlers whether optional WebSocket peers are absent or installed.
- Prevent browser consumers from resolving Node built-ins, native addons, filesystem caches, process helpers, or other server-only modules through the catalog package graph.
- Preserve browser-safe catalog loading and workspace enrichment while isolating optional WebSocket transport behind a browser-safe, lazy boundary.
- Build and validate Node and browser artifacts independently so one target cannot contribute or overwrite chunks used by the other target.
- Add a static dependency-boundary check or lint rule for the browser entry and every module reachable from it.
- Add release tests that pack the npm artifact and build representative Vite/Rolldown browser consumers with optional peers both absent and installed.
- Apply the open Dependabot GitHub Actions upgrades whose changes are isolated to CI and release automation, then validate them with the same repository checks.
- Keep the existing Node entry, browser entry, public catalog behavior, schema, and documented browser API source-compatible.

## Capabilities

### New Capabilities

- `browser-package-safety`: Defines browser-entry dependency isolation, optional transport behavior, packed-package consumer compatibility, and preventive release validation.

### Modified Capabilities

None.

## Impact

- Changes the JavaScript client build and packaging under `packages/js/client`.
- Adds package-graph or lint validation for browser-reachable imports and native modules.
- Adds packed-artifact integration fixtures that exercise the same Vite/Rolldown path used by downstream React applications.
- Updates pinned GitHub Actions for Node setup, uv setup, artifact download, and container registry login without changing the published package dependency graph.
- May reorganize optional WebSocket transport internals or expose a dedicated opt-in subpath, but does not change catalog records, workspace overlay semantics, public schema version, or Python behavior.
- Unblocks dbx-tools consumers from adopting model catalog `0.3.x` and the Direct Genie fixes released after dbx-tools `0.11.9`.
