import { type SetHashParamOpts, getUrlHashParamsFromHashString, setHashParamsInUrl } from "@metapages/hash-query";
import { functionalUpdate } from "@tanstack/react-table";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type CatalogViewState, decodeCatalogViewState, encodeCatalogViewState } from "./view-state.js";

export const searchDebounceMs = 350;

type UpdateViewState = (
  updater: CatalogViewState | ((current: CatalogViewState) => CatalogViewState),
  options?: SetHashParamOpts,
) => void;

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentHash(): string {
  return window.location.hash;
}

function emptyHash(): string {
  return "";
}

function updateCatalogViewHash(
  state: CatalogViewState,
  existingParams: Readonly<Record<string, string>>,
  options?: SetHashParamOpts,
): void {
  const url = setHashParamsInUrl(
    window.location.href,
    encodeCatalogViewState(state, existingParams),
  );
  if (url.hash === window.location.hash) return;
  if (options?.modifyHistory) {
    window.location.hash = url.hash;
    return;
  }
  window.history.replaceState(null, document.title, `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Catalog view state stored in the URL hash. */
export function useCatalogViewState(): { viewState: CatalogViewState; updateViewState: UpdateViewState } {
  const [legacyModel] = useState(() => new URL(window.location.href).searchParams.get("model") ?? undefined);
  const viewDefaults = useMemo(() => ({ legacyModel }), [legacyModel]);
  const hash = useSyncExternalStore(subscribeToHash, currentHash, emptyHash);
  const hashParams = useMemo(() => getUrlHashParamsFromHashString(hash)[1], [hash]);
  const viewState = useMemo(
    () => decodeCatalogViewState(hashParams, viewDefaults),
    [hashParams, viewDefaults],
  );
  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;
  const updateViewState = useCallback<UpdateViewState>((updater, options) => {
    const next = functionalUpdate(updater, viewStateRef.current);
    viewStateRef.current = next;
    updateCatalogViewHash(next, hashParams, options);
  }, [hashParams]);

  useEffect(() => {
    updateCatalogViewHash(viewState, hashParams);
  }, [hashParams, viewState]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("model")) return;
    url.searchParams.delete("model");
    window.history.replaceState(null, "", url);
  }, []);

  return { viewState, updateViewState };
}

/** Search box text, written to the view state after a typing pause. */
export function useSearchInput(search: string, updateViewState: UpdateViewState) {
  const [searchInput, setSearchInput] = useState(search);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    if (searchInput === search) return;
    const timeout = window.setTimeout(() => {
      updateViewState(current => ({ ...current, search: searchInput }));
    }, searchDebounceMs);
    return () => window.clearTimeout(timeout);
  }, [search, searchInput, updateViewState]);

  return [searchInput, setSearchInput] as const;
}
