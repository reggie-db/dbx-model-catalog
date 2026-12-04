import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateBrowserArtifact,
  validateBrowserSource,
} from "../scripts/browser-boundary.js";

const scratch = await mkdtemp(join(tmpdir(), "dbx-model-catalog-boundary-"));
afterAll(() => rm(scratch, { force: true, recursive: true }));

describe("browser dependency boundary", () => {
  test("reports the shortest source chain to a Node built-in", async () => {
    const entry = await fixture("builtins", {
      "browser.ts": 'import "./middle.js";\n',
      "middle.ts": 'import "node:fs";\n',
    });
    await expect(validateBrowserSource(entry)).rejects.toThrow(
      /browser\.ts -> .*middle\.ts -> node:fs/,
    );
  });

  test.each([
    ["native addon", 'import "./binding.node";\n', /native addon/],
    ["optional peer", 'import "pynect";\n', /server-only package pynect/],
    ["process runtime", "console.log(process.env.HOME);\n", /process runtime/],
  ])("rejects %s", async (_name, source, message) => {
    const entry = await fixture(`case-${_name}`, { "browser.ts": source });
    await expect(validateBrowserSource(entry)).rejects.toThrow(message);
  });

  test("rejects a browser artifact that reaches a Node chunk", async () => {
    const entry = await fixture("artifact", {
      "browser.js": 'import "./node-runtime.js";\n',
      "node-runtime.js": 'import "node:path";\n',
    });
    await expect(validateBrowserArtifact(entry)).rejects.toThrow(/Node target chunk/);
  });

  test("accepts browser-safe local modules and type-only imports", async () => {
    const entry = await fixture("safe", {
      "browser.ts": 'import type { Stats } from "node:fs";\nimport { value } from "./safe.js";\nvoid value;\n',
      "safe.ts": "export const value = 1;\n",
    });
    await expect(validateBrowserSource(entry)).resolves.toBeUndefined();
  });
});

async function fixture(name: string, files: Record<string, string>): Promise<string> {
  const directory = join(scratch, name.replaceAll(" ", "-"));
  await mkdir(directory, { recursive: true });
  await Promise.all(Object.entries(files).map(([file, source]) => Bun.write(join(directory, file), source)));
  return join(directory, "browser.ts" in files ? "browser.ts" : "browser.js");
}
