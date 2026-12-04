import { chmod, copyFile, mkdir, rm } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
import { validateBrowserArtifact } from "./browser-boundary.js";

const packageRoot = resolve(import.meta.dir, "..");

export interface TargetManifest {
  target: "node" | "browser";
  stagingDirectory: string;
  manifestPath: string;
  files: string[];
}

export interface BuildArtifactsOptions {
  distDirectory?: string;
  stagingDirectory?: string;
}

export async function buildJavaScriptArtifacts(
  options: BuildArtifactsOptions = {},
): Promise<{ node: TargetManifest; browser: TargetManifest }> {
  const distDirectory = options.distDirectory ?? resolve(packageRoot, "dist");
  const stagingDirectory = options.stagingDirectory ?? resolve(packageRoot, "tmp/build");
  const nodeDirectory = resolve(stagingDirectory, "node");
  const browserDirectory = resolve(stagingDirectory, "browser");
  const manifest = await Bun.file(resolve(packageRoot, "package.json")).json() as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const external = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ];

  await rm(stagingDirectory, { force: true, recursive: true });
  await Promise.all([
    mkdir(nodeDirectory, { recursive: true }),
    mkdir(browserDirectory, { recursive: true }),
  ]);
  const [node, browser] = await Promise.all([
    buildTarget({
      target: "node",
      directory: nodeDirectory,
      entrypoints: [resolve(packageRoot, "src/index.ts"), resolve(packageRoot, "src/cli.ts")],
      external,
    }),
    buildTarget({
      target: "browser",
      directory: browserDirectory,
      entrypoints: [resolve(packageRoot, "src/browser.ts")],
      external,
    }),
  ]);
  rejectCollisions(node, browser);

  await rm(distDirectory, { force: true, recursive: true });
  await mkdir(distDirectory, { recursive: true });
  for (const target of [node, browser]) {
    for (const file of target.files) {
      const destination = resolve(distDirectory, file);
      await mkdir(resolve(destination, ".."), { recursive: true });
      await copyFile(resolve(target.stagingDirectory, file), destination);
    }
  }
  await validateBrowserArtifact(resolve(distDirectory, "browser.js"));
  await chmod(resolve(distDirectory, "cli.js"), 0o755);
  return { node, browser };
}

async function buildTarget(options: {
  target: "node" | "browser";
  directory: string;
  entrypoints: string[];
  external: string[];
}): Promise<TargetManifest> {
  const result = await Bun.build({
    entrypoints: options.entrypoints,
    external: options.external,
    format: "esm",
    naming: {
      entry: "[name].js",
      chunk: `${options.target}-[hash].js`,
      asset: `${options.target}-[name]-[hash].[ext]`,
    },
    outdir: options.directory,
    splitting: true,
    target: options.target,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error(`${options.target} client build failed`);
  }
  const files = result.outputs
    .map(output => relative(options.directory, output.path))
    .sort();
  const manifestPath = resolve(options.directory, "manifest.json");
  await Bun.write(manifestPath, JSON.stringify({ target: options.target, files }, null, 2));
  return {
    target: options.target,
    stagingDirectory: options.directory,
    manifestPath,
    files,
  };
}

function rejectCollisions(node: TargetManifest, browser: TargetManifest): void {
  const nodeNames = new Set(node.files.map(file => basename(file)));
  const collisions = browser.files.map(file => basename(file)).filter(file => nodeNames.has(file));
  if (collisions.length > 0) {
    throw new Error(`Node and browser build outputs collide: ${collisions.join(", ")}`);
  }
}
