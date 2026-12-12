import type { ReactNode } from "react";
import type { BranchReport } from "@/lib/report";
import { formatCompact, formatNumber } from "@/lib/format";
import { CollapsibleCard } from "@/components/collapsible-card";
import { tglossText } from "@/components/tgloss-text";

/** Shared by report-table.tsx (Value-Added Services) and
 * tkm-report-table.tsx (TKM Targets, 2026-08-31) — the same per-branch
 * table shell and cell patterns both pages build their SectionTables from. */

export function dayLabel(daysSincePrevious: number | null): string {
  if (daysSincePrevious === null) return "first upload";
  if (daysSincePrevious === 1) return "1 day since previous upload";
  return `${daysSincePrevious} days since previous upload`;
}

/** On a first upload there's no previous snapshot to diff against, so
 * `value` (the "delta") is just the raw total again — showing it as
 * "+48,95,015" right next to an identical "Actual: 48,95,015" reads as a
 * bug, not as "nothing to compare yet." Say that plainly instead. */
export function signedDelta(value: number | null, daysSincePrevious: number | null): string {
  if (daysSincePrevious === null) return "first upload — no prior figure to compare";
  if (value === null) return "—";
  return `${value >= 0 ? "+" : ""}${formatCompact(value)} vs. previous upload`;
}

export type SectionColumn = { label: string; render: (row: BranchReport) => ReactNode };

export function SectionTable({
  title,
  subtitle,
  branches,
  columns,
  defaultOpen,
  scroll = true,
  roomy = false,
  renderBranchCell,
  actions,
}: {
  title: string;
  subtitle?: string;
  branches: BranchReport[];
  columns: SectionColumn[];
  /** Opens the card immediately instead of the usual collapsed-by-default.
   * Defaults to CollapsibleCard's own false. */
  defaultOpen?: boolean;
  /** Off to let the table scroll with the page instead of in its own
   * capped-height/frozen-header box (2026-09-28, at the VP's request — three
   * of these boxed tables stacked under a sticky header felt "suffocating,"
   * peering through small windows instead of one continuous page). Defaults
   * to true, unchanged, everywhere except the VP's own tables. */
  scroll?: boolean;
  /** A bit more row/cell padding, for the same VP request above — the main
   * dashboard's tables stay at their current density. Defaults to false. */
  roomy?: boolean;
  /** Replaces the plain branch-name text in each row's first cell — the VP's
   * compare feature uses it to add a pin button next to the name. */
  renderBranchCell?: (row: BranchReport) => ReactNode;
  /** Extra controls beside the card's title (e.g. a download link) — passed straight through to CollapsibleCard. */
  actions?: ReactNode;
}) {
  const cellPad = roomy ? "px-3 py-3" : "px-3 py-2";
  const table = (
    <table className="min-w-full text-xs">
      <thead
        // Both branches pin at top-0: `scroll` tables have their own
        // max-h/overflow-auto box (sticks to its own top), and `!scroll`
        // tables scroll with the app shell's <main> — whose h-14 top bar is
        // a sibling outside <main>, not overlapping it, so top-14 here would
        // leave a 56px gap of unstuck content above the header (2026-12-09 fix).
        className={`text-left text-fg-subtle [&>tr>th]:sticky [&>tr>th]:top-0 [&>tr>th]:z-10 [&>tr>th]:shadow-[inset_0_-1px_0_var(--color-border)] [&>tr>th]:bg-surface-2`}
      >
        <tr>
          <th className={`${scroll ? "sticky left-0" : ""} whitespace-nowrap bg-surface-2 ${cellPad}`}>Branch</th>
          {columns.map((c) => (
            <th key={c.label} className={`whitespace-nowrap ${cellPad}`}>
              {tglossText(c.label)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {branches.map((row) => (
          <tr key={row.branch} className="border-t border-border-subtle hover:bg-surface-2/70">
            <td className={`${scroll ? "sticky left-0" : ""} whitespace-nowrap bg-surface ${cellPad} font-medium text-fg`}>{renderBranchCell ? renderBranchCell(row) : row.branch}</td>
            {columns.map((c) => (
              <td key={c.label} className={`${cellPad} align-top`}>
                {c.render(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <CollapsibleCard title={title} subtitle={subtitle} defaultOpen={defaultOpen} clip={!scroll} actions={actions}>
      {scroll ? <div className="max-h-[calc(100dvh-15rem)] overflow-auto">{table}</div> : table}
    </CollapsibleCard>
  );
}

/** A "for the day" / "for the month" number pair, used for value-added-service volume metrics and CPU (no target exists for these, so no status badge). MTD is the one number worth reading at a glance; today's figure is a tooltip, not another line.
 * `daysSincePrevious` only matters for fields where "today" is computed as a delta against the previous upload (CPU) — on a first upload that delta falls back to the raw MTD total, so "Today: X" would just repeat the visible number; say why instead of repeating it. VAS Volume counts aren't deltas at all, so they omit this prop and always show the plain figure. */
export function DayMonthPair({
  day,
  month,
  daysSincePrevious,
  format = formatNumber,
}: {
  day: number | null;
  month: number | null;
  daysSincePrevious?: number | null;
  format?: (value: number | null) => string;
}) {
  const title = daysSincePrevious === null ? "First upload — no prior figure to compare" : `Today: ${format(day)}`;
  return (
    <div className="w-20 whitespace-nowrap text-sm font-semibold tabular-nums text-fg" title={title}>
      {format(month)}
    </div>
  );
}
