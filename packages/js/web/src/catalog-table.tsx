// Adapted and modified from @dbx-tools/ui (Apache-2.0); see ../THIRD_PARTY_NOTICES.txt.
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@databricks/appkit-ui/react";
import { DndContext } from "@dnd-kit/core";
import {
  type ColumnDef,
  type ColumnFiltersState,
  type OnChangeFn,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Columns3, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { columnLabel, defaultColumnVisibility } from "./columns.js";
import type { CatalogRow } from "./model-values.js";
import { type HeaderFilter, HeaderCell } from "./table-header.js";
import {
  loadTablePreferences,
  mergeColumnOrder,
  moveColumn,
  saveTablePreferences,
} from "./table-preferences.js";
import { useColumnDrag } from "./use-column-drag.js";

/** Rows rendered at first, and added each time the scroll nears the end. */
const rowBatchSize = 50;

const interactiveSelector = "a, button, input, select, textarea, [role='button'], [contenteditable='true']";

export function CatalogTable({
  data,
  columns,
  sorting,
  onSortingChange,
  columnFilters,
  onColumnFiltersChange,
  headerFilters,
  summary,
  description,
  loading,
  loadingContent,
  empty,
  onRowClick,
  onReset,
}: {
  data: CatalogRow[];
  columns: ColumnDef<CatalogRow>[];
  sorting: SortingState;
  onSortingChange: OnChangeFn<SortingState>;
  columnFilters: ColumnFiltersState;
  onColumnFiltersChange: OnChangeFn<ColumnFiltersState>;
  headerFilters: Record<string, HeaderFilter | false>;
  summary: (rowCount: number) => ReactNode;
  description: ReactNode;
  loading: boolean;
  loadingContent: ReactNode;
  empty: ReactNode;
  onRowClick: (model: CatalogRow) => void;
  /** Clear the search, filters and sorting owned by the caller. */
  onReset: () => void;
}) {
  const defaultColumnOrder = useMemo(
    () => columns.map(column => column.id).filter((id): id is string => Boolean(id)),
    [columns],
  );
  const [saved] = useState(loadTablePreferences);
  const [columnOrder, setColumnOrder] = useState(() => mergeColumnOrder(saved.columnOrder, defaultColumnOrder));
  const [columnSizing, setColumnSizing] = useState(saved.columnSizing);
  const [columnVisibility, setColumnVisibility] = useState(() => ({
    ...defaultColumnVisibility,
    ...saved.columnVisibility,
  }));

  useEffect(() => {
    saveTablePreferences({ columnOrder, columnSizing, columnVisibility });
  }, [columnOrder, columnSizing, columnVisibility]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters, columnOrder, columnSizing, columnVisibility },
    onSortingChange,
    onColumnFiltersChange,
    onColumnOrderChange: setColumnOrder,
    onColumnSizingChange: setColumnSizing,
    onColumnVisibilityChange: setColumnVisibility,
    columnResizeMode: "onChange",
    defaultColumn: { minSize: 80, size: 150, maxSize: 560 },
    getRowId: model => model.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const viewport = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [visibleRowCount, setVisibleRowCount] = useState(rowBatchSize);

  useEffect(() => {
    setVisibleRowCount(rowBatchSize);
    viewport.current?.scrollTo({ top: 0 });
  }, [columnFilters, rows.length, sorting]);

  useEffect(() => {
    if (visibleRowCount >= rows.length || !viewport.current || !sentinel.current) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisibleRowCount(current => Math.min(rows.length, current + rowBatchSize));
        }
      },
      { root: viewport.current, rootMargin: "400px 0px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [rows.length, visibleRowCount]);

  const { dropTarget, dndProps } = useColumnDrag((sourceId, target) => {
    setColumnOrder(current => moveColumn(current, sourceId, target.id, target.position));
  });

  /** Swap a column with its visible neighbor, for keyboard reordering. */
  const stepColumn = (columnId: string, offset: -1 | 1) => {
    const ids = table.getVisibleLeafColumns().map(column => column.id);
    const targetId = ids[ids.indexOf(columnId) + offset];
    if (targetId) {
      setColumnOrder(current => moveColumn(current, columnId, targetId, offset === -1 ? "before" : "after"));
    }
  };

  const reset = () => {
    saveTablePreferences(null);
    setColumnOrder(defaultColumnOrder);
    setColumnSizing({});
    setColumnVisibility(defaultColumnVisibility);
    onReset();
  };

  const menuColumns = columnOrder
    .map(id => table.getColumn(id))
    .filter(column => column !== undefined && column.id !== "relevance");

  return (
    <section className="catalog-table" aria-label="Model catalog" aria-busy={loading} aria-live="polite">
      <div className="table-toolbar">
        <div className="table-summary">
          <strong>{summary(table.getFilteredRowModel().rows.length)}</strong>
          <span>{description}</span>
        </div>
        <div className="table-actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm"><Columns3 aria-hidden="true" /> Columns</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="column-menu">
              <DropdownMenuLabel>Columns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {menuColumns.map(column => column && (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={column.getIsVisible()}
                  disabled={!column.getCanHide()}
                  onSelect={event => event.preventDefault()}
                  onCheckedChange={checked => column.toggleVisibility(Boolean(checked))}
                >
                  {columnLabel(column.id)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" size="sm" onClick={reset}><RotateCcw aria-hidden="true" /> Reset</Button>
        </div>
      </div>

      <div className="table-viewport" ref={viewport}>
        <div className="table-grid" role="table" aria-rowcount={rows.length} style={{ width: `max(100%, ${table.getTotalSize()}px)` }}>
          <div className="table-head" role="rowgroup">
            <DndContext {...dndProps}>
              {table.getHeaderGroups().map(group => (
                <div className="table-head-row" role="row" key={group.id}>
                  {group.headers.map(header => (
                    <HeaderCell
                      key={header.id}
                      header={header}
                      filter={headerFilters[header.column.id]}
                      dropPosition={dropTarget?.id === header.column.id ? dropTarget.position : undefined}
                      onStep={offset => stepColumn(header.column.id, offset)}
                    />
                  ))}
                </div>
              ))}
            </DndContext>
          </div>
          <div className="table-body" role="rowgroup">
            {rows.slice(0, visibleRowCount).map(row => (
              <div
                className="table-row"
                role="row"
                tabIndex={0}
                key={row.id}
                onClick={event => {
                  if (event.target instanceof Element && event.target.closest(interactiveSelector)) return;
                  onRowClick(row.original);
                }}
                onKeyDown={event => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  // Keys pressed on a link or button inside the row belong to that control.
                  if (event.target instanceof Element && event.target.closest(interactiveSelector)) return;
                  event.preventDefault();
                  onRowClick(row.original);
                }}
              >
                {row.getVisibleCells().map(cell => (
                  <div className="table-cell" role="cell" data-column-id={cell.column.id} key={cell.id} style={{ width: cell.column.getSize() }}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </div>
                ))}
              </div>
            ))}
            {visibleRowCount < rows.length ? <div className="table-sentinel" ref={sentinel} aria-hidden="true" /> : null}
            {rows.length === 0 ? <div className="table-empty" role="status">{loading ? loadingContent : empty}</div> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
