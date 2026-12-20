import { describe, expect, it } from "vitest";
import { csvCell, parseCsv, toCsv } from "./csv";

function cells(text: string) {
  const parsed = parseCsv(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.records.map((r) => r.cells);
}

describe("parseCsv", () => {
  it("reads plain rows, with CRLF, LF and a final newline or none", () => {
    expect(cells("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(cells("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles quotes, doubled quotes, commas and newlines inside quotes", () => {
    expect(cells('t,d\n"Hello, world","She said ""hi"""\n"two\nlines",x')).toEqual([
      ["t", "d"],
      ["Hello, world", 'She said "hi"'],
      ["two\nlines", "x"],
    ]);
  });

  it("strips a BOM", () => {
    expect(cells("\uFEFFhost,city\n1,2")[0]).toEqual(["host", "city"]);
  });

  it("detects ; and tab separators (Excel in some locales)", () => {
    expect(cells("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(cells("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    const parsed = parseCsv("a;b\n1;2");
    expect(parsed.ok && parsed.delimiter).toBe(";");
  });

  it("does not take a comma inside quotes for the separator", () => {
    expect(cells('"a,b,c";d\n1;2')).toEqual([
      ["a,b,c", "d"],
      ["1", "2"],
    ]);
  });

  it("skips blank lines but keeps spreadsheet row numbers", () => {
    const parsed = parseCsv("a,b\n\n1,2\n,\n3,4");
    expect(parsed.ok && parsed.records.map((r) => r.row)).toEqual([1, 3, 5]);
  });

  it("keeps empty cells and a quoted empty cell", () => {
    expect(cells('a,b,c\n,"",x')).toEqual([
      ["a", "b", "c"],
      ["", "", "x"],
    ]);
  });

  it("counts a multi-line quoted cell as one row", () => {
    const parsed = parseCsv('a,b\n"x\ny",1\n2,3');
    expect(parsed.ok && parsed.records.map((r) => r.row)).toEqual([1, 2, 3]);
  });

  it("reports an unterminated quote", () => {
    expect(parseCsv('a,b\n"oops,1')).toEqual({ ok: false, error: "unterminated_quote" });
  });

  it("returns no records for empty text", () => {
    expect(cells("")).toEqual([]);
    expect(cells("\n\n")).toEqual([]);
  });

  it("treats a quote in the middle of a cell as text", () => {
    expect(cells('a,b\n5" pipe,x')).toEqual([
      ["a", "b"],
      ['5" pipe', "x"],
    ]);
  });
});

describe("csvCell and toCsv", () => {
  it("quotes only when needed and doubles quotes", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "x"')).toBe('"say ""x"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });

  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-cmd")).toBe("'-cmd");
    // Phone numbers and signed numbers are left alone, so a template or an error report can be uploaded again.
    expect(csvCell("+923001234567")).toBe("+923001234567");
    expect(csvCell("-5")).toBe("-5");
  });

  it("round-trips through parseCsv", () => {
    const rows = [
      ["a", "b"],
      ['x "y"', "two\nlines, and a comma"],
    ];
    expect(cells(toCsv(rows))).toEqual(rows);
  });
});
