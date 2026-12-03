import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DuetLanguage } from "pyduet";

export const pythonRuntime = {
  cwd: fileURLToPath(new URL("../../py/core/", import.meta.url)),
};

const fixtures = new URL("../../../fixtures/workspace-overlay/", import.meta.url);

/** Parsed JSON from `fixtures/workspace-overlay/<path>`. */
// biome-ignore lint/suspicious/noExplicitAny: fixture documents are untyped JSON.
export function fixture(path: string): any {
  return JSON.parse(readFileSync(new URL(path, fixtures), "utf8"));
}

export function hasFixture(path: string): boolean {
  return existsSync(new URL(path, fixtures));
}

export const fixtureCases: string[] = readdirSync(new URL("cases/", fixtures)).sort();

/** Parsed JSON from `packages/js/web/<path>`, the committed published artifacts. */
// biome-ignore lint/suspicious/noExplicitAny: published documents are untyped JSON.
export function published(path: string): any {
  return JSON.parse(readFileSync(new URL(`../../js/web/${path}`, import.meta.url), "utf8"));
}

/** Python module file next to the polyglot tests. */
export function pythonContract(name: string): string {
  return new URL(`./python/${name}`, import.meta.url).href;
}

/**
 * JSON with `null` and `undefined` object members dropped. Goldens omit null optional members
 * (Python `dump_published_json`), Node omits absent members, and key order is not significant.
 */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== null && item !== undefined)
        .map(([key, item]) => [key, plain(item)]),
    );
  }
  return value;
}

const references = new Map<string, unknown>();

/**
 * Cross-language parity without a golden: the TypeScript body records `value` under `key`, and
 * the Python body, which runs after it, must produce an equal value.
 */
export function sameAcrossLanguages(language: DuetLanguage, key: string, value: unknown): void {
  if (language === "javascript") {
    references.set(key, value);
    return;
  }
  assert.ok(references.has(key), `no TypeScript reference recorded for ${key}`);
  assert.deepEqual(value, references.get(key));
}
