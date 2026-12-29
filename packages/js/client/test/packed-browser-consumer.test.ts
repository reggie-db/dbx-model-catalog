import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspaceRoot = resolve(root, "../../..");
const scratch = await mkdtemp(join(tmpdir(), "dbx-model-catalog-vite-"));
const vite = resolve(workspaceRoot, "node_modules/vite/bin/vite.js");

afterAll(() => rm(scratch, { force: true, recursive: true }));

describe("packed browser consumers", () => {
  test("Vite builds the packed browser entry with optional peers absent and installed", async () => {
    const tarball = await packClient();
    for (const peers of [false, true]) await buildConsumer(tarball, peers);
  }, 120_000);
});

async function packClient(): Promise<string> {
  const destination = join(scratch, "package");
  await mkdir(destination, { recursive: true });
  const pack = Bun.spawn(
    [process.execPath, "pm", "pack", "--quiet", "--destination", destination],
    { cwd: root, stderr: "pipe", stdout: "pipe" },
  );
  const [stdout, stderr, status] = await Promise.all([
    new Response(pack.stdout).text(),
    new Response(pack.stderr).text(),
    pack.exited,
  ]);
  expect({ status, stderr }).toMatchObject({ status: 0 });
  const [filename] = (await readdir(destination)).filter(name => name.endsWith(".tgz"));
  expect(filename, stdout).toBeDefined();
  return join(destination, filename!);
}

async function buildConsumer(tarball: string, peers: boolean): Promise<void> {
  const mode = peers ? "with-peers" : "without-peers";
  const fixture = join(scratch, mode);
  await mkdir(fixture, { recursive: true });
  await Bun.write(join(fixture, "package.json"), JSON.stringify({
    private: true,
    type: "module",
    dependencies: {
      "@dbx-tools/dbx-model-catalog": `file:${tarball}`,
      ...(peers ? { "@chanx-js/client": "201.0.0", pynect: "1.1.1" } : {}),
    },
  }, null, 2));
  await Bun.write(join(fixture, "index.html"), '<script type="module" src="/src.ts"></script>\n');
  await Bun.write(join(fixture, "src.ts"), `
    import {
      createModelCatalogClient,
      parseCatalogSearchIndex,
      parseModelCatalog,
    } from "@dbx-tools/dbx-model-catalog/browser";

    export async function openCatalog(catalog: unknown, searchIndex: unknown) {
      return createModelCatalogClient(parseModelCatalog(catalog), {
        searchIndex: parseCatalogSearchIndex(searchIndex),
      });
    }
  `);

  const install = Bun.spawn([process.execPath, "install", "--ignore-scripts"], {
    cwd: fixture,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [installOutput, installError, installStatus] = await Promise.all([
    new Response(install.stdout).text(),
    new Response(install.stderr).text(),
    install.exited,
  ]);
  expect({ mode, installStatus, installOutput, installError }).toMatchObject({ installStatus: 0 });

  const build = Bun.spawn(["node", vite, "build"], {
    cwd: fixture,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [buildOutput, buildError, buildStatus] = await Promise.all([
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
    build.exited,
  ]);
  expect({ mode, buildStatus, buildOutput, buildError }).toMatchObject({ buildStatus: 0 });

  const forbidden = /(?:node:|fs-ext|\.node\b|workspace-file-cache|\bprocess\.)/;
  for await (const file of new Bun.Glob("**/*.js").scan({ cwd: join(fixture, "dist") })) {
    expect({ mode, file, source: await Bun.file(join(fixture, "dist", file)).text() }).not.toMatchObject({
      source: expect.stringMatching(forbidden),
    });
  }
}
