import type { RegionRevenueView, RegionMetricBlock, RegionBranchRow, RegionMetricStatus } from "@/lib/region-revenue-data";
import type { BranchReport } from "@/lib/report";
import { formatCompactCurrency, formatNumber, formatPercent } from "@/lib/format";
import { REGIONS } from "@/lib/regions";
import { eyebrow } from "@/lib/ui";
import { tglossText } from "@/components/tgloss-text";
import { DraftWarning } from "@/components/draft-warning";
import { BranchDetailModal } from "./branch-detail-modal";
import { DateSelect } from "./date-select";
import { IncentiveSlabIndicator } from "./incentive-slab-indicator";
import { RegionProductivityTable } from "./region-productivity-table";

const STATUS_LABEL: Record<RegionMetricStatus, string> = { achieved: "Achieved", onTrack: "On Track", behind: "Behind", unknown: "—" };
const STATUS_CHIP: Record<RegionMetricStatus, string> = {
  achieved: "bg-good-soft text-good",
  onTrack: "border border-good/40 border-dashed text-good",
  behind: "bg-bad-soft text-bad",
  unknown: "bg-surface-2 text-fg-faint",
};
const STATUS_BAR: Record<RegionMetricStatus, string> = {
  achieved: "bg-good-solid",
  onTrack: "bg-good-solid",
  behind: "bg-bad",
  unknown: "bg-border-strong",
};

