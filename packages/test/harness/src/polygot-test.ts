/**
 * Typed cross-runtime test registration for matching TypeScript and Python APIs.
 *
 * Ported from the dbx-tools `polygotTest` helper. One synchronous test-definition
 * callback runs against the TypeScript implementation and then against the Python
 * module named by `options.identifiers.python`, embedded in this Bun process.
 *
 * @example
 * await polygotTest(
 *   async () => ({ identity: { normalizeModelIdentity } }),
 *   "identity",
 *   (implementation, language) => {
 *     describe(`identity (${language})`, () => {
 *       it("strips system prefixes", () => {
 *         assert.equal(implementation.normalizeModelIdentity("system.ai.gpt-5-2"), "gpt-5-2");
 *       });
 *     });
 *   },
 *   { identifiers: { [Language.Python]: "dbx_model_catalog.identity" } },
 * );
 *
 * @module
 */

/** Runtime label passed to every shared test-definition callback. */
export enum Language {
  TS = "ts",
  Python = "python",
}

type ImplementationLanguage = Exclude<Language, Language.TS>;
type ModuleLoader = () => Promise<Record<PropertyKey, unknown>>;

/** Where each non-TypeScript implementation lives. */
export interface PolyglotOptions {
  /**
   * Python module for the implementation: a dotted module name, a `file:` URL, or an absolute
   * `.py` path. Its public snake_case names are exposed as camelCase.
   */
  identifiers: Record<ImplementationLanguage, string>;
}

/**
 * Run one synchronous test-definition callback against TypeScript, then Python.
 *
 * `implementationName` selects the TypeScript implementation from the loaded module; the Python
 * implementation is the module named by `options.identifiers.python`, adapted to the same shape.
 */
export async function polygotTest<
  TLoader extends ModuleLoader,
  TModule extends Awaited<ReturnType<TLoader>>,
  const TKey extends keyof TModule & string,
>(
  loader: TLoader,
  implementationName: TKey,
  tests: (implementation: TModule[TKey], language: Language) => void,
  options: PolyglotOptions,
): Promise<void> {
  const module = (await loader()) as TModule;
  if (!(implementationName in module)) {
    throw new Error(`TypeScript module does not export ${implementationName}`);
  }
  tests(module[implementationName], Language.TS);
  tests((await pythonModules()).findModule<TModule[TKey]>(options.identifiers[Language.Python]), Language.Python);
}

/**
 * Embed CPython only when a Python implementation is needed. The specifier is computed so
 * consumers' type checks do not follow it into `bun_python`'s TypeScript sources.
 */
async function pythonModules(): Promise<{ findModule<Module>(target: string): Module }> {
  return import(new URL("./python-test.ts", import.meta.url).href);
}
