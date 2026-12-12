"use client";

import { useState } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { ThemeToggle } from "@/components/theme-toggle";
import { VpNav, type VpNavKey } from "./vp-nav";

/**
 * The VP's own shell — a collapsible nav rail (same idiom as
 * @/components/app-shell.tsx, built from the same reference video) plus a
 * thin top strip (identity + theme toggle). Went bare (no nav at all) on
 * 2026-09-26 when everything lived on one page; reinstated 2026-12-08 once
 * the page split into its own routes (Overview, Revenue Per Vehicle,
 * Incentive Slab Targets, TKM Targets Monthly/Quarterly) and needed real
 * navigation between them instead of one long scroll.
 */
export function VpShell({ identity, current, children }: { identity: string; current: VpNavKey; children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-fg">
      <AutoRefresh />
      <VpNav current={current} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 print:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="rounded-md p-1.5 text-fg-subtle hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h14" strokeLinecap="round" />
              </svg>
            </button>
            <span className="text-sm font-semibold text-fg lg:hidden">Nippon Toyota</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-fg-faint sm:inline">{identity}</span>
            <ThemeToggle />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
