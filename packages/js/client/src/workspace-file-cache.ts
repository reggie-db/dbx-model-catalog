import { join, resolve } from "node:path";
import envPaths from "env-paths";
import { KeyvFile } from "keyv-file";
import {
  type WorkspaceCacheStore,
  type WorkspaceCatalogCache,
  type WorkspaceCatalogCacheOptions,
  createWorkspaceCatalogCache,
} from "./workspace-cache.js";

export interface FileWorkspaceCacheStoreOptions {
  /** Cache file. Defaults to `workspace-catalog.json` in the user cache directory for this package. */
  filename?: string;
}

const fileStores = new Map<string, WorkspaceCacheStore>();

/** Default persistent cache file under the platform user cache directory. */
export function defaultWorkspaceCacheFile(): string {
  return join(envPaths("dbx-model-catalog", { suffix: "" }).cache, "workspace-catalog.json");
}

/** Process-shared `keyv-file` store, one per file, so all caches on a file coalesce together. */
export function createFileWorkspaceCacheStore(
  options: FileWorkspaceCacheStoreOptions = {},
): WorkspaceCacheStore {
  const filename = resolve(options.filename ?? defaultWorkspaceCacheFile());
  let store = fileStores.get(filename);
  if (!store) {
    store = new KeyvFile({ filename, writeDelay: 50 });
    fileStores.set(filename, store);
  }
  return store;
}

/** Workspace cache persisted to a file for principal-scoped keys; session-only keys stay in memory. */
export function createPersistentWorkspaceCatalogCache<T>(
  options: Omit<WorkspaceCatalogCacheOptions, "store"> & FileWorkspaceCacheStoreOptions = {},
): WorkspaceCatalogCache<T> {
  const { filename, ...cacheOptions } = options;
  return createWorkspaceCatalogCache<T>({
    ...cacheOptions,
    store: createFileWorkspaceCacheStore(filename === undefined ? {} : { filename }),
  });
}
