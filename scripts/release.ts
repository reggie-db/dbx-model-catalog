import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createOptionKit } from "optionkit";
import { publishReleaseLocally } from "./local-publish.js";

type Increment = "major" | "minor" | "patch";

const ROOT = path.resolve(import.meta.dir, "..");
const REMOTE = "origin";
const RELEASE_BRANCH = "main";
// Rewritten by `bun run probe:tool-choice`, which skips when the file is younger than 7 days.
const FORCED_TOOL_CHOICE_PROBES = "packages/py/sync/src/dbx_model_catalog_sync/data/forced-tool-choice-probes.json";

const { f, z } = await createOptionKit({
  environmentPrefix: "DBX_MODEL_CATALOG",
  errorFormatter: false,
  fields: { dryRun: { env: false } },
  moduleUrl: import.meta.url,
});
let options: { increment: Increment; dryRun: boolean; liveTests: boolean } | undefined;
await f
  .command({ name: "release", description: "Version, check, tag, and push the next release." })
  .input(z.object({
    increment: f.argument().schema(
      z.enum(["patch", "minor", "major"]).default("patch").describe("Version increment."),
    ),
    dryRun: z.boolean().default(false).describe("Run every check without committing, tagging, or pushing."),
    liveTests: z.boolean().default(true).describe(
      "Require the live workspace tests and refresh tool-choice probes older than 7 days; --no-live-tests skips both.",
    ),
  }).readonly())
  .output(z.void())
  .handler(input => {
    options = input;
  })
  .parseAsync(process.argv);
if (!options) process.exit(process.exitCode ?? 0);

const { increment, dryRun, liveTests } = options;
// `bun run check` inherits this: true requires the live workspace tests, false skips them.
process.env.DBX_MODEL_CATALOG_LIVE_TESTS = String(liveTests);
const versionFiles = await discoverVersionFiles();
const generatedFiles = (await git(["ls-files", "packages/js/client/src/_generated"]))
  .split(/\r?\n/u)
  .filter(Boolean);
const releaseFiles = [...new Set([...versionFiles, ...generatedFiles, FORCED_TOOL_CHOICE_PROBES])].sort();
const snapshots = new Map<string, string>();
for (const filename of releaseFiles) {
  snapshots.set(filename, await readFile(path.join(ROOT, filename), "utf8"));
}

let releaseHistoryCreated = false;

try {
  await assertReleaseState();

  const currentVersions = await readVersions(versionFiles);
  const latestTag = await latestRemoteTag();
  if (!latestTag) throw new Error("The remote has no stable release tag.");
  const currentVersion = latestTag.slice(1);
  const npmVersions = [...currentVersions]
    .filter(([filename]) => filename.endsWith("package.json"));
  const mismatchedNpmVersions = npmVersions
    .filter(([, version]) => version !== currentVersion);
  if (mismatchedNpmVersions.length > 0) {
    throw new Error(
      `npm package versions must match ${latestTag}: ${mismatchedNpmVersions.map(([file, version]) => `${file}=${version}`).join(", ")}.`,
    );
  }

  const nextVersion = incrementVersion(currentVersion, increment);
  const tag = `v${nextVersion}`;
  if (await git(["tag", "--list", tag])) throw new Error(`Local tag ${tag} already exists.`);
  if (await remoteTagExists(tag)) throw new Error(`Remote tag ${tag} already exists.`);

  console.log(`${dryRun ? "Dry run" : "Release"}: ${currentVersion} -> ${nextVersion} (${tag}).`);
  await updateVersions(versionFiles, nextVersion);
  await run(["bun", "install"]);
  // Live probes need the same workspace authentication as the live tests.
  if (liveTests) await run(["bun", "run", "probe:tool-choice"]);
  await run(["bun", "run", "check"]);

  const changed = await changedPaths();
  const unexpected = changed.filter((filename) => !releaseFiles.includes(filename));
  if (unexpected.length > 0) {
    throw new Error(`Release changed unexpected files: ${unexpected.join(", ")}.`);
  }

  if (dryRun) {
    console.log(`Dry run passed for ${tag}.`);
  } else {
    await run(["git", "add", "--", ...releaseFiles]);
    await run(["git", "commit", "-m", `release: ${tag}`]);
    await run(["git", "tag", tag]);
    releaseHistoryCreated = true;
    await run([
      "git",
      "push",
      "--atomic",
      REMOTE,
      `HEAD:refs/heads/${RELEASE_BRANCH}`,
      `refs/tags/${tag}`,
    ]);
    console.log(`Pushed ${tag}; GitHub Actions will publish the packages and release assets.`);
    try {
      await publishReleaseLocally(tag);
    } catch (error) {
      throw new Error(`${tag} was pushed, but local publication failed. Retry with: bun run release:local ${tag}`, { cause: error });
    }
  }
} finally {
  if (dryRun || !releaseHistoryCreated) {
    await restoreVersions();
  }
}

