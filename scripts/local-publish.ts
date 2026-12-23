import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);
const RELEASE_TIMEOUT_MS = 30 * 60_000;
const RELEASE_POLL_MS = 10_000;

if (import.meta.main) {
  const tag = process.argv[2];
  if (!tag || process.argv.length > 3) throw new Error("Usage: bun scripts/local-publish.ts vX.Y.Z");
  await publishReleaseLocally(tag);
}

/**
 * Publish a release's npm tarballs to the configured loopback registry.
 *
 * An upstream mirror can hold new versions for days. The tarballs come from the GitHub
 * release, not a local build, so their integrity matches public npm and lockfiles
 * resolved here stay valid in CI.
 */
export async function publishReleaseLocally(tag: string): Promise<void> {
  if (!/^v\d+\.\d+\.\d+$/u.test(tag)) throw new Error(`Invalid release tag: ${tag}.`);
  const registry = await run(["npm", "config", "get", "registry"]);
  if (!URL.canParse(registry) || !LOOPBACK_HOSTS.has(new URL(registry).hostname)) {
    console.log("No loopback npm registry is configured; skipped local publication.");
    return;
  }

  await waitForRelease(tag);
  const directory = await mkdtemp(path.join(tmpdir(), "dbx-model-catalog-release-"));
  try {
    await run(["gh", "release", "download", tag, "--pattern", "*.tgz", "--dir", directory]);
    const tarballs = [...new Bun.Glob("*.tgz").scanSync({ cwd: directory, absolute: true })].sort();
    if (tarballs.length === 0) throw new Error(`${tag} has no npm tarballs.`);
    for (const tarball of tarballs) await publishTarball(tarball, registry);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

async function publishTarball(tarball: string, registry: string): Promise<void> {
  const { name, version } = JSON.parse(await run(["tar", "-xOf", tarball, "package/package.json"])) as {
    name: string;
    version: string;
  };
  const integrity = `sha512-${new Bun.CryptoHasher("sha512").update(await Bun.file(tarball).bytes()).digest("base64")}`;
  if (await registryIntegrity(name, version, registry) === undefined) {
    await run(["npm", "publish", tarball, "--registry", registry, "--access", "public"]);
  }
  const published = await registryIntegrity(name, version, registry);
  if (published !== integrity) {
    throw new Error(`${name}@${version} on ${registry} has integrity ${published ?? "none"}; the release has ${integrity}.`);
  }
  console.log(`${name}@${version} is available from ${registry}.`);
}

async function registryIntegrity(name: string, version: string, registry: string): Promise<string | undefined> {
  const response = await fetch(new URL(name.replace("/", "%2f"), registry));
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${registry} returned ${response.status} for ${name}.`);
  const metadata = await response.json() as { versions?: Record<string, { dist?: { integrity?: string } }> };
  return metadata.versions?.[version]?.dist?.integrity;
}

async function waitForRelease(tag: string): Promise<void> {
  const deadline = Date.now() + RELEASE_TIMEOUT_MS;
  while (true) {
    const release = Bun.spawnSync(["gh", "release", "view", tag, "--json", "isDraft", "--jq", ".isDraft"]);
    if (release.exitCode === 0 && release.stdout.toString().trim() === "false") return;
    const runs = JSON.parse(await run([
      "gh", "run", "list", "--workflow", "release.yml", "--branch", tag, "--limit", "1", "--json", "conclusion,status,url",
    ])) as Array<{ conclusion: string; status: string; url: string }>;
    if (runs[0]?.status === "completed" && runs[0].conclusion !== "success") {
      throw new Error(`The release workflow for ${tag} ended with ${runs[0].conclusion}: ${runs[0].url}`);
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for the ${tag} GitHub release.`);
    console.log(`Waiting for the ${tag} GitHub release.`);
    await Bun.sleep(RELEASE_POLL_MS);
  }
}

async function run(command: readonly string[]): Promise<string> {
  const child = Bun.spawn([...command], { cwd: path.resolve(import.meta.dir, ".."), stderr: "pipe", stdout: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} failed with exit code ${exitCode}: ${stderr.trim()}`);
  return stdout.trim();
}
