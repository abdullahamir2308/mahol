"use client";

import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import {
  BULK_COLUMNS,
  bulkTemplateRows,
  chunkRows,
  CSV_MAX_BYTES,
  PLAN_ERROR_CODES,
  parseBulkCsv,
  toCsv,
  type BulkParseError,
  type BulkRawRow,
  type PlanErrorCode,
} from "@mahol/core";
import { Button } from "@mahol/ui";
import { CircleAlert, CircleCheck, Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { FormError } from "../../../_components/form-error";
import {
  createBulkPlansAction,
  validateBulkPlansAction,
  type BulkDryRun,
  type BulkRowReport,
} from "../../actions";

const BULK_CODES = [
  "invalid_row",
  "host_required",
  "host_invalid",
  "host_not_found",
  "city_unknown",
  "category_unknown",
  "duplicate_in_file",
] as const;
type BulkOnlyCode = (typeof BULK_CODES)[number];
const isBulkOnly = (code: string): code is BulkOnlyCode =>
  (BULK_CODES as readonly string[]).includes(code);
const isPlanCode = (code: string): code is PlanErrorCode =>
  (PLAN_ERROR_CODES as readonly string[]).includes(code);

// File names and the extra column are not words to translate: the column is ignored when the file is uploaded again.
const TEMPLATE_FILE = "mahol-plans-template.csv";
const PROBLEMS_FILE = "mahol-plans-problems.csv";
const PROBLEMS_COLUMN = "problems";

interface Checked {
  rows: BulkRawRow[];
  report: BulkDryRun;
  ignored: string[];
}

interface Outcome {
  createdCount: number;
  rows: BulkRowReport[];
}

/** A plain browser download of a text file (the template, the rows with problems). */
function download(filename: string, text: string) {
  // The byte order mark makes Excel read the file as UTF-8 (Urdu text stays intact).
  const blob = new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Bulk create: read the CSV here (a preview), ask the server to check every row (a dry run), then create
 * the valid ones. The server checks again before it creates anything, so this page is only a convenience.
 */
export function BulkUpload({ exampleStart }: { exampleStart: string }) {
  const t = useTranslations("admin.ambassador.bulk");
  const te = useTranslations("admin.errors");
  const tp = useTranslations("admin.planErrors");
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);

  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [parseError, setParseError] = useState<{
    error: BulkParseError;
    row?: number;
    columns?: string[];
  } | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const [creating, startCreate] = useTransition();

  function resetResults() {
    setParseError(null);
    setChecked(null);
    setOutcome(null);
    setError(null);
  }

  async function onFile(file: File | undefined) {
    resetResults();
    if (!file) return;
    if (file.size > CSV_MAX_BYTES) {
      setFileName(file.name);
      setText("");
      setParseError({ error: "too_large" });
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  }

  function check() {
    resetResults();
    const parsed = parseBulkCsv(text);
    if (!parsed.ok) {
      setParseError({
        error: parsed.error,
        ...(parsed.row !== undefined ? { row: parsed.row } : {}),
        ...(parsed.columns ? { columns: parsed.columns } : {}),
      });
      return;
    }
    startCheck(async () => {
      let result;
      try {
        result = await validateBulkPlansAction({ rows: parsed.rows });
      } catch {
        setError(te("network"));
        return;
      }
      if (result.ok)
        setChecked({ rows: parsed.rows, report: result, ignored: parsed.ignoredColumns });
      else setError(te(result.code));
    });
  }

  /**
   * Creates the rows that passed the dry run, 25 at a time (one server call per chunk, so no call can run
   * out of time halfway), and keeps what was created even if a later chunk fails: the answer then shows
   * which rows were not created and why, and uploading the same file again creates only those.
   */
  function create() {
    if (!checked) return;
    setError(null);
    startCreate(async () => {
      const ready = new Set(checked.report.rows.filter((r) => r.ok).map((r) => r.row));
      const chunks = chunkRows(checked.rows.filter((r) => ready.has(r.row)));
      const total = chunks.reduce((n, chunk) => n + chunk.length, 0);
      const answered = new Map<number, BulkRowReport>();
      let createdCount = 0;
      let sent = 0;
      let stopKey: string | null = null;
      for (const chunk of chunks) {
        setProgress({ done: sent, total });
        let result;
        try {
          result = await createBulkPlansAction({ rows: chunk });
        } catch {
          stopKey = "network";
          break;
        }
        if (!result.ok) {
          stopKey = result.code;
          break;
        }
        createdCount += result.createdCount;
        for (const line of result.rows) answered.set(line.row, line);
        sent += chunk.length;
        // Out of budget for today: the next chunks would fail the same way.
        if (
          result.rows.some(
            (l) => l.created && "errorKey" in l.created && l.created.errorKey === "rate_limited",
          )
        ) {
          stopKey = "rate_limited";
          break;
        }
      }
      const rows = checked.report.rows.map(
        (row): BulkRowReport =>
          answered.get(row.row) ??
          (row.ok ? { ...row, created: { errorKey: stopKey ?? "unknown" } } : row),
      );
      setProgress(null);
      setOutcome({ createdCount, rows });
      if (stopKey) setError(te(stopKey as "unknown"));
    });
  }

  function startOver() {
    resetResults();
    setProgress(null);
    setText("");
    setFileName(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const message = (code: string): string =>
    isBulkOnly(code) ? t(`errors.${code}`) : isPlanCode(code) ? tp(code) : te("unknown");

  const parseMessage = (p: NonNullable<typeof parseError>): string =>
    t(`parseErrors.${p.error}`, { row: p.row ?? 0, columns: (p.columns ?? []).join(", ") });

  // After a create, the rows shown are the server's final answer; before it, the dry run.
  const rows = outcome?.rows ?? checked?.report.rows ?? [];
  const problemRows = rows.filter((r) => !r.ok || (r.created && "errorKey" in r.created));
  const finished = outcome !== null;

  function downloadProblems() {
    if (!checked) return;
    const byRow = new Map(checked.rows.map((r) => [r.row, r]));
    const lines: string[][] = [[...BULK_COLUMNS, PROBLEMS_COLUMN]];
    for (const row of problemRows) {
      const source = byRow.get(row.row);
      if (!source) continue;
      const reasons = row.ok
        ? [row.created && "errorKey" in row.created ? te(row.created.errorKey as "unknown") : ""]
        : row.errors.map((e) => `${e.column}: ${message(e.code)}`);
      lines.push([...BULK_COLUMNS.map((column) => source.values[column]), reasons.join("; ")]);
    }
    download(PROBLEMS_FILE, toCsv(lines));
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="bulk-steps">
        <p id="bulk-steps" className="text-body">
          {t("steps")}
        </p>
        <div>
          <Button
            variant="secondary"
            startIcon={<Download className="size-5" />}
            onClick={() => download(TEMPLATE_FILE, toCsv(bulkTemplateRows(exampleStart)))}
          >
            {t("template")}
          </Button>
        </div>
        <details className="rounded-card border border-line bg-surface p-4">
          <summary className="cursor-pointer text-card-title">{t("columnsTitle")}</summary>
          <p className="mt-2 text-meta text-muted" dir="auto">
            {t("columnsHint")}
          </p>
        </details>
      </section>

      <section className="flex flex-col gap-4" aria-label={t("chooseFile")}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fileId} className="text-base font-medium">
            {t("chooseFile")}
          </label>
          <input
            ref={fileRef}
            id={fileId}
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={(event) => void onFile(event.target.files?.[0])}
            className="min-h-11 w-full rounded-input border border-muted bg-surface px-3 py-2 text-base file:me-3 file:rounded-pill file:border-0 file:bg-ink file:px-4 file:py-1.5 file:text-canvas"
          />
          {fileName ? <p className="text-meta text-muted">{fileName}</p> : null}
        </div>
        <TextareaField
          label={t("pasteLabel")}
          hint={t("orPaste")}
          rows={5}
          dir="ltr"
          value={text}
          onChange={(event) => {
            resetResults();
            setFileName(null);
            setText(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button onClick={check} loading={checking} disabled={text.trim() === "" || creating}>
            {checking ? t("checking") : t("check")}
          </Button>
          {(checked || outcome || text) && !checking ? (
            <Button variant="ghost" onClick={startOver} disabled={creating}>
              {t("startOver")}
            </Button>
          ) : null}
        </div>
      </section>

      {parseError ? (
        <div className="flex flex-col gap-1" data-testid="bulk-parse-error">
          <p className="text-card-title">{t("fileProblem")}</p>
          <FormError>{parseMessage(parseError)}</FormError>
        </div>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}

      {checked ? (
        <section
          className="flex flex-col gap-4"
          aria-labelledby="bulk-summary"
          data-testid="bulk-result"
        >
          <div className="flex flex-col gap-1">
            <p id="bulk-summary" className="text-heading" role="status" data-testid="bulk-summary">
              {finished
                ? outcome.createdCount > 0
                  ? t("created", { count: outcome.createdCount })
                  : t("createdNone")
                : t("summary", { ok: checked.report.okCount, bad: checked.report.errorCount })}
            </p>
            <p className="text-meta text-muted">{t("rowsRead", { count: checked.rows.length })}</p>
            {checked.ignored.length > 0 ? (
              <p className="text-meta text-muted">
                {t("ignoredColumns", { columns: checked.ignored.join(", ") })}
              </p>
            ) : null}
          </div>

          <ul className="flex flex-col gap-2" data-testid="bulk-rows">
            {rows.map((row) => {
              const failedCreate = row.ok && row.created && "errorKey" in row.created;
              const createdOk = row.ok && row.created && "planId" in row.created;
              return (
                <li
                  key={row.row}
                  data-row={row.row}
                  data-ok={row.ok && !failedCreate ? "true" : "false"}
                  className="flex flex-col gap-1 rounded-card border border-line bg-surface p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-card-title">{t("row", { row: row.row })}</span>
                    <span className="inline-flex items-center gap-1 text-meta font-medium">
                      {row.ok && !failedCreate ? (
                        <CircleCheck aria-hidden="true" className="size-4" />
                      ) : (
                        <CircleAlert aria-hidden="true" className="size-4 text-accent-text" />
                      )}
                      {createdOk
                        ? t("rowCreated")
                        : failedCreate
                          ? t("rowNotCreated")
                          : row.ok
                            ? t("rowReady")
                            : t("rowProblem")}
                    </span>
                  </div>
                  {row.ok ? (
                    <p className="text-meta text-muted">
                      {[
                        row.title,
                        row.host ??
                          (row.hostPrivateLast4 !== null
                            ? t("hiddenHost", { last4: row.hostPrivateLast4 })
                            : row.hostPrivateEmail !== null
                              ? t("hiddenHostEmail", {
                                  email: `\u2066${row.hostPrivateEmail}\u2069`,
                                })
                              : null),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {failedCreate && row.created && "errorKey" in row.created ? (
                    <p className="text-meta text-accent-text">
                      {te(row.created.errorKey as "unknown")}
                    </p>
                  ) : null}
                  {!row.ok ? (
                    <ul className="flex flex-col gap-0.5">
                      {row.errors.map((e) => (
                        <li key={`${e.column}-${e.code}`} className="text-meta">
                          <span className="font-medium" dir="ltr">
                            {e.column === "row"
                              ? t("row", { row: row.row })
                              : t("column", { column: e.column })}
                          </span>
                          {": "}
                          {message(e.code)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap gap-2">
            {!finished && checked.report.okCount > 0 ? (
              <Button onClick={create} loading={creating} size="lg">
                {creating ? t("creating") : t("createButton", { count: checked.report.okCount })}
              </Button>
            ) : null}
            {creating && progress ? (
              <p
                className="self-center text-meta text-muted"
                role="status"
                data-testid="bulk-progress"
              >
                {t("creatingProgress", progress)}
              </p>
            ) : null}
            {problemRows.length > 0 ? (
              <Button
                variant="secondary"
                startIcon={<Download className="size-5" />}
                onClick={downloadProblems}
              >
                {t("downloadErrors")}
              </Button>
            ) : null}
          </div>
          {!finished && checked.report.okCount === 0 ? (
            <p className="text-meta text-muted">{t("nothingToCreate")}</p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
