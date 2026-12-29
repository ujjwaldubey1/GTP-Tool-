import { cn } from "@/lib/utils";

const TONES: Record<string, string> = {
  created: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  completed: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  updated: "bg-sky-500/10 text-sky-300 ring-sky-500/20",
  started: "bg-zinc-500/10 text-zinc-300 ring-zinc-500/20",
  duplicate: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  held: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  suppressed: "bg-violet-500/10 text-violet-300 ring-violet-500/20",
  rejected: "bg-orange-500/10 text-orange-300 ring-orange-500/20",
  failed: "bg-red-500/15 text-red-300 ring-red-500/30",
};

export function OutcomeBadge({ outcome }: { outcome: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium ring-1 ring-inset",
        TONES[outcome] ?? TONES.started,
      )}
    >
      {outcome}
    </span>
  );
}

export function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-lg border bg-card", className)}>
      <header className="flex min-h-11 items-center justify-between gap-3 border-b px-4 py-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
