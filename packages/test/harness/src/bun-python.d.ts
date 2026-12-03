/**
 * The `bun_python` surface used by `python-test.ts`. The package ships TypeScript sources that do
 * not compile under this repository's strict settings, so `tsconfig.json` maps the import here.
 */
// biome-ignore lint/suspicious/noExplicitAny: Python proxies are dynamically typed.
type Dynamic = any;

export type PythonProxy = Dynamic;

export type PythonConvertible =
  | number
  | bigint
  | null
  | undefined
  | boolean
  | string
  | PythonProxy
  | PythonConvertible[]
  | { [key: string]: PythonConvertible };

export declare class NamedArgument {
  constructor(name: string, value: PythonConvertible);
}

export declare const python: {
  import(name: string): PythonProxy;
  runModule(source: string): PythonProxy;
  float(value: string): PythonProxy;
  readonly builtins: PythonProxy;
};
