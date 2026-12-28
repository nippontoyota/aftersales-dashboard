"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

/** Standings only move when a branch uploads its labour sales, so a slow
 * poll is plenty. Visible tabs only, and this page only — an app-wide 30s
 * poll is what blew the Vercel CPU budget before (see auto-refresh.tsx). */
const POLL_MS = 5 * 60 * 1000;

export function LiveRefresh({ checkedAt }: { checkedAt: string }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [router]);

  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-fg-subtle">Checked at {checkedAt}</span>
      <button
        type="button"
        disabled={refreshing}
        onClick={() => startRefresh(() => router.refresh())}
        className="h-8 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
      >
        {refreshing ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
