/**
 * Bun-native Python module discovery and JavaScript-shaped adapters.
 *
 * Ported from the dbx-tools polyglot helper. Most tests use `polygotTest` from
 * `./polygot-test.ts`. `bun_python` embeds CPython through Bun FFI. The interpreter,
 * its shared library, and the uv project environment (by default `packages/py/core`,
 * or `POLYGLOT_PYTHON_PROJECT`) are located with `pyfig`, which runs the probe through
 * `uv run` so the project environment is synchronized first. Set `BUN_PYTHON_PATH` to
 * override the shared library.
 *
 * Public Python names (`__all__` when defined) become camelCase properties. Values cross the
 * boundary as JSON: plain JavaScript arrays and objects become Python lists and dicts,
 * and Python results (Pydantic models, dataclasses, enums, mappings, sequences) come
 * back as plain JavaScript values with their keys unchanged. Results that are not
 * JSON-shaped are returned as `bun_python` proxies.
 *
 * @module
 */
import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// bun:ffi is a Bun runtime module, not a filesystem-resolvable npm package.
import { dlopen, FFIType, ptr } from "bun:ffi";
import type {
  NamedArgument as NamedArgumentValue,
  PythonConvertible,
  PythonProxy,
} from "bun_python";
import { pyfig } from "pyfig";

const repositoryRoot = resolve(import.meta.dir, "../../../..");
const pythonProject = resolve(repositoryRoot, process.env.POLYGLOT_PYTHON_PROJECT ?? "packages/py/core");

interface PythonEnvironment {
  readonly basePrefix: string;
  readonly library: string | null;
  readonly purelib: string;
}

const environment = await probePython();
process.env.BUN_PYTHON_PATH ??= environment.library ?? undefined;
if (!process.env.BUN_PYTHON_PATH) throw new Error("No Python shared library found; set BUN_PYTHON_PATH");
if (!process.env.PYTHONHOME) setNativeEnvironment("PYTHONHOME", environment.basePrefix);
const { NamedArgument, python } = await import("bun_python");
// addsitedir also processes the .pth files uv writes for editable workspace members.
python.import("site").addsitedir(environment.purelib);
const testSupport = python.runModule(`
import dataclasses
import enum
import importlib.util
import inspect
import json
from collections.abc import Mapping
from datetime import date, datetime

class _Opaque(Exception):
    pass

def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load Python module from {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def read_signature(function):
    return [
        (parameter.name, parameter.kind.name, parameter.default is inspect.Parameter.empty)
        for parameter in inspect.signature(function).parameters.values()
    ]

def from_json(text):
    return json.loads(text)

def _plain(value):
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, enum.Enum):
        return _plain(value.value)
    if callable(getattr(value, "model_dump", None)) and not isinstance(value, type):
        return value.model_dump(mode="json", by_alias=True)
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {field.name: _plain(getattr(value, field.name)) for field in dataclasses.fields(value)}
    if callable(getattr(value, "as_dict", None)):
        return _plain(value.as_dict())
    if isinstance(value, Mapping):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_plain(item) for item in value]
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    raise _Opaque()

def to_json(value):
    try:
        return json.dumps(_plain(value), ensure_ascii=False, allow_nan=False)
    except (_Opaque, ValueError):
        return None
`);

type PythonValue = PythonProxy &
  ((...args: (PythonConvertible | NamedArgumentValue)[]) => PythonValue) & {
    valueOf(): unknown;
  };

type ParameterKind =
  "KEYWORD_ONLY" | "POSITIONAL_ONLY" | "POSITIONAL_OR_KEYWORD" | "VAR_KEYWORD" | "VAR_POSITIONAL";

type MethodSignature = [name: string, kind: ParameterKind, required: boolean][];

const signatureCache = new WeakMap<object, MethodSignature>();
const moduleCache = new Map<string, unknown>();

async function probePython(): Promise<PythonEnvironment> {
  const context = await pyfig({ cwd: pythonProject });
  // sysconfig's LIBDIR/LDLIBRARY, else libpython under sys.base_prefix/lib (macOS framework builds).
  const probe = [
    "import json, os, sys, sysconfig",
    "v = sysconfig.get_config_var",
    "ext = '.dylib' if sys.platform == 'darwin' else '.so'",
    "paths = [os.path.join(v('LIBDIR') or '', v('LDLIBRARY') or ''), os.path.join(sys.base_prefix, 'lib', f\"libpython{v('LDVERSION')}{ext}\")]",
    "library = next((path for path in paths if os.path.isfile(path)), None)",
    "print(json.dumps({'basePrefix': sys.base_prefix, 'library': library, 'purelib': sysconfig.get_paths()['purelib']}))",
  ].join("\n");
  const child = await context.python.spawn("-c", probe, { stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  const code = await new Promise<number | null>((done, fail) => child.once("error", fail).once("close", done));
  if (code !== 0) throw new Error(`Python environment probe for ${pythonProject} exited with ${code}`);
  return JSON.parse(output.trim().split(/\r?\n/u).at(-1) ?? "") as PythonEnvironment;
}

function setNativeEnvironment(name: string, value: string): void {
  process.env[name] = value;
  if (process.platform === "win32") return;
  const library = dlopen(
    process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6",
    {
      setenv: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.i32],
        returns: FFIType.i32,
      },
    },
  );
  const keyBuffer = Buffer.from(`${name}\0`);
  const valueBuffer = Buffer.from(`${value}\0`);
  const status = library.symbols.setenv(ptr(keyBuffer), ptr(valueBuffer), 1);
  library.close();
  if (status !== 0) throw new Error(`Could not set native environment variable ${name}`);
}

