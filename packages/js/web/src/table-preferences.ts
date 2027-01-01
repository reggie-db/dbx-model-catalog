import type { ColumnOrderState, ColumnSizingState, VisibilityState } from "@tanstack/react-table";
import { z } from "zod";

/** localStorage key for the column layout a visitor chose. */
export const tablePreferencesKey = "dbx-model-catalog.table-preferences.v2";

const tablePreferencesSchema = z.object({
  columnOrder: z.array(z.string()).catch([]),
  columnSizing: z.record(z.string(), z.number().positive()).catch({}),
  columnVisibility: z.record(z.string(), z.boolean()).catch({}),
});

export interface TablePreferences {
  columnOrder: ColumnOrderState;
  columnSizing: ColumnSizingState;
  columnVisibility: VisibilityState;
}

/** Parse stored preferences, treating anything unreadable as unset. */
export function parseTablePreferences(raw: string | null): TablePreferences {
  let value: unknown = {};
  try {
    value = JSON.parse(raw ?? "{}");
  } catch {
    // Fall through to the empty preferences.
  }
  const parsed = tablePreferencesSchema.safeParse(value);
  return parsed.success ? parsed.data : tablePreferencesSchema.parse({});
}

/** Keep the saved order of known columns and append columns added since. */
export function mergeColumnOrder(saved: ColumnOrderState, available: ColumnOrderState): ColumnOrderState {
  const known = saved.filter(id => available.includes(id));
  return [...known, ...available.filter(id => !known.includes(id))];
}

/** Move `sourceId` to just before or after `targetId`. */
export function moveColumn(
  order: ColumnOrderState,
  sourceId: string,
  targetId: string,
  position: "before" | "after",
): ColumnOrderState {
  if (sourceId === targetId || !order.includes(sourceId) || !order.includes(targetId)) return order;
  const next = order.filter(id => id !== sourceId);
  next.splice(next.indexOf(targetId) + (position === "after" ? 1 : 0), 0, sourceId);
  return next;
}

export function loadTablePreferences(): TablePreferences {
  try {
    return parseTablePreferences(window.localStorage.getItem(tablePreferencesKey));
  } catch {
    return parseTablePreferences(null);
  }
}

/** Save preferences, or forget them with `null`. Browsing still works when storage is blocked. */
export function saveTablePreferences(preferences: TablePreferences | null): void {
  try {
    if (preferences) window.localStorage.setItem(tablePreferencesKey, JSON.stringify(preferences));
    else window.localStorage.removeItem(tablePreferencesKey);
  } catch {
    // Storage can be unavailable in private browsing.
  }
}