function asOf(uploadedAt: string): string {
  return new Date(uploadedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** `fmt`/`unitLabel` let this same cell render either a ₹ block (the
 * default, for GS/BP/Ext revenue) or a plain RO-count block (GS/BP RO
 * targets below) without a second copy of the pace/gap/status machinery. */
function guidance(block: RegionMetricBlock, remaining: number, fmt: (v: number | null) => string, unitLabel: string): string {
  if (block.target === null || block.achieved === null) return "No target set";
  if (block.status === "achieved") return `Target met — ${fmt(-(block.gap ?? 0))} ahead`;
  if (remaining <= 0) return "No working days left this month";
  if (block.requiredPerWorkingDay !== null) return `Need ${fmt(block.requiredPerWorkingDay)}${unitLabel}/working day × ${remaining}d left`;
  return "—";
}

function MetricCell({
  block,
  remaining,
  title,
  fmt = formatCompactCurrency,
  unitLabel = "",
}: {
  block: RegionMetricBlock;
  remaining: number;
  title?: string;
  fmt?: (v: number | null) => string;
  unitLabel?: string;
}) {
  const pct = block.target !== null && block.target > 0 && block.achieved !== null ? Math.min(100, (block.achieved / block.target) * 100) : 0;
  return (
    <div className="min-w-[150px] space-y-1" title={title}>
      <div className="flex items-baseline justify-between gap-1 text-[12px]">
        <span className="font-semibold tabular-nums text-fg">{fmt(block.achieved)}</span>
        <span className="tabular-nums text-fg-faint">/ {fmt(block.target)}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full rounded-full ${STATUS_BAR[block.status]}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center justify-between gap-1">
        <span className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${STATUS_CHIP[block.status]}`}>{STATUS_LABEL[block.status]}</span>
        <span className="text-[10px] tabular-nums text-fg-faint">{formatPercent(block.mtdAchievementPct)} MTD</span>
      </div>
      <div className="text-[10px] leading-tight text-fg-subtle">
        Gap {fmt(block.gap !== null ? Math.max(0, block.gap) : null)} · Proj {fmt(block.projectedEom)}
      </div>
      <div className="text-[10px] leading-tight text-fg-faint">{guidance(block, remaining, fmt, unitLabel)}</div>
    </div>
  );
}

function Row({
  label,
  cells,
  remaining,
  fmt,
  unitLabel,
}: {
  label: string;
  cells: { key: string; block: RegionMetricBlock; title?: string }[];
  remaining: number;
  fmt?: (v: number | null) => string;
  unitLabel?: string;
}) {
  return (
    <tr className="border-t border-border-subtle align-top">
      <td className="py-3 pr-3 text-[12px] font-semibold text-fg">{label}</td>
      {cells.map((c) => (
        <td key={c.key} className="py-3 pr-4">
          <MetricCell block={c.block} remaining={remaining} title={c.title} fmt={fmt} unitLabel={unitLabel} />
        </td>
      ))}
    </tr>
  );
}

/** A regional manager's own dashboard — GS/BP/Ext Sales pace against this
 * month's target, Scrap & Used Oil, Total Revenue, TGLOSS, and Slab, one
 * column per branch plus a region total. Originally built for Central only
 * (2026-09-24); generalized 2026-10-20 so South and North get the identical
 * layout — `regionName` is the only thing that varies the copy (title, the
 * summary column's label). TGLOSS (added the same day, at all three RMs'
 * request) is shown separately from Total Revenue, never folded into it —
 * same convention as everywhere else in the app (see report.ts's
 * totalRevenueStreamMtd comment). */
export function RegionRevenueDashboard({
  view,
  dates,
  uploadedAt,
  isPublished,
  regionName,
  branchReports,
  daysSincePrevious,
  /** Where the date picker navigates to — defaults to /dashboard (every
   * existing caller). The kl_cluster role's standalone page (no sidebar,
   * not under /dashboard) passes its own route here instead, 2026-10-24. */
  basePath = "/dashboard",
}: {
  view: RegionRevenueView;
  dates: string[];
  uploadedAt: string;
  isPublished: boolean;
  regionName: string;
  basePath?: string;
  /** Every branch's full BranchReport, for the click-to-expand metrics popup
   * on each branch's column header (2026-10-22, at the regional managers'
   * request — reuses CondensedMetrics, the same curated view a branch
   * account sees on its own dashboard). Looked up by code — not scoped to
   * this region's own branches, so the caller can just pass report.branches
   * straight through. */
  branchReports: BranchReport[];
  /** Report-level — same "Today" / "Last Nd" column header CondensedMetrics
   * uses on the branch's own Overview page. */
  daysSincePrevious: number | null;
}) {
  const branchReportByCode = new Map(branchReports.map((b) => [b.branch, b]));
  const todayHeader = daysSincePrevious === null || daysSincePrevious === 1 ? "Today" : `Last ${daysSincePrevious}d`;
  // Only a true Central/South/North regional manager gets the company-wide
  // Productivity per Bay + Gross Profit table (2026-12-15, at the user's
  // request) — a region label that isn't one of REGIONS' own keys (e.g. the
  // kl_cluster role's "Kollam") isn't a regional manager account, so it's
  // left out rather than guessing a branch subset for it.
  const ownRegion = regionName in REGIONS ? (regionName as keyof typeof REGIONS) : null;
  const regionTotalLabel = `${regionName} Rgn`;
  const totalColumn: RegionBranchRow = {
    branch: regionTotalLabel,
    label: regionTotalLabel,
    gs: view.totals.gs,
    bp: view.totals.bp,
    ext: view.totals.ext,
    gsRo: view.totals.gsRo,
    bpRo: view.totals.bpRo,
    totalMonthlyTarget: view.totals.totalMonthlyTarget,
    totalAchieved: view.totals.totalAchieved,
    scrapAndUsedOil: view.totals.scrapAndUsedOil,
    totalRevenue: view.totals.totalRevenue,
    tgloss: view.totals.tgloss,
    slab: undefined,
    slabActual: view.totals.totalRevenue,
  };
  const columns = [...view.branches, totalColumn];

  return (
    <div className="mx-auto max-w-[1500px] p-6">
      {!isPublished && <DraftWarning uploadedBranches={view.uploadStatus.uploaded} totalBranches={view.uploadStatus.total} />}

      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-fg">{regionName} — Regional Overview</h1>
          <p className="mt-1 text-xs text-fg-faint">Month-to-date for {view.date}. Data as of {asOf(uploadedAt)} IST.</p>
        </div>
        <DateSelect dates={dates} selected={view.date} region="All" basePath={basePath} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
          <div className={eyebrow}>Region Achieved (GS+BP+Ext)</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-fg">{formatCompactCurrency(view.totals.totalAchieved)}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
          <div className={eyebrow}>Slab 4 target (all {view.branches.length} branches)</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-fg">{formatCompactCurrency(view.slab4Total)}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
          <div className={eyebrow}>Balance to Slab 4</div>
          <div className={`mt-1 text-lg font-semibold tabular-nums ${view.balanceToSlab4 !== null && view.balanceToSlab4 <= 0 ? "text-good" : "text-fg"}`}>
            {view.balanceToSlab4 !== null && view.balanceToSlab4 <= 0 ? "Cleared" : formatCompactCurrency(view.balanceToSlab4)}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
          <div className={eyebrow}>Working days</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-fg">{view.workingDays.elapsed} / {view.workingDays.total}</div>
          <div className="text-[11px] text-fg-faint">Mon–Sat, holidays excluded</div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
          <div className={eyebrow}>Working days left</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-fg">{view.workingDays.remaining}</div>
          <div className="text-[11px] text-fg-faint">to close this month&apos;s gap</div>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border border-border bg-surface p-4 shadow-card">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className="pb-2 text-left text-[10px] font-medium uppercase tracking-wide text-fg-faint"></th>
              {columns.map((c) => {
                const branchReport = c.branch !== regionTotalLabel ? branchReportByCode.get(c.branch) : undefined;
                // Clickable branch names get the accent color at rest (not just on
                // hover) so regional managers notice they can click them
                // (2026-10-22, at their request) — the region-total column never
                // has a popup, so it keeps the plain heading color.
                const header = (
                  <>
                    <div className={`text-[12px] font-semibold ${branchReport ? "text-accent-text" : "text-fg"}`}>
                      {c.branch === regionTotalLabel ? tglossText(regionTotalLabel) : c.label}
                    </div>
                    {c.branch !== regionTotalLabel ? <div className="text-[10px] text-fg-faint">{c.branch}</div> : null}
                    {c.badge ? <div className="text-[9px] font-medium text-accent-text">{c.badge}</div> : null}
                  </>
                );
                return (
                  <th key={c.branch} className="pb-2 pr-4 text-left">
                    {branchReport ? (
                      <BranchDetailModal report={branchReport} label={c.label} code={c.branch} allBranches={branchReports} todayHeader={todayHeader}>
                        {header}
                      </BranchDetailModal>
                    ) : (
                      header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            <Row label="GS" remaining={view.workingDays.remaining} cells={columns.map((c) => ({ key: c.branch, block: c.gs }))} />
            <Row label="BP" remaining={view.workingDays.remaining} cells={columns.map((c) => ({ key: c.branch, block: c.bp }))} />
            <Row
              label="Ext Sales"
              remaining={view.workingDays.remaining}
              cells={columns.map((c) => ({
                key: c.branch,
                block: c.ext,
                title: `SPR External (BA Tool, reference only): ${formatCompactCurrency(c.ext.sprExternalReference)}`,
              }))}
            />
            <Row
              label="GS ROs"
              remaining={view.workingDays.remaining}
              cells={columns.map((c) => ({ key: c.branch, block: c.gsRo }))}
              fmt={formatNumber}
              unitLabel=" ROs"
            />
            <Row
              label="BP ROs"
              remaining={view.workingDays.remaining}
              cells={columns.map((c) => ({ key: c.branch, block: c.bpRo }))}
              fmt={formatNumber}
              unitLabel=" ROs"
            />
            <tr className="border-t border-border-subtle">
              <td className="py-2 pr-3 text-[12px] font-semibold text-fg">Total Monthly Target</td>
              {columns.map((c) => (
                <td key={c.branch} className="py-2 pr-4 text-[12px] font-semibold tabular-nums text-fg">
                  {formatCompactCurrency(c.totalMonthlyTarget)}
                </td>
              ))}
            </tr>
            <tr className="border-t border-border-subtle">
              <td className="py-2 pr-3 text-[12px] font-semibold text-fg">Scrap & Used Oil</td>
              {columns.map((c) => (
                <td key={c.branch} className="py-2 pr-4 text-[12px] font-semibold tabular-nums text-fg">
                  {formatCompactCurrency(c.scrapAndUsedOil)}
                </td>
              ))}
            </tr>
            <tr className="border-t border-border-subtle">
              <td className="py-2 pr-3 text-[12px] font-semibold text-fg">Total Revenue</td>
              {columns.map((c) => (
                <td key={c.branch} className="py-2 pr-4 text-[12px] font-semibold tabular-nums text-fg">
                  {formatCompactCurrency(c.totalRevenue)}
                </td>
              ))}
            </tr>
            <tr className="border-t border-border-subtle">
              <td className="py-2 pr-3 text-[12px] font-semibold text-fg">{tglossText("TGLOSS")}</td>
              {columns.map((c) => (
                <td key={c.branch} className="py-2 pr-4 text-[12px] font-semibold tabular-nums text-fg">
                  {formatCompactCurrency(c.tgloss)}
                </td>
              ))}
            </tr>
            <tr className="border-t border-border-subtle">
              <td className="py-3 pr-3 text-[12px] font-semibold text-fg">Slab</td>
              {columns.map((c) => (
                <td key={c.branch} className="py-3 pr-4">
                  <IncentiveSlabIndicator
                    scopeLabel={c.label}
                    actual={c.slabActual}
                    slabs={c.branch === regionTotalLabel ? view.regionSlab : c.slab}
                    date={view.date}
                    holidays={view.holidays}
                    size={64}
                    showActual={false}
                  />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {ownRegion ? (
        <RegionProductivityTable branchReports={branchReports} workingDaysElapsed={view.workingDays.elapsed} ownRegion={ownRegion} />
      ) : null}
    </div>
  );
}
