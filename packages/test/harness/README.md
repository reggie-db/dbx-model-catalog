# @dbx-model-catalog/test-harness

Private workspace package that runs one test body against both the TypeScript
and the Python implementation of a catalog contract. It is ported from the
dbx-tools `polygotTest` helper and is never published. Packages take it only as
a `devDependency` (`workspace:*`).

```bash
bun run test:polyglot
```

## Writing a polyglot test

```ts
import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { Language, polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import { normalizeModelIdentity } from "../src/identity.js";

await polygotTest(
  async () => ({ identity: { normalizeModelIdentity } }),
  "identity",
  (implementation, language) => {
    const { normalizeModelIdentity } = implementation;
    describe(`model identity (${language})`, () => {
      it("strips system prefixes", () => {
        assert.equal(normalizeModelIdentity("system.ai.gpt-5-2"), "gpt-5-2");
      });
    });
  },
  { identifiers: { [Language.Python]: "dbx_model_catalog.identity" } },
);
```

The callback runs first with the TypeScript implementation, then with the
Python module named by `identifiers.python`: a dotted module name, or a `file:`
URL or absolute path to a `.py` file. The Python module's public names
(`__all__` when defined) are exposed in camelCase, so it implements the same
functions in snake_case. When the public names differ beyond that mapping, add a
thin namespace in each language instead of changing either public API; see
`packages/test/client/contracts.ts` and its `python/` modules.

Values cross the boundary as JSON. Plain objects and arrays become Python dicts
and lists, so snake_case wire payloads pass through unchanged. Python results,
including Pydantic models, dataclasses, and enums, come back as plain
JavaScript values with their keys unchanged. Plain-object arguments that match
keyword-only parameters, or a `**kwargs` parameter, are passed as keywords.

## Python environment

CPython is embedded in the Bun test process through
[`bun_python`](https://github.com/codehz/bun_python) (pinned to a commit) and is
loaded only when a Python implementation is first needed. `pyfig` locates uv and
runs a probe through `uv run` in `packages/py/core` (override with
`POLYGLOT_PYTHON_PROJECT`), which synchronizes that project's environment. The
probe reports the shared library from `sysconfig` (`LIBDIR` plus `LDLIBRARY`,
else `libpython` under `sys.base_prefix/lib`, which macOS framework builds
need) and the `purelib` directory, where the package's editable install lives.
Set `BUN_PYTHON_PATH` to the Python shared library when discovery fails.

This package is `private` and has no `version`, so it is never released or
published. The client's `test/package-surface.test.ts` fails if the client
manifest or its packed tarball ever mentions `bun_python`, `pyfig`, or this
package.
