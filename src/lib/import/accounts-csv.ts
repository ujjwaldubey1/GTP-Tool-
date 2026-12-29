import { CsvError, parseCsv, type CsvRecord } from "../csv";
import type { Repository, Run } from "../db";
import { CSV_COLUMNS, LIMITS, type RunKind } from "../domain/constants";

export type RowOutcome = "created" | "duplicate" | "suppressed" | "rejected";

export type RowReport = {
  row: number;
  website: string;
  outcome: RowOutcome;
  reason: string;
  accountId: number | null;
};

export type ImportReport = {
  run: Run;
  error: string | null;
  rows: RowReport[];
};

function readHeader(records: CsvRecord[]): Map<string, number> {
  const header = records[0];
  if (!header) throw new CsvError("CSV is empty");
  const names = header.cells.map((c) => c.trim().toLowerCase());
  const missing = CSV_COLUMNS.filter((c) => !names.includes(c));
  if (missing.length) throw new CsvError(`missing columns: ${missing.join(", ")}`);
  const unknown = names.filter((n) => !(CSV_COLUMNS as readonly string[]).includes(n));
  if (unknown.length) throw new CsvError(`unknown columns: ${unknown.join(", ")}`);
  if (new Set(names).size !== names.length) throw new CsvError("duplicate columns in header");
  return new Map(names.map((n, i) => [n, i]));
}

export function importAccountsCsv(
  repo: Repository,
  text: string,
  options: { actor: string; fileName?: string; kind?: RunKind },
): ImportReport {
  const run = repo.startRun(options.kind ?? "csv_import", { actor: options.actor }, {
    fileName: options.fileName ?? null,
  });
  const ctx = { actor: options.actor, runId: run.id };
  const counts = { createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 };
  const rows: RowReport[] = [];

  let records: CsvRecord[];
  let columns: Map<string, number>;
  try {
    if (Buffer.byteLength(text, "utf8") > LIMITS.csvMaxBytes) {
      throw new CsvError(`CSV is larger than ${LIMITS.csvMaxBytes} bytes`);
    }
    records = parseCsv(text);
    columns = readHeader(records);
    if (records.length === 1) throw new CsvError("CSV has no data rows");
    if (records.length - 1 > LIMITS.csvMaxRows) {
      throw new CsvError(`CSV has more than ${LIMITS.csvMaxRows} rows`);
    }
  } catch (error) {
    if (!(error instanceof CsvError)) {
      repo.logFailure(ctx, "run", "import.csv", error);
      repo.finishRun({ id: run.id, status: "failed", ...counts }, ctx);
      throw error;
    }
    const failed = repo.finishRun(
      { id: run.id, status: "failed", ...counts, error: error.message.slice(0, 500) },
      ctx,
    );
    return { run: failed, error: error.message, rows };
  }

  try {
    for (const record of records.slice(1)) {
      const get = (name: (typeof CSV_COLUMNS)[number]) => record.cells[columns.get(name)!] ?? "";
      const website = get("website").trim();
      const meta = { row: record.row };

      if (record.cells.length !== CSV_COLUMNS.length && !repo.isDomainSuppressed(website)) {
        const reason = `expected ${CSV_COLUMNS.length} columns, found ${record.cells.length}`;
        repo.recordRejection("account", "account.create", reason, ctx, { ...meta, domain: website });
        counts.rejectedCount++;
        rows.push({ row: record.row, website, outcome: "rejected", reason, accountId: null });
        continue;
      }

      let report: RowReport;
      try {
        const result = repo.createAccount(
          {
            name: get("name"),
            website,
            segment: get("segment"),
            sourceUrl: get("source_url"),
            sourceDate: get("source_date"),
          },
          ctx,
          meta,
        );
        report = {
          row: record.row,
          website,
          outcome: result.outcome as RowOutcome,
          reason: result.reason,
          accountId: result.record?.id ?? null,
        };
      } catch {
        // createAccount already wrote the failure event.
        report = { row: record.row, website, outcome: "rejected", reason: "write failed; see event log", accountId: null };
      }
      counts[`${report.outcome}Count`]++;
      rows.push(report);
    }
  } catch (error) {
    repo.finishRun({ id: run.id, status: "failed", ...counts }, ctx);
    throw error;
  }

  return { run: repo.finishRun({ id: run.id, status: "completed", ...counts }, ctx), error: null, rows };
}
