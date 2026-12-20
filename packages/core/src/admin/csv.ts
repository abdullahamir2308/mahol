/**
 * A small CSV reader for the ambassador bulk tool. No dependency: spreadsheets export plain RFC 4180
 * text (quotes, doubled quotes, newlines inside quotes), sometimes with a BOM or `;` as the separator
 * (Excel in some locales). Pure; runs in the browser for the preview and again on the server.
 */

export const CSV_MAX_BYTES = 512 * 1024;
export const CSV_MAX_ROWS = 200;
export const CSV_MAX_FIELD_CHARS = 4000;

export interface CsvRecord {
  /** The row as a spreadsheet numbers it: the header is row 1, the first data row is row 2. */
  row: number;
  cells: string[];
}

export type CsvParse =
  | { ok: true; records: CsvRecord[]; delimiter: "," | ";" | "\t" }
  | { ok: false; error: "unterminated_quote" };

const DELIMITERS = [",", ";", "\t"] as const;

/** The separator used by the first line: the one that appears most outside quotes (comma on a tie). */
function detectDelimiter(text: string): "," | ";" | "\t" {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  let best: "," | ";" | "\t" = ",";
  for (const d of DELIMITERS) if ((counts[d] ?? 0) > (counts[best] ?? 0)) best = d;
  return best;
}

/** Splits CSV text into records. Rows with no content at all are dropped but still counted in `row`. */
export function parseCsv(input: string): CsvParse {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);
  const records: CsvRecord[] = [];

  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let wasQuoted = false;
  let row = 1;

  const endField = () => {
    cells.push(field);
    field = "";
    wasQuoted = false;
  };
  const endRecord = () => {
    endField();
    if (cells.some((cell) => cell.trim() !== "")) records.push({ row, cells });
    cells = [];
    row += 1;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "" && !wasQuoted) {
      inQuotes = true;
      wasQuoted = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      endRecord();
    } else {
      field += ch;
    }
  }
  if (inQuotes) return { ok: false, error: "unterminated_quote" };
  if (field !== "" || cells.length > 0 || wasQuoted) endRecord();
  return { ok: true, records, delimiter };
}

/** Quotes a value for CSV output (used for the template and the error report). */
export function csvCell(value: string): string {
  // A leading = or @ (or a + or - that is not just a signed number or phone number) would run as a
  // formula in a spreadsheet: prefix it with a quote.
  const formula =
    /^[=@\t\r]/.test(value) || (/^[+-]/.test(value) && !/^[+-]\d[\d\s-]*$/.test(value));
  const safe = formula ? `'${value}` : value;
  return /[",\r\n;]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
