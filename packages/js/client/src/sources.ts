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

/** Catalog payload returned by an explicit browser-safe WebSocket transport. */
export interface BrowserWebSocketCatalogPayload {
  catalog: ModelCatalog;
  searchIndex: CatalogSearchIndexPayload;
}

/** Browser-safe adapter invoked only when a browser client selects a `ws:` or `wss:` source. */
export type BrowserWebSocketCatalogTransport = (
  url: string,
) => Promise<BrowserWebSocketCatalogPayload>;

/** Source-loading options for the browser entry point. */
export interface BrowserCatalogSourceOptions extends CatalogSourceOptions {
  /** Explicit browser-safe WebSocket transport. Node's optional `pynect` transport is not used. */
  webSocketTransport?: BrowserWebSocketCatalogTransport;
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
  options: BrowserCatalogSourceOptions,
): Promise<LoadedCatalog> {
  if (source === undefined) return loadPublished(options);
  if (typeof source === "string" || source instanceof URL) {
    const location = source.toString();
    if (isWebSocketUrl(location)) return loadBrowserWebSocket(location, options.webSocketTransport);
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

async function loadBrowserWebSocket(
  url: string,
  transport: BrowserWebSocketCatalogTransport | undefined,
): Promise<LoadedCatalog> {
  if (transport === undefined) {
    throw new Error(
      "Browser WebSocket catalog sources require the explicit options.webSocketTransport adapter",
    );
  }
  const payload = await transport(url);
  return {
    catalog: parseModelCatalog(payload.catalog),
    searchIndex: parseCatalogSearchIndex(payload.searchIndex),
    source: { kind: "websocket", location: url },
  };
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
