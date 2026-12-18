import { describe, expect, it } from "vitest";
import {
  type SlideTable,
  addTableColumn,
  addTableRow,
  removeTableColumn,
  removeTableRow,
  setTableCell,
  setTableHeader,
} from "@/lib/slides/table-edit";

const table = { headers: ["A", "B"], rows: [["1", "2"], ["3"]] };

describe("table editing", () => {
  it("edits headers and cells, padding short rows", () => {
    expect(setTableHeader(table, 1, "Z").headers).toEqual(["A", "Z"]);
    expect(setTableCell(table, 1, 1, "x").rows).toEqual([["1", "2"], ["3", "x"]]);
  });

  it("adds and removes rows within limits", () => {
    expect(addTableRow(table).rows).toHaveLength(3);
    expect(removeTableRow(table).rows).toEqual([["1", "2"]]);
    let big: SlideTable = { headers: ["A"], rows: [] };
    for (let i = 0; i < 20; i += 1) big = addTableRow(big);
    expect(big.rows).toHaveLength(12);
  });

  it("adds and removes columns, keeping one", () => {
    expect(addTableColumn(table).headers).toEqual(["A", "B", "Column 3"]);
    expect(addTableColumn(table).rows?.[0]).toEqual(["1", "2", ""]);
    expect(removeTableColumn(table).rows).toEqual([["1"], ["3"]]);
    expect(removeTableColumn({ headers: ["A"], rows: [["1"]] }).headers).toEqual(["A"]);
    let wide: SlideTable = table;
    for (let i = 0; i < 10; i += 1) wide = addTableColumn(wide);
    expect(wide.headers).toHaveLength(6);
  });
});