/**
 * Load a Python module and adapt it to the requested TypeScript implementation type.
 *
 * `target` is a dotted module name, a `file:` URL, or an absolute `.py` path. A file is
 * loaded under a private module name without adding its directory to `sys.path`.
 */
export function findModule<Module>(target: string): Module {
  const filePath = resolveModuleFile(target);
  const key = filePath ?? target;
  if (!moduleCache.has(key)) {
    const module = filePath
      ? (testSupport.load_module(filePath, `polyglot_test_${moduleCache.size}`) as PythonValue)
      : (python.import(target) as PythonValue);
    moduleCache.set(key, createModule(module));
  }
  return moduleCache.get(key) as Module;
}

/**
 * Create a JavaScript-shaped object backed by a Python module.
 *
 * Callable exports inspect and cache their Python signatures before invocation.
 * Non-callable exports are exposed as lazy getters converted to plain values.
 */
export function createModule<Module>(pythonModule: PythonProxy): Module {
  const module = pythonModule as PythonValue;
  const adapter: Record<string, unknown> = {};
  // A module's `__all__` is its public surface; otherwise every non-underscore name is.
  const names = (python.builtins.hasattr(module, "__all__").valueOf()
    ? python.builtins.list(pythonProperty(module, "__all__")).valueOf()
    : python.builtins.dir(module).valueOf()) as string[];

  for (const pythonName of names.filter(name => !name.startsWith("_"))) {
    const value = pythonProperty(module, pythonName);
    const name = toCamelCase(pythonName);
    if (python.builtins.callable(value).valueOf()) {
      adapter[name] = (...args: unknown[]) => invokePython(value, args);
    } else {
      Object.defineProperty(adapter, name, {
        enumerable: true,
        get: () => plainValue(pythonProperty(module, pythonName)),
      });
    }
  }
  return adapter as Module;
}

function pythonProperty(value: PythonValue, name: string): PythonValue {
  return (value as unknown as Record<string, PythonValue>)[name]!;
}

/** Arrays and plain objects cross as JSON; other values use bun_python's own conversion. */
function pythonArgument(value: unknown): PythonConvertible {
  if (typeof value === "number" && Object.is(value, -0)) {
    return python.float("-0.0") as PythonProxy;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    const spelling = Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf";
    return python.float(spelling) as PythonProxy;
  }
  if (Array.isArray(value) || isRecord(value)) {
    return testSupport.from_json(JSON.stringify(value)) as PythonProxy;
  }
  return value as PythonConvertible;
}

function invokePython(method: PythonValue, args: unknown[]): unknown {
  const signature = methodSignature(method);
  const keywordOnly = new Set(
    signature.filter(parameter => parameter[1] === "KEYWORD_ONLY").map(parameter => parameter[0]),
  );
  const positionalCount = signature.filter(
    parameter => parameter[1] === "POSITIONAL_ONLY" || parameter[1] === "POSITIONAL_OR_KEYWORD",
  ).length;
  const requiredPositionalCount = signature.filter(
    parameter =>
      parameter[2] && (parameter[1] === "POSITIONAL_ONLY" || parameter[1] === "POSITIONAL_OR_KEYWORD"),
  ).length;
  const hasVariadicPositionals = signature.some(parameter => parameter[1] === "VAR_POSITIONAL");
  const acceptsArbitraryKeywords = signature.some(parameter => parameter[1] === "VAR_KEYWORD");
  const invocationArgs: (PythonConvertible | NamedArgumentValue)[] = [];
  args.forEach((argument, index) => {
    if (!isRecord(argument)) {
      invocationArgs.push(pythonArgument(argument));
      return;
    }
    const entries = Object.entries(argument);
    const isKeywordRecord =
      (acceptsArbitraryKeywords && index >= requiredPositionalCount) ||
      (keywordOnly.size > 0 &&
        entries.every(([name]) => keywordOnly.has(name)) &&
        (entries.length > 0 || (!hasVariadicPositionals && index >= positionalCount)));
    if (isKeywordRecord) {
      invocationArgs.push(...entries.map(([name, value]) => new NamedArgument(name, pythonArgument(value))));
    } else {
      invocationArgs.push(pythonArgument(argument));
    }
  });
  return plainValue(method(...invocationArgs));
}

function methodSignature(method: PythonValue): MethodSignature {
  const cached = signatureCache.get(method);
  if (cached) return cached;
  const signature = testSupport.read_signature(method).valueOf() as MethodSignature;
  signatureCache.set(method, signature);
  return signature;
}

function plainValue(value: PythonValue): unknown {
  const text = testSupport.to_json(value).valueOf();
  return typeof text === "string" ? JSON.parse(text) : value;
}

function resolveModuleFile(target: string): string | undefined {
  const candidate = target.startsWith("file:") ? fileURLToPath(target) : target;
  if (!target.startsWith("file:") && !isAbsolute(target) && !target.endsWith(".py")) return undefined;
  if (!isAbsolute(candidate) || !existsSync(candidate) || !statSync(candidate).isFile()) {
    throw new Error(`Python module file does not exist or is not absolute: ${candidate}`);
  }
  return candidate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function toCamelCase(value: string): string {
  return value.replace(/_([a-z0-9])/g, (_, token: string) => token.toUpperCase());
}

