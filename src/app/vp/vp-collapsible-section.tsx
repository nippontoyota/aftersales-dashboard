"use client";

import { useState, type ReactNode } from "react";

/**
 * Same click-to-expand shape as @/components/collapsible-card, but the
 * content stays mounted and is only CSS-hidden when collapsed (that shared
 * component unmounts its children entirely on close). Needed specifically
 * for the Overview page's full grid (2026-09-25): it's collapsed by
 * default now that the KPI cards summarise the same numbers above it, but
 * "Export to PDF" (window.print()) must still be able to print it — a
 * `display:none` element can be forced visible for print with the
 * `print:block` override below, an unmounted one can't.
 */
export function VpCollapsibleSection({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Clipped (overflow-hidden) only while the height transition is running —
  // that's what the grid-rows trick needs — then switched to overflow-visible
  // once settled, so a `position: sticky` header inside (e.g. the Revenue
  // Stream Grid's) can pin against the page again instead of its now-removed
  // containing block. Closing re-clips immediately, synchronously with
  // `open`, so content doesn't spill out while it collapses.
  const [settled, setSettled] = useState(defaultOpen);

  function toggle() {
    setOpen((o) => {
      const next = !o;
      if (!next) setSettled(false);
      return next;
    });
  }

  return (
    <div className="overflow-clip rounded-2xl border border-border-subtle bg-surface">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="print:hidden flex w-full items-center justify-between gap-2 px-5 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-inset"
      >
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{title}</span>
          {subtitle ? <span className="text-[11px] font-normal normal-case text-fg-faint">{subtitle}</span> : null}
        </span>
        <svg
          className={`h-4 w-4 shrink-0 text-fg-faint transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {/* 0fr→1fr grid-template-rows is what animates height without ever
       * measuring content — the standard CSS-only trick for "auto height"
       * transitions. print:!grid-rows-[1fr] forces it open for Export to
       * PDF regardless of the on-screen open/closed state. */}
      <div
        className={`grid transition-[grid-template-rows] duration-300 ease-in-out print:!grid-rows-[1fr] print:border-t print:border-border-subtle ${
          open ? "grid-rows-[1fr] border-t border-border-subtle" : "grid-rows-[0fr]"
        }`}
        onTransitionEnd={(e) => {
          if (e.propertyName === "grid-template-rows" && open) setSettled(true);
        }}
      >
        <div className={`${settled ? "overflow-visible" : "overflow-hidden"} print:overflow-visible`}>{children}</div>
      </div>
    </div>
  );
}
