import { describe, expect, test } from "bun:test";
import { mergeColumnOrder, moveColumn, parseTablePreferences } from "../src/table-preferences.js";

const empty = { columnOrder: [], columnSizing: {}, columnVisibility: {} };

describe("table preferences", () => {
  test("reads the stored column layout", () => {
    const stored = { columnOrder: ["model"], columnSizing: { model: 320 }, columnVisibility: { tiers: false } };
    expect(parseTablePreferences(JSON.stringify(stored))).toEqual(stored);
  });

  test("treats missing or unreadable storage as unset, field by field", () => {
    for (const raw of [null, "", "not json", "null", "[1]"]) {
      expect(parseTablePreferences(raw)).toEqual(empty);
    }
    expect(parseTablePreferences(JSON.stringify({ columnOrder: ["model"], columnSizing: { model: -1 } })))
      .toEqual({ ...empty, columnOrder: ["model"] });
  });

  test("keeps the saved order, drops unknown columns and appends new ones", () => {
    expect(mergeColumnOrder(["status", "removed", "model"], ["model", "status", "tiers"]))
      .toEqual(["status", "model", "tiers"]);
  });

  test("moves a column before or after another", () => {
    const order = ["a", "b", "c", "d"];
    expect(moveColumn(order, "a", "c", "after")).toEqual(["b", "c", "a", "d"]);
    expect(moveColumn(order, "d", "b", "before")).toEqual(["a", "d", "b", "c"]);
    expect(moveColumn(order, "a", "a", "after")).toBe(order);
    expect(moveColumn(order, "a", "missing", "after")).toBe(order);
  });
});
