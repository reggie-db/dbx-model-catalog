import {
  type CatalogModelRecord,
  type ModelCatalog as CatalogPayload,
  type ModelCatalogClient,
  createModelCatalogClient,
} from "@dbx-tools/dbx-model-catalog/browser";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { type CatalogRow, searchText } from "./model-values.js";
import { downloadExplorerCatalog } from "./transport.js";
import { searchDebounceMs } from "./use-view-state.js";

declare const __DBX_MODEL_CATALOG_WEB_SOURCE__: "auto" | "github";

function catalogWebSocketUrl() {
  const baseUrl = new URL(window.location.href);
  baseUrl.protocol = baseUrl.protocol === "https:" ? "wss:" : "ws:";
  baseUrl.pathname = "/";
  baseUrl.search = "";
  baseUrl.hash = "";
  return baseUrl.toString();
}

/** Revalidate published catalog downloads instead of serving a stale browser cache. */
const noCacheFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, { ...init, cache: "no-cache" })) as typeof fetch;

/** Load the catalog once and keep its client open for ranked searches. */
export function useCatalog() {
  const catalogClient = useRef<ModelCatalogClient | null>(null);
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const staticCatalog = __DBX_MODEL_CATALOG_WEB_SOURCE__ === "github"
      || window.location.hostname.endsWith(".github.io");
    // Static hosting reads the published files; the local explorer pulls them from the Python server.
    createModelCatalogClient(staticCatalog ? undefined : catalogWebSocketUrl(), {
      fetch: noCacheFetch,
      webSocketTransport: downloadExplorerCatalog,
    })
      .then(async client => {
        if (!active) return client.close();
        catalogClient.current = client;
        const value = await client.catalog();
        if (active) setCatalog(value);
      })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the catalog."); });
    return () => {
      active = false;
      void catalogClient.current?.close();
      catalogClient.current = null;
    };
  }, []);

  const models = useMemo<CatalogRow[]>(() =>
    Object.entries(catalog?.models ?? {}).map(([id, model]) => ({
      ...model,
      id,
      searchRank: Number.MAX_SAFE_INTEGER,
    })),
  [catalog]);

  return { catalog, catalogClient, error, models };
}

/** Models matching `searchInput` in rank order, or every model without a search. */
export function useCatalogSearch({ catalog, catalogClient, models, searchInput }: {
  catalog: CatalogPayload | null;
  catalogClient: RefObject<ModelCatalogClient | null>;
  models: CatalogRow[];
  searchInput: string;
}) {
  const [searchResult, setSearchResult] = useState<{ query: string; records: CatalogModelRecord[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const normalizedSearch = searchInput.trim().toLocaleLowerCase();
  const hasSearch = Boolean(normalizedSearch);

  useEffect(() => {
    if (!normalizedSearch || !catalog) {
      setSearchResult(null);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const timeout = window.setTimeout(() => {
      const client = catalogClient.current;
      const request = client
        ? client.list({ query: searchInput.trim(), limit: 1_000 })
        : Promise.resolve(models.filter(model => searchText(model.id, model).includes(normalizedSearch)));
      request
        .then(records => {
          if (active) setSearchResult({ query: normalizedSearch, records });
        })
        .catch(() => {
          if (active) {
            setSearchResult({
              query: normalizedSearch,
              records: models.filter(model => searchText(model.id, model).includes(normalizedSearch)),
            });
          }
        })
        .finally(() => { if (active) setSearching(false); });
    }, searchDebounceMs);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [catalog, models, normalizedSearch, searchInput]);

  const candidates = useMemo<CatalogRow[]>(() => {
    if (!hasSearch) return models;
    if (searchResult?.query !== normalizedSearch) return [];
    return searchResult.records.map((model, searchRank) => ({
      ...model,
      searchRank,
    }));
  }, [hasSearch, models, normalizedSearch, searchResult]);

  return { candidates, hasSearch, searching };
}
