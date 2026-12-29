"use client";

import { useRef, useState, useTransition } from "react";
import { UploadIcon } from "lucide-react";
import { importCsvAction } from "@/app/actions";
import { EmptyState, OutcomeBadge, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { CSV_COLUMNS, LIMITS } from "@/lib/domain/constants";
import type { ImportReport } from "@/lib/import/accounts-csv";

export function ImportPanel() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReport(null);
    if (file.size > LIMITS.csvMaxBytes) {
      setError("CSV file is larger than 1 MB.");
      return;
    }
    const formData = new FormData();
    formData.set("file", file);
    startTransition(async () => {
      try {
        const result = await importCsvAction(formData);
        if (result.ok) {
          setReport(result.report);
          setError(result.report.error);
        } else {
          setError(result.error);
        }
      } catch {
        setError("Upload failed. Check that the local server is running.");
      }
    });
  }

  return (
    <Panel
      title="Import accounts"
      action={
        <>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file"
            tabIndex={-1}
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button size="sm" disabled={pending} onClick={() => inputRef.current?.click()}>
            <UploadIcon />
            {pending ? "Importing…" : "Upload CSV"}
          </Button>
        </>
      }
    >
      <p className="border-b px-4 py-2 font-mono text-[11px] text-muted-foreground">{CSV_COLUMNS.join(",")}</p>
      {error && (
        <p role="alert" className="px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {!report && !error && (
        <EmptyState
          title="No import yet"
          hint={`Upload a CSV with up to ${LIMITS.csvMaxRows} rows. Each row is checked against suppression, validated, then deduplicated.`}
        />
      )}
      {report && !report.error && (
        <div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
            <span>Run #{report.run.id}</span>
            <span>{report.run.createdCount} created</span>
            <span>{report.run.duplicateCount} duplicate</span>
            <span>{report.run.suppressedCount} suppressed</span>
            <span>{report.run.rejectedCount} rejected</span>
          </div>
          <ul className="max-h-72 divide-y overflow-y-auto">
            {report.rows.map((row) => (
              <li key={row.row} className="grid grid-cols-[3rem_5.5rem_1fr] items-start gap-2 px-4 py-2 text-xs">
                <span className="font-mono text-muted-foreground">#{row.row}</span>
                <span>
                  <OutcomeBadge outcome={row.outcome} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{row.website || "(blank website)"}</span>
                  <span className="block text-muted-foreground">{row.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
