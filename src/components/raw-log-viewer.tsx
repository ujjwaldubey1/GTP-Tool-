"use client";

import type { ProviderRawLog } from "@/lib/db";

export function RawLogViewer({ log }: { log: ProviderRawLog }) {
  return (
    <details className="rounded-md border bg-background/60 text-xs">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-muted-foreground select-none hover:text-foreground">
        <span className="font-mono text-foreground">#{log.id}</span>
        <span>{log.provider}</span>
        <span className="font-mono">{log.endpoint}</span>
        <span>{log.operation}</span>
        <span>HTTP {log.httpStatus ?? "none"}</span>
        <span className="ml-auto font-mono text-[11px]">run #{log.runId} · {log.createdAt.slice(0, 19).replace("T", " ")}Z</span>
      </summary>
      <div className="grid gap-2 border-t p-3">
        <p className="text-[11px] text-muted-foreground">Request</p>
        <pre className="max-h-40 overflow-auto rounded bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
          {JSON.stringify(log.requestSummary, null, 2)}
        </pre>
        <p className="text-[11px] text-muted-foreground">Response</p>
        <pre className="max-h-80 overflow-auto rounded bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
          {JSON.stringify(log.response, null, 2)}
        </pre>
      </div>
    </details>
  );
}
