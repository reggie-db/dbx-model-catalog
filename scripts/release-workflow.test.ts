import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const workflow = Bun.YAML.parse(
  await Bun.file(path.resolve(import.meta.dir, "../.github/workflows/release.yml")).text(),
) as { jobs: Record<string, { steps: Array<{ name: string; run?: string }> }> };

/** Run one `release.yml` script with fake commands on PATH. */
async function runStep(
  job: string,
  step: string,
  commands: Record<string, string>,
  env: Record<string, string>,
  setup: (root: string) => Promise<void>,
  inspect: (root: string) => Promise<string>,
): Promise<{ exitCode: number; output: string; file: string }> {
  const source = workflow.jobs[job]?.steps.find(candidate => candidate.name === step)?.run;
  if (!source) throw new Error(`release.yml has no ${job} step named ${step}.`);
  const root = await mkdtemp(path.join(tmpdir(), "catalog-release-workflow-"));
  try {
    await mkdir(path.join(root, "bin"));
    for (const [name, script] of Object.entries(commands)) {
      await writeFile(path.join(root, "bin", name), `#!/usr/bin/env bash\n${script}`, { mode: 0o755 });
    }
    await setup(root);
    const result = Bun.spawnSync(["bash", "-e", "-c", source], {
      cwd: root,
      env: { ...process.env, DISTRIBUTION_DIRECTORY: root, GITHUB_WORKSPACE: root, PATH: `${root}/bin:${process.env.PATH}`, ...env },
      stderr: "pipe",
      stdout: "pipe",
    });
    return { exitCode: result.exitCode, output: result.stdout.toString(), file: await inspect(root) };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

const NPM = `case "$1" in
  view) [ "$SCENARIO" = served ] ;;
  publish)
    [ "$SCENARIO" = new ] && exit 0
    echo "You cannot publish over the previously published versions: 1.2.3."
    exit 1 ;;
  pack)
    [ "$SCENARIO" = unserved ] && exit 1
    while [ "$1" != --pack-destination ]; do shift; done
    printf registry > "$2/scope-name-1.2.3.tgz" ;;
esac
`;
const TARBALL = "release/npm/scope-name-1.2.3.tgz";

describe("npm build step", () => {
  test.each([
    ["served", "registry"],
    ["new", "built"],
  ])("releases a %s version from the %s tarball", async (scenario, contents) => {
    const result = await runStep(
      "publish-npm",
      "Build npm packages",
      { npm: NPM, bun: 'while [ "$1" != --destination ]; do shift; done\nprintf built > "$2/scope-name-1.2.3.tgz"\n' },
      { SCENARIO: scenario },
      async root => {
        await mkdir(path.join(root, "packages/js/name"), { recursive: true });
        await writeFile(path.join(root, "packages/js/name/package.json"), '{"name":"@scope/name","version":"1.2.3"}');
      },
      root => readFile(path.join(root, TARBALL), "utf8"),
    );
    expect(result).toMatchObject({ exitCode: 0, file: contents });
  });
});

/** Run the npm publish step and report which tarball later jobs would release. */
function publishNpm(scenario: "new" | "served" | "accepted" | "unserved") {
  let local = Buffer.alloc(0);
  return runStep("publish-npm", "Publish npm packages", { npm: NPM }, { SCENARIO: scenario }, async root => {
    await mkdir(path.join(root, "release/npm"), { recursive: true });
    await mkdir(path.join(root, "package"));
    await writeFile(path.join(root, "package/package.json"), '{"name":"@scope/name","version":"1.2.3"}');
    Bun.spawnSync(["tar", "-czf", TARBALL, "package/package.json"], { cwd: root });
    local = await readFile(path.join(root, TARBALL));
  }, async root => {
    const released = await readFile(path.join(root, TARBALL));
    return released.equals(local) ? "local" : released.toString();
  });
}

describe("npm publish step", () => {
  test("releases the local build that it publishes", async () => {
    expect(await publishNpm("new")).toMatchObject({ exitCode: 0, file: "local" });
  });

  test.each(["served", "accepted"] as const)("releases the registry tarball of a %s version", async scenario => {
    expect(await publishNpm(scenario)).toMatchObject({ exitCode: 0, file: "registry" });
  });

  test("fails when the published bytes cannot be read", async () => {
    const result = await publishNpm("unserved");
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("Rerun this job later");
  });
});

const CURL = `output=""
while [ "$#" -gt 1 ]; do
  [ "$1" = -o ] && output="$2"
  shift
done
if [ -n "$output" ]; then
  printf published > "$output"
elif [ -n "$PUBLISHED" ]; then
  jq -cn '{urls: [$ENV.PUBLISHED | split(" ")[] | {filename: ., url: .}]}'
else
  exit 22
fi
`;
const UV = `if [ "$1" = version ]; then echo 1.2.3; exit; fi
while [ "$1" != --out-dir ]; do shift; done
printf built > "$2/pkg.whl"
printf built > "$2/pkg.tar.gz"
`;

describe("Python build step", () => {
  test.each([
    ["", "built built"],
    ["pkg.whl pkg.tar.gz", "published published"],
    ["pkg.whl", "published built"],
  ])("with %p on PyPI releases: %s", async (published, contents) => {
    const result = await runStep(
      "publish-pypi",
      "Build Python distribution",
      { curl: CURL, uv: UV },
      { DISTRIBUTION: "pkg", PROJECT_DIRECTORY: ".", PUBLISHED: published },
      async () => {},
      async root => `${await readFile(path.join(root, "pkg.whl"), "utf8")} ${await readFile(path.join(root, "pkg.tar.gz"), "utf8")}`,
    );
    expect(result).toMatchObject({ exitCode: 0, file: contents });
  });
});
