# Tasks

## 1. Reproduce and Guard the Browser Boundary

- [x] 1.1 Add a packed-package Vite/Rolldown consumer fixture that reproduces the current `0.3.1` failure with optional peers absent, and verify the test fails on the existing package for the expected missing peer exports
- [x] 1.2 Extend the packed consumer fixture with optional `pynect` and `@chanx-js/client` peers installed, and verify the current package fails through the Node/native dependency path rather than silently tree-shaking it
- [x] 1.3 Add a browser dependency-boundary lint or static graph command that reports the shortest forbidden import chain from `src/browser.ts`, covering Node built-ins, `.node` addons, filesystem/process helpers, and non-browser optional peer paths, and verify focused violation fixtures fail with actionable diagnostics
- [x] 1.4 Add the boundary command to routine `bun run check` and release validation, and verify a clean current branch reaches the new check without requiring a published package

## 2. Separate Node and Browser Build Artifacts

- [x] 2.1 Build Node and browser targets into separate staging directories with target-specific chunk manifests, and verify no output filename is shared across target manifests
- [x] 2.2 Assemble `dist` only from each entry's reachable target-local files, rejecting collisions and cross-target references, and verify package build tests cover split and single-file browser output as applicable
- [x] 2.3 Recursively validate the emitted `dist/browser.js` graph with the boundary checker, and verify a synthetic browser chunk that imports a Node target chunk fails before packing

## 3. Isolate Optional WebSocket Transport

- [x] 3.1 Remove optional WebSocket peer roots from the default `./browser` dependency graph while preserving HTTP, in-memory, parser, query, and workspace-connection behavior, and verify existing browser client tests pass with peers both absent and installed
- [x] 3.2 Implement an explicit browser-safe WebSocket transport adapter or opt-in subpath, and verify supported WebSocket use loads it lazily while missing setup returns the stable transport-specific error from the spec
- [x] 3.3 Preserve Node WebSocket source behavior and optional-peer errors independently, and verify Node transport tests pass without introducing browser-only code into the Node entry
- [x] 3.4 Update package exports, surface tests, README examples, and migration guidance for any explicit browser transport setup, and verify every documented TypeScript example typechecks against the published API

## 4. Consumer and Release Readiness

- [x] 4.1 Pack the corrected npm artifact once and verify the Vite/Rolldown consumer matrix builds successfully with optional peers absent and installed, with emitted-asset scans finding no Node built-ins, native addon references, `fs-ext`, or server-only cache/process modules
- [x] 4.2 Install the local packed artifact into representative dbx-tools and RaceTrac dependency graphs without consumer-specific bundler aliases, and verify their typecheck and browser production builds complete
- [x] 4.3 Run targeted JavaScript client tests and the full repository `bun run check`, resolving only failures introduced by this change
- [x] 4.4 Run `openspec validate isolate-browser-package-runtime --strict` and verify proposal, capability spec, design, tasks, package docs, and validation commands remain consistent

## 5. Compatible Dependency Maintenance

- [x] 5.1 Apply the open Dependabot upgrades for `actions/setup-node` 7.1.0, `astral-sh/setup-uv` 10.4.0, `actions/download-artifact` 8.0.2, and `docker/login-action` 4.8.0 using their immutable pins, and verify the workflow-only diffs do not change the published package graph or consumer runtime behavior
- [x] 5.2 Validate the upgraded check and release workflow paths through the full repository checks and package-consumer validation in section 4, documenting that the historical failures on two Dependabot branches were caused by the since-fixed catalog search assertion rather than the action upgrades

## Workflow follow-up

- Publish a patch release after repository review and release authorization.
- Upgrade dbx-tools to the corrected catalog release, publish the corresponding dbx-tools patch if needed, then retry the RaceTrac Direct Genie upgrade and its full validation suite.
- Archive this OpenSpec change after implementation and release evidence are complete.
