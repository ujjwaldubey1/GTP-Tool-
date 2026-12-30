"use client";

import { useMemo, useState } from "react";
import { CheckIcon, CircleAlertIcon, GitCompareIcon, RefreshCwIcon } from "lucide-react";
import { saveBrainFileAction, syncSuppressionAction, validateBrainFileAction } from "@/app/actions";
import { Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { diffLines } from "@/lib/brain/diff";
import type { BrainFileName } from "@/lib/brain/files";
import type { BrainFileView } from "@/lib/brain/loader";
import { cn } from "@/lib/utils";

type Draft = { content: string; base: string; baseHash: string };

export function BrainEditor({ files }: { files: BrainFileView[] }) {
  const [active, setActive] = useState<BrainFileName>(files[0].filename);
  const [drafts, setDrafts] = useState<Partial<Record<BrainFileName, Draft>>>({});
  const [preview, setPreview] = useState<{ errors: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const file = files.find((f) => f.filename === active)!;
  const draft = drafts[active];
  const content = draft?.content ?? file.content;
  const dirty = !!draft && draft.content !== draft.base;
  const diff = useMemo(() => (preview && draft ? diffLines(draft.base, draft.content) : []), [preview, draft]);
  const added = diff.filter((l) => l.kind === "added").length;
  const removed = diff.filter((l) => l.kind === "removed").length;

  function select(name: BrainFileName) {
    setActive(name);
    setPreview(null);
    setMessage(null);
  }

  function edit(next: string) {
    setDrafts((d) => ({ ...d, [active]: { content: next, base: d[active]?.base ?? file.content, baseHash: d[active]?.baseHash ?? file.hash } }));
    setMessage(null);
  }

  function discard() {
    setDrafts((d) => ({ ...d, [active]: undefined }));
    setPreview(null);
  }

  async function guarded(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setBusy(false);
    }
  }

  const openPreview = () => guarded(async () => setPreview({ errors: await validateBrainFileAction(active, content) }));

  const save = () =>
    guarded(async () => {
      if (!draft) return;
      const result = await saveBrainFileAction(active, draft.content, draft.baseHash);
      if (!result.ok) {
        setPreview({ errors: result.errors });
        return;
      }
      discard();
      setMessage({ ok: true, text: `Saved gtm-brain/${active}.` });
    });

  const sync = () =>
    guarded(async () => {
      const result = await syncSuppressionAction();
      setMessage(result.ok ? { ok: true, text: `Suppression synced: ${result.added} added, ${result.existing} already present.` } : { ok: false, text: result.error });
    });

  return (
    <div className="grid items-start gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
      <Panel title="gtm-brain">
        <ul className="grid gap-0.5 p-1.5">
          {files.map((f) => {
            const d = drafts[f.filename];
            return (
              <li key={f.filename}>
                <button
                  type="button"
                  onClick={() => select(f.filename)}
                  aria-current={f.filename === active ? "true" : undefined}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-xs hover:bg-muted", f.filename === active && "bg-muted")}
                >
                  {f.errors.length ? <CircleAlertIcon className="size-3.5 text-red-300" aria-label="invalid" /> : <CheckIcon className="size-3.5 text-emerald-300" aria-label="valid" />}
                  <span className="flex-1">{f.filename}</span>
                  {d && d.content !== d.base && <span className="size-1.5 rounded-full bg-amber-400" aria-label="unsaved changes" />}
                </button>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel
        title={`gtm-brain/${active}`}
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className={cn("text-[11px]", file.errors.length ? "text-red-300" : "text-emerald-300")}>{file.errors.length ? "Invalid on disk" : "Valid"}</span>
            {active === "suppression.md" && !preview && (
              <Button size="xs" variant="outline" disabled={busy || dirty} onClick={sync}>
                <RefreshCwIcon />
                Sync suppression
              </Button>
            )}
            {dirty && (
              <Button size="xs" variant="ghost" disabled={busy} onClick={discard}>
                Discard
              </Button>
            )}
            {preview ? (
              <>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => setPreview(null)}>
                  Back to editor
                </Button>
                <Button size="xs" disabled={busy || preview.errors.length > 0} onClick={save}>
                  Save Changes
                </Button>
              </>
            ) : (
              <Button size="xs" disabled={busy || !dirty} onClick={openPreview}>
                <GitCompareIcon />
                Preview Diff
              </Button>
            )}
          </div>
        }
      >
        {message && (
          <p role="status" className={cn("border-b px-4 py-2 text-xs", message.ok ? "text-emerald-300" : "text-red-300")}>
            {message.text}
          </p>
        )}
        {(preview ? preview.errors : file.errors).length > 0 && (
          <ul role="alert" className="grid gap-0.5 border-b bg-red-500/10 px-4 py-2 font-mono text-[11px] text-red-200">
            {(preview ? preview.errors : file.errors).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {preview ? (
          <div>
            <p className="border-b px-4 py-2 text-xs text-muted-foreground">
              <span className="text-emerald-300">+{added}</span> <span className="text-red-300">−{removed}</span> lines. Nothing is written until you click Save Changes.
            </p>
            <pre aria-label="Diff preview" className="max-h-[70vh] overflow-auto py-2 font-mono text-xs leading-5">
              {diff.map((line, i) => (
                <div
                  key={i}
                  className={cn(
                    "flex gap-2 px-4",
                    line.kind === "added" && "bg-emerald-500/15 text-emerald-200",
                    line.kind === "removed" && "bg-red-500/15 text-red-200",
                    line.kind === "same" && "text-muted-foreground",
                  )}
                >
                  <span className="w-2 shrink-0 select-none">{line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}</span>
                  <span className="min-w-0 whitespace-pre-wrap break-words">{line.text}</span>
                </div>
              ))}
            </pre>
          </div>
        ) : (
          <textarea
            aria-label={`Edit ${active}`}
            value={content}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                if (dirty) void openPreview();
              }
            }}
            spellCheck={false}
            maxLength={20000}
            className="block h-[70vh] w-full resize-y bg-transparent p-4 font-mono text-xs leading-5 outline-none"
          />
        )}
      </Panel>
    </div>
  );
}
