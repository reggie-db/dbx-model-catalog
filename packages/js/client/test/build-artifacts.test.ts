import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { buildJavaScriptArtifacts } from "../scripts/build-artifacts.js";

const scratch = await mkdtemp(join(tmpdir(), "dbx-model-catalog-build-"));
afterAll(() => rm(scratch, { force: true, recursive: true }));

test("Node and browser outputs have separate manifests and assemble without cross-target files", async () => {
  const distDirectory = join(scratch, "dist");
  const manifests = await buildJavaScriptArtifacts({
    distDirectory,
    stagingDirectory: join(scratch, "staging"),
  });
  const nodeNames = new Set(manifests.node.files.map(file => basename(file)));
  expect(manifests.browser.files.map(file => basename(file)).filter(file => nodeNames.has(file))).toEqual([]);
  expect(JSON.parse(await readFile(manifests.node.manifestPath, "utf8"))).toEqual({
    target: "node",
    files: manifests.node.files,
  });
  expect(JSON.parse(await readFile(manifests.browser.manifestPath, "utf8"))).toEqual({
    target: "browser",
    files: manifests.browser.files,
  });
  expect((await readdir(distDirectory)).sort()).toEqual(
    [...manifests.node.files, ...manifests.browser.files].map(file => basename(file)).sort(),
  );
  expect(manifests.node.files.some(file => basename(file).startsWith("node-"))).toBe(true);
  expect(manifests.browser.files).toEqual(["browser.js"]);
}, 30_000);
