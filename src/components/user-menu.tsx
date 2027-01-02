"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function UserMenu({ name, email }: { name: string; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <span className="hidden max-w-[9rem] truncate text-xs text-muted-foreground sm:inline" title={email}>
        {name}
      </span>
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void signOut()}>
        Sign Out
      </Button>
    </div>
  );
}
