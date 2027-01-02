"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { switchWorkspaceAction } from "@/app/actions";
import { Button } from "@/components/ui/button";

type WorkspaceOption = { id: string; name: string; productName: string };

export function WorkspaceSwitcher({ workspaces, activeId }: { workspaces: WorkspaceOption[]; activeId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onChange(id: string) {
    if (id === "__new") {
      router.push("/onboarding?new=1");
      return;
    }
    if (id === activeId || busy) return;
    setBusy(true);
    try {
      await switchWorkspaceAction(id);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      <label className="sr-only" htmlFor="workspace-switcher">
        Workspace
      </label>
      <select
        id="workspace-switcher"
        aria-label="Workspace"
        disabled={busy}
        value={activeId}
        onChange={(e) => void onChange(e.target.value)}
        className="h-7 max-w-[11rem] rounded-md border bg-background px-1.5 text-xs text-foreground"
      >
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
        <option value="__new">+ New Workspace</option>
      </select>
      <Button variant="ghost" size="sm" className="hidden h-7 px-2 text-xs sm:inline-flex" onClick={() => router.push("/onboarding?new=1")}>
        New
      </Button>
    </div>
  );
}
