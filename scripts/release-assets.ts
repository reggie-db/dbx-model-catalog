/**
 * Attach the published package files to the GitHub release of one tag.
 *
 * A published immutable release cannot take or replace files. A draft is therefore
 * published only after GitHub reports every expected file with the local digest,
 * and a published release is never changed.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export type Gh = (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

interface Release {
  isDraft: boolean;
  assets: Array<{ name: string; digest?: string | null; state: string }>;
}

/** File names `bun pm pack` and `uv build` give every published package of `version`. */
export async function expectedAssets(root: string, version: string): Promise<string[]> {
  const names: string[] = [];
  for (const filename of new Bun.Glob("packages/js/*/package.json").scanSync({ cwd: root })) {
    const manifest = await Bun.file(path.join(root, filename)).json() as {
      name: string;
      private?: boolean;
      version?: string;
    };
    if (manifest.private !== true && manifest.version) {
      names.push(`${manifest.name.replace("@", "").replace("/", "-")}-${version}.tgz`);
    }
  }
  for (const filename of new Bun.Glob("packages/py/*/pyproject.toml").scanSync({ cwd: root })) {
    const { project } = Bun.TOML.parse(await Bun.file(path.join(root, filename)).text()) as {
      project: { name: string };
    };
    const distribution = `${project.name.replace(/[-_.]+/gu, "_")}-${version}`;
    names.push(`${distribution}-py3-none-any.whl`, `${distribution}.tar.gz`);
  }
  return names.sort();
}

/** Bring the release of `tag` to exactly the `expected` files found under `directory`. */
export async function publishReleaseAssets(
  tag: string,
  directory: string,
  expected: readonly string[],
  gh: Gh = runGh,
): Promise<void> {
  const files = new Map<string, { path: string; digest: string }>();
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const digest = `sha256:${createHash("sha256").update(await readFile(file)).digest("hex")}`;
    files.set(entry.name, { path: file, digest });
  }
  const built = [...files.keys()].sort();
  if (built.join() !== [...expected].sort().join()) {
    throw new Error(
      `Build artifacts for ${tag} are ${built.join(", ") || "empty"}; expected ${expected.join(", ")}.`,
    );
  }

  const run = async (...args: string[]): Promise<void> => {
    const result = await gh(args);
    if (result.exitCode !== 0) {
      throw new Error(`gh ${args.slice(0, 3).join(" ")} failed: ${result.stderr.trim()}`);
    }
  };
  const view = async (): Promise<Release | undefined> => {
    const result = await gh(["release", "view", tag, "--json", "isDraft,assets"]);
    if (result.exitCode === 0) return JSON.parse(result.stdout) as Release;
    if (result.stderr.includes("release not found")) return undefined;
    throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
  };
  const compare = (release: Release | undefined) => {
    const remote = new Map(release?.assets.map(asset => [asset.name, asset]));
    return {
      missing: [...files.keys()].filter(name => !remote.has(name)),
      different: [...files]
        .filter(([name, { digest }]) => {
          const asset = remote.get(name);
          return asset && (asset.state !== "uploaded" || asset.digest !== digest);
        })
        .map(([name]) => name),
      unexpected: [...remote.keys()].filter(name => !files.has(name)),
    };
  };
  const summarize = (difference: ReturnType<typeof compare>): string =>
    Object.entries(difference)
      .filter(([, names]) => names.length > 0)
      .map(([kind, names]) => `${kind}: ${names.join(", ")}`)
      .join("; ");

  let release = await view();
  if (release && !release.isDraft) {
    const problem = summarize(compare(release));
    if (problem) {
      throw new Error(
        `Release ${tag} is already published and this workflow does not change it (${problem}). Publish a new version.`,
      );
    }
    console.log(`Release ${tag} already holds the expected files.`);
    return;
  }
  if (!release) {
    await run("release", "create", tag, "--draft", "--verify-tag", "--generate-notes", "--title", tag);
  }
  const { missing, different, unexpected } = compare(release);
  if (unexpected.length > 0) {
    throw new Error(`Draft release ${tag} has unexpected files: ${unexpected.join(", ")}.`);
  }
  const uploads = [...missing, ...different].map(name => files.get(name)!.path);
  // `--clobber` only replaces files of a draft: published releases returned above.
  if (uploads.length > 0) await run("release", "upload", tag, ...uploads, "--clobber");

  release = await view();
  const problem = summarize(compare(release));
  if (problem) throw new Error(`Draft release ${tag} was not published (${problem}).`);
  await run("release", "edit", tag, "--draft=false", "--verify-tag");
}

async function runGh(args: string[]): ReturnType<Gh> {
  const child = Bun.spawn(["gh", ...args], { stderr: "pipe", stdout: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

if (import.meta.main) {
  const [tag, directory, source = path.resolve(import.meta.dir, "..")] = process.argv.slice(2);
  try {
    if (!tag || !/^v\d+\.\d+\.\d+$/u.test(tag) || !directory) {
      throw new Error("Usage: bun scripts/release-assets.ts vX.Y.Z <artifact-directory> [release-source]");
    }
    await publishReleaseAssets(tag, directory, await expectedAssets(source, tag.slice(1)));
  } catch (error) {
    console.log(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
