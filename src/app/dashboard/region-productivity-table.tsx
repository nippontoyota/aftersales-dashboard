import { Fragment, type ReactNode } from "react";
import { achievementTone } from "@/lib/aggregate";
import { formatCompactCurrency, formatPercent } from "@/lib/format";
import { buildBranchProductivityRow, buildGroupProductivityRow, type BranchProductivityRow } from "@/lib/profit-economics";
import type { BranchReport } from "@/lib/report";
import { REGIONS, regionForBranch, type RegionName } from "@/lib/regions";
import { eyebrow } from "@/lib/ui";

const TONE_TEXT = { good: "text-good", warn: "text-warn", critical: "text-bad", neutral: "text-fg" } as const;

/**
 * Company-wide (all 18 branches) Productivity per Bay + Gross Profit detail
 * table for a regional manager's own dashboard — 2026-12-15, at the user's
 * request: regional managers should see every branch, not just their own
 * region, for this table. `branchReports` is the same company-wide
 * BranchReport[] region-revenue-dashboard.tsx already receives (it's never
 * scoped to one region); only the row order changes here, own region first.
 */
export function RegionProductivityTable({
  branchReports,
  workingDaysElapsed,
  ownRegion,
}: {
  branchReports: BranchReport[];
  workingDaysElapsed: number;
  ownRegion: RegionName;
}) {
  const ownBranches: readonly string[] = REGIONS[ownRegion];
  const rows = branchReports
    .map((b) => buildBranchProductivityRow(b, workingDaysElapsed))
    .sort((a, b) => {
      const aOwn = ownBranches.includes(a.branch);
      const bOwn = ownBranches.includes(b.branch);
      if (aOwn !== bOwn) return aOwn ? -1 : 1;
      return a.branch.localeCompare(b.branch);
    });

  return (
    <section className="mt-4">
      <h2 className={eyebrow}>Productivity per Bay &amp; Gross Profit — All Branches</h2>
      <p className="mt-1 text-[11px] text-fg-faint">{ownRegion} branches first, then the rest of the company.</p>
      <ProductivityTable>
        {rows.map((row) => (
          <BranchRow key={row.branch} row={row} highlighted={ownBranches.includes(row.branch)} />
        ))}
      </ProductivityTable>
    </section>
  );
}

/**
 * Branch-wise table for HQ's Reports page (2026-12-28, at the user's
 * request): branches grouped by region, plus a total row that matches the
 * summary cards above it. `branches` is already filtered to the page's scope.
 */
export function GroupedProductivityTable({
  branches,
  workingDaysElapsed,
  totalLabel,
}: {
  branches: BranchReport[];
  workingDaysElapsed: number;
  totalLabel: string;
}) {
  const groups = [...(Object.keys(REGIONS) as RegionName[]), null]
    .map((region) => ({
      label: region ?? "Other",
      branches: branches.filter((b) => regionForBranch(b.branch) === region).sort((a, b) => a.branch.localeCompare(b.branch)),
    }))
    .filter((g) => g.branches.length > 0);

  return (
    <section>
      <h2 className={eyebrow}>Productivity per Bay &amp; Gross Profit — Branch-wise, MTD</h2>
      <ProductivityTable>
        {groups.map((group) => (
          <Fragment key={group.label}>
            <tr>
              <td className="sticky left-0 z-10 bg-surface-2 py-1 pl-4 pr-3 text-[10.5px] font-semibold uppercase tracking-widest text-fg-subtle">
                {group.label}
              </td>
              <td colSpan={10} className="bg-surface-2" />
            </tr>
            {group.branches.map((b) => (
              <BranchRow key={b.branch} row={buildBranchProductivityRow(b, workingDaysElapsed)} highlighted={false} />
            ))}
          </Fragment>
        ))}
        <BranchRow row={buildGroupProductivityRow(totalLabel, branches, workingDaysElapsed)} highlighted={false} isTotal />
      </ProductivityTable>
    </section>
  );
}

function ProductivityTable({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2 overflow-auto rounded-xl border border-border bg-surface shadow-card">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            <Th className="sticky left-0 z-10 bg-surface pl-4 pr-3 text-left">Branch</Th>
            <Th className="border-l-2 border-border-strong bg-surface-2/70">GS Util%</Th>
            <Th>GS Gross Profit</Th>
            <Th>GS GP/RO</Th>
            <Th className="border-l-2 border-border-strong bg-surface-2/70">BP Util%</Th>
            <Th>BP Gross Profit</Th>
            <Th>BP GP/RO</Th>
            <Th className="border-l-2 border-border-strong bg-surface-2/70">Combined GP</Th>
            <Th>Scrap &amp; Used Oil</Th>
            <Th>Total Revenue</Th>
            <Th className="border-l-2 border-border-strong">GP/RO (Blended)</Th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Th({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <th
      className={`sticky top-0 z-10 whitespace-nowrap border-b border-border py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint ${className}`}
    >
      {children}
    </th>
  );
}

function BranchRow({ row, highlighted, isTotal = false }: { row: BranchProductivityRow; highlighted: boolean; isTotal?: boolean }) {
  const gsTone = achievementTone(row.gs?.utilizationPct ?? null);
  const bpTone = achievementTone(row.bp?.utilizationPct ?? null);
  return (
    <tr className={`border-t border-border-subtle hover:bg-surface-2/40 ${highlighted ? "bg-accent-soft/10" : ""} ${isTotal ? "bg-surface-2/60 font-semibold [&>td]:border-t-2 [&>td]:border-t-border-strong" : ""}`}>
      <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-surface py-1.5 pl-4 pr-3 font-medium text-fg">{row.branch}</td>
      <td className={`whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums font-semibold ${TONE_TEXT[gsTone]}`}>
        {row.gs ? formatPercent(row.gs.utilizationPct) : "—"}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.gsGrossProfitMtd)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.gsGrossProfitPerRo)}</td>
      <td className={`whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums font-semibold ${TONE_TEXT[bpTone]}`}>
        {row.bp ? formatPercent(row.bp.utilizationPct) : "—"}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.bpGrossProfitMtd)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.bpGrossProfitPerRo)}</td>
      <td className="whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums font-semibold text-fg">
        {formatCompactCurrency(row.combinedGrossProfitMtd)}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">
        {formatCompactCurrency(row.scrapRevenueMtd + row.usedOilRevenueMtd)}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.totalRevenueMtd)}</td>
      <td className="whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums font-semibold text-fg">
        {formatCompactCurrency(row.blendedGrossProfitPerRo)}
      </td>
    </tr>
  );
}
