import { builtinModules } from "node:module";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import ts from "typescript";

const packageRoot = resolve(import.meta.dir, "..");
const workspaceRoot = resolve(packageRoot, "../../..");
const forbiddenPackages = [
  "@chanx-js/client",
  "env-paths",
  "fs-ext",
  "keyv-file",
  "loqkit",
  "process",
  "pyfig",
  "pynect",
];
const forbiddenLocalModules = new Set([
  "index",
  "workspace-client",
  "workspace-file-cache",
]);
const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));

interface GraphNode {
  file: string;
  chain: string[];
}

export class BrowserBoundaryError extends Error {
  constructor(reason: string, chain: string[]) {
    super(`Browser dependency boundary violation: ${reason}\nShortest import chain: ${chain.join(" -> ")}`);
    this.name = "BrowserBoundaryError";
  }
}

export async function validateBrowserSource(entry = resolve(packageRoot, "src/browser.ts")): Promise<void> {
  await validateGraph(entry, "source");
}

export async function validateBrowserArtifact(entry = resolve(packageRoot, "dist/browser.js")): Promise<void> {
  await validateGraph(entry, "artifact");
}

async function validateGraph(entry: string, kind: "source" | "artifact"): Promise<void> {
  const queue: GraphNode[] = [{ file: resolve(entry), chain: [display(entry)] }];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current.file)) continue;
    visited.add(current.file);
    const source = await readFile(current.file, "utf8");
    const parsed = ts.createSourceFile(
      current.file,
      source,
      ts.ScriptTarget.Latest,
      true,
      kind === "source" ? ts.ScriptKind.TS : ts.ScriptKind.JS,
    );
    if (usesProcessRuntime(parsed)) {
      throw new BrowserBoundaryError("browser-reachable code uses the Node process runtime", current.chain);
    }
    for (const specifier of runtimeImports(parsed)) {
      const chain = [...current.chain, specifier];
      const reason = forbiddenSpecifier(specifier, kind);
      if (reason) throw new BrowserBoundaryError(reason, chain);
      if (!specifier.startsWith(".")) continue;
      const resolved = resolveImport(current.file, specifier, kind);
      if (resolved === undefined) continue;
      const localReason = forbiddenLocal(resolved, kind);
      if (localReason) throw new BrowserBoundaryError(localReason, [...current.chain, display(resolved)]);
      queue.push({ file: resolved, chain: [...current.chain, display(resolved)] });
    }
  }
}

function runtimeImports(source: ts.SourceFile): string[] {
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && !typeOnlyImport(node)) {
      imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node)
      && node.moduleSpecifier
      && ts.isStringLiteralLike(node.moduleSpecifier)
      && !node.isTypeOnly
    ) {
      imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node)
      && !node.isTypeOnly
      && ts.isExternalModuleReference(node.moduleReference)
      && node.moduleReference.expression
      && ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      imports.push(node.moduleReference.expression.text);
    } else if (
      ts.isCallExpression(node)
      && node.arguments.length > 0
      && ts.isStringLiteralLike(node.arguments[0]!)
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      imports.push(node.arguments[0]!.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function typeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause?.isTypeOnly) return true;
  if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings)) return false;
  return clause.name === undefined && clause.namedBindings.elements.every(element => element.isTypeOnly);
}

function usesProcessRuntime(source: ts.SourceFile): boolean {
  let used = false;
  const visit = (node: ts.Node): void => {
    if (used) return;
    if (
      ts.isIdentifier(node)
      && node.text === "process"
      && !ts.isImportSpecifier(node.parent)
      && !ts.isImportClause(node.parent)
      && !ts.isTypeReferenceNode(node.parent)
    ) used = true;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return used;
}

function forbiddenSpecifier(specifier: string, kind: "source" | "artifact"): string | undefined {
  if (builtins.has(specifier) || specifier.startsWith("node:")) return `imports Node built-in ${specifier}`;
  if (specifier.endsWith(".node")) return `imports native addon ${specifier}`;
  const forbidden = forbiddenPackages.find(name => specifier === name || specifier.startsWith(`${name}/`));
  if (forbidden) return `imports server-only package ${specifier}`;
  if (kind === "artifact" && /(?:^|\/)node-[^/]+\.js$/.test(specifier)) {
    return `browser artifact references Node target chunk ${specifier}`;
  }
  return undefined;
}

function forbiddenLocal(file: string, kind: "source" | "artifact"): string | undefined {
  const stem = file.split("/").at(-1)!.replace(/\.[^.]+$/, "");
  if (kind === "source" && forbiddenLocalModules.has(stem)) return `reaches server-only module ${display(file)}`;
  if (kind === "artifact" && /^node-/.test(stem)) return `reaches Node target chunk ${display(file)}`;
  return undefined;
}

function resolveImport(importer: string, specifier: string, kind: "source" | "artifact"): string | undefined {
  const absolute = resolve(dirname(importer), specifier);
  const candidates = kind === "artifact"
    ? [absolute, `${absolute}.js`, resolve(absolute, "index.js")]
    : sourceCandidates(absolute);
  return candidates.find(existsSync);
}

function sourceCandidates(absolute: string): string[] {
  const extension = extname(absolute);
  const base = extension ? absolute.slice(0, -extension.length) : absolute;
  return [
    absolute,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    resolve(absolute, "index.ts"),
  ];
}

function display(file: string): string {
  const path = relative(workspaceRoot, resolve(file));
  return path.startsWith("..") ? resolve(file) : path;
}

if (import.meta.main) {
  try {
    await validateBrowserSource();
    const artifact = resolve(packageRoot, "dist/browser.js");
    if (existsSync(artifact)) await validateBrowserArtifact(artifact);
    console.log("Browser dependency boundary is clean.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