async function assertReleaseState(): Promise<void> {
  if (await git(["status", "--porcelain=v1", "--untracked-files=all"])) {
    throw new Error("Release requires a clean worktree.");
  }
  const branch = await git(["branch", "--show-current"]);
  if (branch !== RELEASE_BRANCH) {
    throw new Error(`Release must run from ${RELEASE_BRANCH}, not ${branch || "<detached>"}.`);
  }

  await run(["git", "fetch", "--prune", REMOTE, RELEASE_BRANCH]);
  const localHead = await git(["rev-parse", "HEAD"]);
  const remoteHead = await git(["rev-parse", `${REMOTE}/${RELEASE_BRANCH}`]);
  if (localHead !== remoteHead) {
    throw new Error(`${RELEASE_BRANCH} must exactly match ${REMOTE}/${RELEASE_BRANCH}.`);
  }
}

async function discoverVersionFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(path.join(ROOT, "packages/js"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const filename = `packages/js/${entry.name}/package.json`;
    const manifest = JSON.parse(await readFile(path.join(ROOT, filename), "utf8")) as {
      private?: boolean;
      version?: string;
    };
    if (manifest.private !== true && manifest.version) files.push(filename);
  }
  for (const entry of await readdir(path.join(ROOT, "packages/py"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    files.push(`packages/py/${entry.name}/pyproject.toml`);
  }
  return files.sort();
}

async function readVersions(files: readonly string[]): Promise<Map<string, string>> {
  const versions = new Map<string, string>();
  for (const filename of files) {
    const source = await readFile(path.join(ROOT, filename), "utf8");
    const version = filename.endsWith("package.json")
      ? (JSON.parse(source) as { version?: string }).version
      : projectVersion(source, filename);
    if (!version || !parseVersion(version)) throw new Error(`${filename} has an invalid release version.`);
    versions.set(filename, version);
  }
  return versions;
}

async function updateVersions(files: readonly string[], version: string): Promise<void> {
  const pythonNames = new Set<string>();
  for (const filename of files.filter(file => file.endsWith("pyproject.toml"))) {
    const source = await readFile(path.join(ROOT, filename), "utf8");
    const bounds = projectSectionBounds(source, filename);
    const name = /^name\s*=\s*"([^"]+)"\s*$/mu.exec(source.slice(bounds.start, bounds.end))?.[1];
    if (!name) throw new Error(`${filename} does not declare project.name.`);
    pythonNames.add(name);
  }
  for (const filename of files) {
    const absolutePath = path.join(ROOT, filename);
    const source = await readFile(absolutePath, "utf8");
    if (filename.endsWith("package.json")) {
      const manifest = JSON.parse(source) as Record<string, unknown>;
      manifest.version = version;
      await writeFile(absolutePath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
      continue;
    }

    const bounds = projectSectionBounds(source, filename);
    const section = source.slice(bounds.start, bounds.end);
    const versioned = section.replace(/^version\s*=\s*"[^"]+"\s*$/mu, `version = "${version}"`);
    const updated = versioned.replace(/(^dependencies\s*=\s*\[)([\s\S]*?)(^\])/gmu,
      (_match, opening: string, dependencies: string, closing: string) => opening
        + dependencies.replace(/"([^"\n]+)"/gu, (quoted, requirement: string) => {
          const name = /^([a-zA-Z0-9_.-]+)(?:[<>=!~].*)?$/u.exec(requirement)?.[1];
          return name && pythonNames.has(name) ? `"${name}==${version}"` : quoted;
        }) + closing);
    if (updated === section) throw new Error(`${filename} does not declare project.version.`);
    await writeFile(absolutePath, `${source.slice(0, bounds.start)}${updated}${source.slice(bounds.end)}`, "utf8");
  }
}

