export type CsvRecord = { row: number; cells: string[] };

export class CsvError extends Error {}

/** RFC 4180 parser. `row` is the 1-based record number, header included. */
export function parseCsv(text: string): CsvRecord[] {
  const input = text.replace(/^\uFEFF/, "");
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  let row = 1;

  const endCell = () => {
    cells.push(cell);
    cell = "";
    closed = false;
  };
  const endRecord = () => {
    endCell();
    if (!(cells.length === 1 && cells[0].trim() === "")) records.push({ row, cells });
    cells = [];
    row++;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === ",") endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      endRecord();
    } else if (closed) {
      if (ch !== " " && ch !== "\t") throw new CsvError(`row ${row}: unexpected text after closing quote`);
    } else if (ch === '"') {
      if (cell.trim() !== "") throw new CsvError(`row ${row}: unexpected quote`);
      cell = "";
      quoted = true;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new CsvError(`row ${row}: unterminated quoted field`);
  if (cell !== "" || cells.length > 0 || closed) endRecord();
  return records;
}

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  // Neutralize spreadsheet formulas in exported prospect data.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv<T extends Record<string, unknown>>(columns: (keyof T & string)[], rows: T[]): string {
  const lines = [columns.join(","), ...rows.map((r) => columns.map((c) => escapeCell(r[c])).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}
