/**
 * Browser-safe catalog source loading for `createModelCatalogClient`. Internal: the Node entry
 * point adds file paths and `DBX_MODEL_CATALOG_PATH` on top of these loaders.
 */
import type { CatalogSearchIndexPayload, ModelCatalog } from "./_generated/schemas.js";
import {
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_URL,
} from "./_generated/published.js";
import type { LoadedCatalog } from "./local-client.js";
import { parseCatalogSearchIndex, parseModelCatalog } from "./validation.js";

/**
 * A catalog source: an `http(s)` catalog URL, a `ws(s)` URL of the Python catalog server, or an
 * already-loaded catalog. The Node entry point also accepts file paths and `file:` URLs.
 */
export type ModelCatalogSourceInput = string | URL | ModelCatalog;

/** Source-loading options shared by both entry points. */
export interface CatalogSourceOptions {
  /** Transport for catalog downloads and workspace requests. */
  fetch?: typeof globalThis.fetch;
  /**
   * The search index: a payload (required with an in-memory catalog) or its URL (in Node, also a
   * file path). Defaults to `search-index.json` beside a catalog URL or file. WebSocket sources
   * always read the server's index.
   */
  searchIndex?: CatalogSearchIndexPayload | string;
}

export function isWebSocketUrl(value: string): boolean {
  return /^wss?:/i.test(value);
}

export function isHttpUrl(value: string): boolean {
  return /^https?:/i.test(value);
}

/** Load a source in any runtime: published default, URL download, WebSocket, or in-memory. */
export async function loadBrowserSource(
  source: ModelCatalogSourceInput | undefined,
  options: CatalogSourceOptions,
): Promise<LoadedCatalog> {
  if (source === undefined) return loadPublished(options);
  if (typeof source === "string" || source instanceof URL) {
    const location = source.toString();
    if (isWebSocketUrl(location)) return loadWebSocket(location);
    return loadUrl(new URL(location, documentUrl()).toString(), options);
  }
  return loadMemory(source, options);
}

/** The page URL in a browser, against which relative catalog URLs resolve. */
function documentUrl(): string | undefined {
  return (globalThis as { location?: { href?: string } }).location?.href;
}

export function loadPublished(options: CatalogSourceOptions): Promise<LoadedCatalog> {
  return download(PUBLISHED_CATALOG_URL, options.searchIndex ?? PUBLISHED_CATALOG_SEARCH_INDEX_URL, options, "published");
}

export function loadUrl(url: string, options: CatalogSourceOptions): Promise<LoadedCatalog> {
  return download(url, options.searchIndex ?? new URL("search-index.json", url).toString(), options, "url");
}

export function loadMemory(catalog: ModelCatalog, options: CatalogSourceOptions): LoadedCatalog {
  if (options.searchIndex === undefined || typeof options.searchIndex === "string") {
    throw new TypeError("An in-memory catalog needs its search index payload as options.searchIndex");
  }
  return { catalog, searchIndex: options.searchIndex, source: { kind: "memory" } };
}

export async function loadWebSocket(url: string): Promise<LoadedCatalog> {
  let transport: typeof import("./pynect.js");
  try {
    transport = await import("./pynect.js");
  } catch (cause) {
    throw new Error(
      "WebSocket catalog sources need the optional peers pynect and @chanx-js/client; "
        + "install them with `bun add pynect @chanx-js/client`",
      { cause },
    );
  }
  return { ...(await transport.downloadWebSocketCatalog(url)), source: { kind: "websocket", location: url } };
}

async function download(
  catalogUrl: string,
  searchIndex: CatalogSearchIndexPayload | string,
  options: CatalogSourceOptions,
  kind: "published" | "url",
): Promise<LoadedCatalog> {
  const fetcher = options.fetch ?? globalThis.fetch;
  const [catalog, index] = await Promise.all([
    fetchJson(fetcher, catalogUrl, "Catalog").then(parseModelCatalog),
    typeof searchIndex === "string"
      ? fetchJson(fetcher, searchIndex, "Search index").then(parseCatalogSearchIndex)
      : searchIndex,
  ]);
  return { catalog, searchIndex: index, source: { kind, location: catalogUrl } };
}

async function fetchJson(fetcher: typeof globalThis.fetch, url: string, label: string): Promise<unknown> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`${label} request failed with ${response.status}`);
  return response.json();
}