function projectVersion(source: string, filename: string): string {
  const bounds = projectSectionBounds(source, filename);
  const match = /^version\s*=\s*"([^"]+)"\s*$/mu.exec(source.slice(bounds.start, bounds.end));
  if (!match?.[1]) throw new Error(`${filename} does not declare project.version.`);
  return match[1];
}

function projectSectionBounds(source: string, filename: string): { start: number; end: number } {
  const header = /^\[project\]\s*$/mu.exec(source);
  if (!header) throw new Error(`${filename} does not contain a [project] section.`);
  const start = header.index + header[0].length;
  const nextHeader = /^\[[^\]]+\]\s*$/gmu;
  nextHeader.lastIndex = start;
  const next = nextHeader.exec(source);
  return { start, end: next?.index ?? source.length };
}

function incrementVersion(version: string, increment: Increment): string {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Invalid stable SemVer: ${version}.`);
  if (increment === "major") return `${parsed.major + 1}.0.0`;
  if (increment === "minor") return `${parsed.major}.${parsed.minor + 1}.0`;
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

function parseVersion(version: string): { major: number; minor: number; patch: number } | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(version);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

async function latestRemoteTag(): Promise<string | undefined> {
  const output = await git(["ls-remote", "--tags", "--refs", REMOTE, "refs/tags/v*"]);
  return output
    .split(/\r?\n/u)
    .map((line) => /refs\/tags\/(v\d+\.\d+\.\d+)$/u.exec(line)?.[1])
    .filter((value): value is string => Boolean(value))
    .sort(compareTags)
    .at(-1);
}

function compareTags(left: string, right: string): number {
  const leftVersion = parseVersion(left.slice(1));
  const rightVersion = parseVersion(right.slice(1));
  if (!leftVersion || !rightVersion) return left.localeCompare(right);
  return leftVersion.major - rightVersion.major
    || leftVersion.minor - rightVersion.minor
    || leftVersion.patch - rightVersion.patch;
}

async function remoteTagExists(tag: string): Promise<boolean> {
  return Boolean(await git(["ls-remote", "--tags", "--refs", REMOTE, `refs/tags/${tag}`]));
}

async function changedPaths(): Promise<string[]> {
  const output = await git(["status", "--porcelain=v1", "--untracked-files=all"]);
  return output
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => line.slice(3))
    .sort();
}

async function restoreVersions(): Promise<void> {
  for (const [filename, source] of snapshots) {
    await writeFile(path.join(ROOT, filename), source, "utf8");
  }
}

async function git(args: readonly string[]): Promise<string> {
  return run(["git", ...args], true);
}

async function run(command: readonly string[], capture = false): Promise<string> {
  const process = Bun.spawn([...command], {
    cwd: ROOT,
    stdout: capture ? "pipe" : "inherit",
    stderr: capture ? "pipe" : "inherit",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    process.exited,
    capture ? new Response(process.stdout).text() : Promise.resolve(""),
    capture ? new Response(process.stderr).text() : Promise.resolve(""),
  ]);
  if (exitCode !== 0) {
    throw new Error(`${command.join(" ")} failed with exit code ${exitCode}${stderr ? `: ${stderr.trim()}` : ""}.`);
  }
  return stdout.trimEnd();
}
