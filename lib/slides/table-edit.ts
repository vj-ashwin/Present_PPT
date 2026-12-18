export interface SlideTable {
  headers: string[];
  rows?: string[][];
}

export const MAX_TABLE_COLUMNS = 6;
export const MAX_TABLE_ROWS = 12;
const MAX_HEADER_LENGTH = 100;
const MAX_CELL_LENGTH = 200;

function normalizedRows(table: SlideTable): string[][] {
  return (table.rows ?? []).map((row) =>
    table.headers.map((_, index) => row[index] ?? ""),
  );
}

export function setTableHeader(table: SlideTable, column: number, value: string): SlideTable {
  const headers = table.headers.map((header, index) => (index === column ? value.slice(0, MAX_HEADER_LENGTH) : header));
  return { ...table, headers, rows: normalizedRows({ ...table, headers }) };
}

export function setTableCell(
  table: SlideTable,
  row: number,
  column: number,
  value: string,
): SlideTable {
  const rows = normalizedRows(table).map((cells, rowIndex) =>
    rowIndex === row ? cells.map((cell, index) => (index === column ? value.slice(0, MAX_CELL_LENGTH) : cell)) : cells,
  );
  return { ...table, rows };
}

export function addTableRow(table: SlideTable): SlideTable {
  const rows = normalizedRows(table);
  if (rows.length >= MAX_TABLE_ROWS) return table;
  return { ...table, rows: [...rows, table.headers.map(() => "")] };
}

export function removeTableRow(table: SlideTable): SlideTable {
  const rows = normalizedRows(table);
  if (rows.length === 0) return table;
  return { ...table, rows: rows.slice(0, -1) };
}

export function addTableColumn(table: SlideTable): SlideTable {
  if (table.headers.length >= MAX_TABLE_COLUMNS) return table;
  const headers = [...table.headers, `Column ${table.headers.length + 1}`];
  return {
    headers,
    rows: normalizedRows(table).map((row) => [...row, ""]),
  };
}

/** A table keeps at least one column. */
export function removeTableColumn(table: SlideTable): SlideTable {
  if (table.headers.length <= 1) return table;
  return {
    headers: table.headers.slice(0, -1),
    rows: normalizedRows(table).map((row) => row.slice(0, -1)),
  };
}
