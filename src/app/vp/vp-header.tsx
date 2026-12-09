import Link from "next/link";
import { DateSelect } from "../dashboard/date-select";
import { PrintButton } from "./print-button";
import { RaiseQueryButton } from "./flag-composer";

/**
 * The executive header every /vp page shares — a title block over a thin
 * accent rule, with the date control and the always-present "Raise a query"
 * / "Export to PDF" actions on the right. Distinct from the rest of the
 * dashboard's page headers on purpose (this is the VP's own view).
 */
export function VpHeader({
  title,
  eyebrow,
  subtitle,
  dates,
  date,
  basePath,
  dateExtraParams,
  flagHref,
  showPrint = false,
  downloadHref,
  asOfLabel,
  backHref,
  backLabel,
  children,
}: {
  title: string;
  eyebrow: string;
  subtitle?: string;
  dates?: string[];
  date?: string;
  basePath?: string;
  dateExtraParams?: Record<string, string>;
  flagHref: string;
  showPrint?: boolean;
  /** When set, shows a "Download Excel" link to the daily Revenue Stream workbook for this date — the same file HQ/branches download (2026-10-23). */
  downloadHref?: string;
  asOfLabel?: string;
  /** A "← …" link above the eyebrow — e.g. back to Regions from a branch. */
  backHref?: string;
  backLabel?: string;
  /** Extra controls (a branch picker, a metric select) placed before the actions. */
  children?: React.ReactNode;
}) {
  return (
    <header className="border-b border-border-subtle pb-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {backHref ? (
            <Link
              href={backHref}
              className="mb-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-fg-subtle hover:text-accent-text print:hidden"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M10 3 5 8l5 5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {backLabel ?? "Back"}
            </Link>
          ) : null}
          <div className="text-[10.5px] font-medium uppercase tracking-[0.2em] text-fg-faint">{eyebrow}</div>
          <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight text-fg">{title}</h1>
          {subtitle ? <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-fg-subtle">{subtitle}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {dates && date && basePath ? (
            <DateSelect dates={dates} selected={date} region="All" basePath={basePath} extraParams={dateExtraParams} buttonClassName="rounded-full" />
          ) : null}
          {dates && date && basePath ? <span className="mx-0.5 h-5 w-px bg-border-subtle" aria-hidden="true" /> : null}
          {children}
          <RaiseQueryButton flagHref={flagHref} />
          {downloadHref ? (
            <a
              href={downloadHref}
              className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-surface-2 print:hidden"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M8 2v8m0 0-3-3m3 3 3-3M3 13h10" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Download Excel
            </a>
          ) : null}
          {showPrint ? <PrintButton /> : null}
        </div>
      </div>
      {asOfLabel ? (
        <p className="mt-4 text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">Data as of {asOfLabel} IST</p>
      ) : null}
    </header>
  );
}
