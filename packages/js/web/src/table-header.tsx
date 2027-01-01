// Adapted and modified from @dbx-tools/ui (Apache-2.0); see ../THIRD_PARTY_NOTICES.txt.
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from "@databricks/appkit-ui/react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { type Column, type Header, flexRender } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Filter, GripVertical } from "lucide-react";
import { columnLabel } from "./columns.js";
import type { CatalogRow } from "./model-values.js";

/** Header filter control offered for a column. */
export type HeaderFilter =
  | { type: "multi-select"; options: ReadonlyArray<{ label: string; value: string }> }
  | { type: "number" | "text"; placeholder: string };

export interface ColumnDropTarget {
  id: string;
  position: "before" | "after";
}

function FilterMenu({ column, filter, label }: {
  column: Column<CatalogRow, unknown>;
  filter: HeaderFilter;
  label: string;
}) {
  if (!column.getCanFilter()) return null;
  const current = column.getFilterValue();
  const selected = Array.isArray(current) ? current.map(String) : [];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="header-filter-trigger"
          data-active={column.getIsFiltered() || undefined}
          aria-label={`Filter ${label}`}
          title={`Filter ${label}`}
        >
          <Filter aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="header-filter-menu" onCloseAutoFocus={event => event.preventDefault()}>
        <DropdownMenuLabel>Filter {label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {filter.type === "multi-select" ? (
          <div className="header-filter-options">
            {filter.options.map(option => (
              <DropdownMenuCheckboxItem
                key={option.value}
                checked={selected.includes(option.value)}
                onSelect={event => event.preventDefault()}
                onCheckedChange={checked => {
                  const next = checked
                    ? [...selected, option.value]
                    : selected.filter(value => value !== option.value);
                  column.setFilterValue(next.length ? next : undefined);
                }}
              >
                {option.label}
              </DropdownMenuCheckboxItem>
            ))}
          </div>
        ) : (
          <div className="header-filter-control" onKeyDown={event => event.stopPropagation()}>
            <Input
              autoFocus
              inputMode={filter.type === "number" ? "decimal" : "search"}
              min={filter.type === "number" ? 0 : undefined}
              type={filter.type === "number" ? "number" : "search"}
              value={String(current ?? "")}
              onChange={event => column.setFilterValue(event.target.value || undefined)}
              placeholder={filter.placeholder}
              aria-label={filter.placeholder}
            />
          </div>
        )}
        <div className="header-filter-footer">
          <Button variant="ghost" size="sm" disabled={!column.getIsFiltered()} onClick={() => column.setFilterValue(undefined)}>
            Clear
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One column header: reorder handle, sort toggle, filter menu and resize handle. */
export function HeaderCell({ header, filter, dropPosition, onStep }: {
  header: Header<CatalogRow, unknown>;
  filter: HeaderFilter | false | undefined;
  dropPosition: ColumnDropTarget["position"] | undefined;
  onStep: (offset: -1 | 1) => void;
}) {
  const { column } = header;
  const draggable = useDraggable({ id: column.id });
  const droppable = useDroppable({ id: column.id });
  const sorted = column.getIsSorted();
  const label = columnLabel(column.id);
  const title = flexRender(column.columnDef.header, header.getContext());
  const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ChevronsUpDown;

  return (
    <div
      ref={node => {
        draggable.setNodeRef(node);
        droppable.setNodeRef(node);
      }}
      className="header-cell"
      role="columnheader"
      data-column-id={column.id}
      data-dragging={draggable.isDragging || undefined}
      data-drop-position={dropPosition}
      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
      style={{ width: header.getSize() }}
    >
      <div className="header-control">
        <button
          ref={draggable.setActivatorNodeRef}
          type="button"
          className="header-drag-handle"
          aria-label={`Reorder ${label} column. Drag or use Left and Right Arrow keys.`}
          title="Drag to reorder; use Left and Right Arrow keys"
          {...draggable.listeners}
          onKeyDown={event => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            onStep(event.key === "ArrowLeft" ? -1 : 1);
          }}
        >
          <GripVertical aria-hidden="true" />
        </button>
        {column.getCanSort() ? (
          <button type="button" className="header-sort" onClick={column.getToggleSortingHandler()}>
            {title}
            <SortIcon aria-hidden="true" className={sorted ? undefined : "header-sort-idle"} />
          </button>
        ) : (
          <span className="header-label">{title}</span>
        )}
        {filter ? <FilterMenu column={column} filter={filter} label={label} /> : null}
      </div>
      {column.getCanResize() ? (
        <button
          type="button"
          className="column-resizer"
          data-active={column.getIsResizing() || undefined}
          aria-label={`Resize ${label}; double-click to reset width`}
          title="Drag to resize; double-click to reset width"
          onClick={event => event.stopPropagation()}
          onDoubleClick={event => {
            event.preventDefault();
            event.stopPropagation();
            column.resetSize();
          }}
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
        />
      ) : null}
    </div>
  );
}
