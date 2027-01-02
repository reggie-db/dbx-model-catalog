import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expectedAssets, publishReleaseAssets, type Gh } from "./release-assets.js";

const ROOT = path.resolve(import.meta.dir, "..");
const TAG = "v1.2.3";
const FILES: Record<string, string> = { "a.tgz": "npm", "b.whl": "wheel", "b.tar.gz": "sdist" };
const EXPECTED = Object.keys(FILES);

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "catalog-release-assets-"));
  await mkdir(path.join(directory, "npm"));
  await mkdir(path.join(directory, "python"));
  for (const [name, contents] of Object.entries(FILES)) {
    await writeFile(path.join(directory, name.endsWith(".tgz") ? "npm" : "python", name), contents);
  }
});

afterEach(() => rm(directory, { force: true, recursive: true }));

/** In-memory `gh release`. `dropUploads` names files an upload silently loses. */
function fakeGh(isDraft?: boolean, assets: Record<string, string> = {}, dropUploads: string[] = []) {
  const state = { isDraft, assets: new Map(Object.entries(assets)), writes: [] as string[] };
  const gh: Gh = async ([, command, , ...rest]) => {
    const ok = { exitCode: 0, stdout: "", stderr: "" };
    if (command === "view") {
      if (state.isDraft === undefined) return { exitCode: 1, stdout: "", stderr: "release not found\n" };
      const listed = [...state.assets].map(([name, contents]) => ({
        name,
        digest: `sha256:${createHash("sha256").update(contents).digest("hex")}`,
        state: "uploaded",
      }));
      return { ...ok, stdout: JSON.stringify({ isDraft: state.isDraft, assets: listed }) };
    }
    state.writes.push(command!);
    if (command === "create") state.isDraft = true;
    if (command === "edit") state.isDraft = false;
    if (command === "upload") {
      for (const file of rest.filter(argument => argument !== "--clobber")) {
        const name = path.basename(file);
        if (!dropUploads.includes(name)) state.assets.set(name, await readFile(file, "utf8"));
      }
    }
    return ok;
  };
  return { gh, state };
}

describe("release assets", () => {
  test("expects the npm tarball and a wheel and sdist per Python project", async () => {
    expect(await expectedAssets(ROOT, "1.2.3")).toEqual([
      "dbx-tools-dbx-model-catalog-1.2.3.tgz",
      "dbx_model_catalog-1.2.3-py3-none-any.whl",
      "dbx_model_catalog-1.2.3.tar.gz",
      "dbx_model_catalog_server-1.2.3-py3-none-any.whl",
      "dbx_model_catalog_server-1.2.3.tar.gz",
      "dbx_model_catalog_sync-1.2.3-py3-none-any.whl",
      "dbx_model_catalog_sync-1.2.3.tar.gz",
    ]);
  });

  test("creates a draft, uploads every file, then publishes", async () => {
    const { gh, state } = fakeGh();
    await publishReleaseAssets(TAG, directory, EXPECTED, gh);
    expect(state.writes).toEqual(["create", "upload", "edit"]);
    expect(Object.fromEntries(state.assets)).toEqual(FILES);
    expect(state.isDraft).toBe(false);
  });

  test("repairs a partial draft before publishing it", async () => {
    const { gh, state } = fakeGh(true, { "a.tgz": "npm", "b.whl": "stale" });
    await publishReleaseAssets(TAG, directory, EXPECTED, gh);
    expect(state.writes).toEqual(["upload", "edit"]);
    expect(Object.fromEntries(state.assets)).toEqual(FILES);
  });

  test("leaves an incomplete draft unpublished", async () => {
    const { gh, state } = fakeGh(undefined, {}, ["b.tar.gz"]);
    await expect(publishReleaseAssets(TAG, directory, EXPECTED, gh)).rejects.toThrow("missing: b.tar.gz");
    expect(state.isDraft).toBe(true);
  });

  test("changes nothing when the published release matches", async () => {
    const { gh, state } = fakeGh(false, FILES);
    await publishReleaseAssets(TAG, directory, EXPECTED, gh);
    expect(state.writes).toEqual([]);
  });

  test.each<[string, Record<string, string>]>([
    ["missing: b.tar.gz", { "a.tgz": "npm", "b.whl": "wheel" }],
    ["different: b.whl", { ...FILES, "b.whl": "other" }],
    ["unexpected: extra.zip", { ...FILES, "extra.zip": "extra" }],
  ])("requires a new version for a published release with %s", async (problem, assets) => {
    const { gh, state } = fakeGh(false, assets);
    await expect(publishReleaseAssets(TAG, directory, EXPECTED, gh)).rejects.toThrow(
      new RegExp(`${problem}.*Publish a new version`, "u"),
    );
    expect(state.writes).toEqual([]);
  });

  test("rejects incomplete build artifacts before changing GitHub", async () => {
    const { gh, state } = fakeGh();
    await expect(publishReleaseAssets(TAG, directory, [...EXPECTED, "c.whl"], gh)).rejects.toThrow("expected");
    expect(state.writes).toEqual([]);
  });
});
