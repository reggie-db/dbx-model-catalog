import {
  Button,
  Dialog,
  DialogContent,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
} from "@databricks/appkit-ui/react";
import { CatalogIdentityIndex, PUBLISHED_CATALOG_URL } from "@dbx-tools/dbx-model-catalog/browser";
import { BrandLogo, BrandProvider } from "@dbx-tools/ui/branding/react";
import { DataTable } from "@dbx-tools/ui/table/react";
import { type ColumnFiltersState, type OnChangeFn, type SortingState, functionalUpdate } from "@tanstack/react-table";
import { Download, Github, Search } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { columnLabel, defaultColumnVisibility } from "./columns.js";
import { evaluationScores } from "./evaluation.js";
import { formatDateTime } from "./format.js";
import { ModelDetails } from "./model-details.js";
import type { CatalogRow } from "./model-values.js";
import { catalogColumns, tableHeaderFilters } from "./table-columns.js";
import { useCatalog, useCatalogSearch } from "./use-catalog.js";
import { useCatalogViewState, useSearchInput } from "./use-view-state.js";

const tablePreferencesKey = "dbx-model-catalog.table-preferences.v2";

/** Follow the system color scheme. */
function useSystemTheme() {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => document.documentElement.classList.toggle("dark", media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
}

function App() {
  useSystemTheme();
  const { viewState, updateViewState } = useCatalogViewState();
  const { search, sorting, columnFilters } = viewState;
  const [searchInput, setSearchInput] = useSearchInput(search, updateViewState);
  const { catalog, catalogClient, error, models } = useCatalog();
  const { candidates, hasSearch, searching } = useCatalogSearch({ catalog, catalogClient, models, searchInput });

  const setSorting: OnChangeFn<SortingState> = useCallback(updater => {
    updateViewState(current => ({
      ...current,
      sorting: functionalUpdate(updater, current.sorting),
    }));
  }, [updateViewState]);
  const setColumnFilters: OnChangeFn<ColumnFiltersState> = useCallback(updater => {
    updateViewState(current => ({
      ...current,
      columnFilters: functionalUpdate(updater, current.columnFilters),
    }));
  }, [updateViewState]);

  const openModel = useCallback((model: CatalogRow) => {
    updateViewState(current => ({
      ...current,
      model: model.id,
      modelView: "details",
      descriptionExpanded: false,
    }), { modifyHistory: true });
  }, [updateViewState]);

  const closeModel = useCallback(() => {
    updateViewState(current => {
      const { model: _model, ...rest } = current;
      return {
        ...rest,
        modelView: "details",
        descriptionExpanded: false,
      };
    });
  }, [updateViewState]);

  const scores = useMemo(() => evaluationScores(models), [models]);
  const modelIdentities = useMemo(() => new CatalogIdentityIndex(models), [models]);
  const selectedId = viewState.model ? modelIdentities.resolve(viewState.model)?.record.id : undefined;
  const selected = selectedId ? models.find(model => model.id === selectedId) ?? null : null;

  useEffect(() => {
    setSorting(current => {
      if (hasSearch && current.length === 1 && current[0]?.id === "model" && !current[0].desc) {
        return [{ id: "relevance", desc: false }];
      }
      if (!hasSearch && current.length === 1 && current[0]?.id === "relevance") {
        return [{ id: "model", desc: false }];
      }
      return current;
    });
  }, [hasSearch]);

  const columns = useMemo(() => catalogColumns(openModel), [openModel]);
  const defaultColumnOrder = useMemo(
    () => columns.map(column => column.id).filter((id): id is string => Boolean(id)),
    [columns],
  );
  const headerFilters = useMemo(
    () => tableHeaderFilters(defaultColumnOrder, models, catalog?.selection?.definitions ?? []),
    [catalog?.selection, defaultColumnOrder, models],
  );

  const reset = () => {
    updateViewState(current => ({
      ...current,
      search: "",
      columnFilters: [],
      sorting: [{ id: "model", desc: false }],
    }));
  };

  return (
    <BrandProvider applyToDocument>
      <div className="app-shell">
        <header className="topbar">
          <div className="brand-block">
            <BrandLogo className="brand-logo" />
            <h1 className="brand-subtitle">Model Catalog</h1>
          </div>
          <div className="header-search" role="search">
            <Label className="visually-hidden" htmlFor="catalog-search">Search catalog</Label>
            <InputGroup className="search-control">
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput id="catalog-search" type="search" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Name, ID, publisher, family, task…" />
            </InputGroup>
          </div>
          <nav className="top-actions" aria-label="Catalog actions">
            <span className="schema-version">v{catalog?.schema_version ?? "—"}</span>
            <Button asChild variant="ghost" size="icon"><a href="https://github.com/reggie-db/dbx-model-catalog" aria-label="Open the GitHub repository" title="GitHub repository"><Github /></a></Button>
            <Button asChild variant="ghost" size="icon"><a href={PUBLISHED_CATALOG_URL} aria-label="Download catalog JSON" title="Download catalog JSON"><Download /></a></Button>
          </nav>
        </header>

        <main>
          <DataTable
            id="model-catalog-table"
            className="catalog-table"
            ariaLabel="Model catalog"
            data={candidates}
            columns={columns}
            getRowId={model => model.id}
            sorting={sorting}
            onSortingChange={setSorting}
            columnFilters={columnFilters}
            onColumnFiltersChange={setColumnFilters}
            initialState={{
              sorting: [{ id: "model", desc: false }],
              columnOrder: defaultColumnOrder,
              columnVisibility: defaultColumnVisibility,
            }}
            persistence={{
              key: tablePreferencesKey,
              include: ["columnOrder", "columnSizing", "columnVisibility"],
            }}
            headerFilters={headerFilters}
            getColumnLabel={column => columnLabel(column.id)}
            defaultColumn={{ minSize: 80, size: 150, maxSize: 560 }}
            summary={table => error
              ? "Catalog unavailable"
              : `${table.getFilteredRowModel().rows.length} ${table.getFilteredRowModel().rows.length === 1 ? "model" : "models"}`}
            description={searching
              ? "Ranking matches…"
              : catalog
                ? `Updated ${formatDateTime(catalog.updated_at)}`
                : error ?? "Loading catalog…"}
            loading={(!catalog && !error) || searching}
            loadingContent={searching ? "Ranking matches…" : "Loading catalog…"}
            empty={error ?? <><strong>No matching models</strong><span>Clear a filter or broaden the search.</span></>}
            onRowClick={openModel}
            onReset={reset}
          />
        </main>

        <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) closeModel(); }}>
          <DialogContent className="model-dialog">{selected && (
            <ModelDetails
              model={selected}
              selection={catalog?.selection}
              scores={scores}
              view={viewState.modelView}
              descriptionExpanded={viewState.descriptionExpanded}
              onDescriptionExpandedChange={descriptionExpanded => {
                updateViewState(current => ({ ...current, descriptionExpanded }));
              }}
              onViewChange={modelView => {
                updateViewState(current => ({ ...current, modelView }));
              }}
            />
          )}</DialogContent>
        </Dialog>
      </div>
    </BrandProvider>
  );
}

const root = document.querySelector("#root");
if (!root) throw new Error("Missing #root element");
createRoot(root).render(<App />);
