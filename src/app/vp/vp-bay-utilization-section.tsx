"use client";

import { useState, type ReactNode } from "react";
import { achievementTone } from "@/lib/aggregate";
import { formatCompact, formatCompactCurrency, formatNumber, formatPercent } from "@/lib/format";
import type { ProfitBreakdown, UnitEconomics } from "@/lib/profit-economics";
import type { VpBranchUtilRow, VpUtilization } from "@/lib/vp-data";

const TONE_TEXT = { good: "text-good", warn: "text-warn", critical: "text-bad", neutral: "text-fg" } as const;

/**
 * GS/BP Bay Utilization + Profit Breakdown + Unit Economics for the VP —
 * ported from the CEO view's own tiles (src/app/ceo/page.tsx's
 * UtilizationTile/ProfitTile, src/app/ceo/unit-economics-section.tsx), with
 * the Group figures always visible and the branch-wise detail collapsed
 * behind one shared toggle (2026-12-09, the VP's own request — same
 * collapse/expand idiom as /model-wise's "Show branch-wise breakdown").
 * Deliberately one toggle for the whole page, not one per tile group: every
 * tile here is a different slice of the same per-branch dataset, so one
 * branch-wise table (same column set as CEO's own /ceo/branches table)
 * covers all of them at once, matching the CEO view's own precedent of
 * showing all these figures together in one row per branch.
 */
export function VpBayUtilizationSection({
  utilization,
  profit,
  unitEconomics,
  branchUtilization,
  scrapRevenueMtd,
  usedOilRevenueMtd,
}: {
  utilization: VpUtilization;
  profit: ProfitBreakdown;
  unitEconomics: UnitEconomics;
  branchUtilization: VpBranchUtilRow[];
  scrapRevenueMtd: number | null;
  usedOilRevenueMtd: number | null;
}) {
  const scrapAndUsedOilMtd = scrapRevenueMtd !== null || usedOilRevenueMtd !== null ? (scrapRevenueMtd ?? 0) + (usedOilRevenueMtd ?? 0) : null;
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="space-y-8">
      <section>
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">Bay Utilization</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UtilizationTile
            label="GS Bay Utilization"
            sub="General Service"
            utilization={utilization.gs}
            targetPerBayPerDay={unitEconomics.gsTargetPerBayPerDay}
          />
          <UtilizationTile
            label="BP Bay Utilization"
            sub="Body & Paint"
            utilization={utilization.bp}
            targetPerBayPerDay={unitEconomics.bpTargetPerBayPerDay}
          />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">Profit Breakdown — MTD</h2>
        <div className="rounded-xl border border-accent/20 bg-accent-soft/20 p-5 shadow-card">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">Gross Profit · MTD</div>
          <div className="mt-1.5 text-3xl font-semibold tabular-nums tracking-tighter text-fg">{formatCompactCurrency(profit.grossProfitMtd)}</div>
          <div className="mt-1 text-[11px] text-fg-faint">Parts + Labour Profit + 100% Scrap & Used Oil</div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <ProfitTile label="Total Parts Profit" value={profit.partsProfitMtd} sub="20% of GUS + BPU Parts + External Sales" />
          <ProfitTile label="Total Labour Profit" value={profit.labourProfitMtd} sub="100% of GUS + BPU Labour" />
          <ProfitTile
            label="Scrap & Used Oil Revenue"
            value={scrapAndUsedOilMtd}
            sub={`Scrap: ${formatCompactCurrency(scrapRevenueMtd)} · Used Oil: ${formatCompactCurrency(usedOilRevenueMtd)}`}
          />
          <ProfitTile label="GS Gross Profit / RO" value={profit.gsGrossProfitPerRo} sub="GS Labour + 20% GS Parts ÷ GUS ROs" />
          <ProfitTile label="BP Gross Profit / RO" value={profit.bpGrossProfitPerRo} sub="BP Labour + 20% BP Parts ÷ BPU ROs" />
          <ProfitTile label="Gross Profit / RO" value={profit.blendedGrossProfitPerRo} sub="Gross Profit ÷ total ROs, both channels" />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">Unit Economics — MTD</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ProfitTile label="GS Revenue / RO" value={unitEconomics.gsRevenuePerRo} sub="GS Labour + GS Parts ÷ GUS ROs" />
          <ProfitTile label="BP Revenue / RO" value={unitEconomics.bpRevenuePerRo} sub="BP Labour + BP Parts ÷ BPU ROs" />
          <ProfitTile label="Revenue / RO" value={unitEconomics.blendedRevenuePerRo} sub="GS + BP revenue ÷ total ROs" strong />
        </div>
      </section>

      <section>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-4 py-2 text-[12px] font-medium text-fg-subtle shadow-card hover:bg-surface-2/60 hover:text-fg"
        >
          <svg
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M6 3.5l5 4.5-5 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {expanded ? "Hide branch-wise breakdown" : "Show branch-wise breakdown"}
        </button>

        {expanded ? (
          <div className="mt-3 overflow-auto rounded-xl border border-border bg-surface shadow-card">
            <table className="w-full border-separate border-spacing-0 text-[12.5px]">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-10 whitespace-nowrap border-b border-r border-border bg-surface py-2 pl-4 pr-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">
                    Branch
                  </th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">Revenue</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">Profit</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-l-2 border-border-strong bg-surface-2/70 py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">GS ROs</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">GS Util%</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">GS Profit/RO</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">GS Gross Profit %</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">GS Rev/RO</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-l-2 border-border-strong bg-surface-2/70 py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">BP ROs</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">BP Util%</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">BP Profit/RO</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">BP Gross Profit %</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">BP Rev/RO</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-l-2 border-border-strong bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">Blended Rev/RO</th>
                  <th className="sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">Blended Gross Profit %</th>
                </tr>
              </thead>
              <tbody>
                {branchUtilization.map((row) => (
                  <BranchRow key={row.branch} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function BranchRow({ row }: { row: VpBranchUtilRow }) {
  const gsTone = achievementTone(row.gs?.utilizationPct ?? null);
  const bpTone = achievementTone(row.bp?.utilizationPct ?? null);
  return (
    <tr className="border-t border-border-subtle hover:bg-surface-2/40">
      <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-surface py-1.5 pl-4 pr-3 font-medium text-fg">{row.branch}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg">{formatCompactCurrency(row.revenueMtd)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg">{formatCompactCurrency(row.profitMtd)}</td>
      <td className="whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums text-fg-subtle">
        {row.gs ? formatCompact(row.gs.actualRoMtd) : "—"}
      </td>
      <td className={`whitespace-nowrap px-3 py-1.5 text-right tabular-nums font-semibold ${TONE_TEXT[gsTone]}`}>
        {row.gs ? formatPercent(row.gs.utilizationPct) : "—"}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.gsProfitPerRo)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatPercent(row.gsGrossProfitPct)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.gsRevenuePerRo)}</td>
      <td className="whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums text-fg-subtle">
        {row.bp ? formatCompact(row.bp.actualRoMtd) : "—"}
      </td>
      <td className={`whitespace-nowrap px-3 py-1.5 text-right tabular-nums font-semibold ${TONE_TEXT[bpTone]}`}>
        {row.bp ? formatPercent(row.bp.utilizationPct) : "—"}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.bpProfitPerRo)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatPercent(row.bpGrossProfitPct)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatCompactCurrency(row.bpRevenuePerRo)}</td>
      <td className="whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums text-fg-subtle">
        {formatCompactCurrency(row.blendedRevenuePerRo)}
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-fg-subtle">{formatPercent(row.blendedGrossProfitPct)}</td>
    </tr>
  );
}

function UtilizationTile({
  label,
  sub,
  utilization,
  targetPerBayPerDay,
}: {
  label: string;
  sub: string;
  utilization: { utilizationPct: number; actualRoMtd: number; idealRoMtd: number; bays: number } | null;
  targetPerBayPerDay: number | null;
}) {
  const tone = achievementTone(utilization?.utilizationPct ?? null);
  return (
    <div className="rounded-xl border border-border-subtle bg-surface/60 p-5 shadow-card">
      <div className="flex items-baseline justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">{label}</div>
        <div className="text-[10px] text-fg-faint">{sub}</div>
      </div>
      <div className={`mt-1.5 text-3xl font-semibold tabular-nums tracking-tighter ${TONE_TEXT[tone]}`}>
        {utilization ? formatPercent(utilization.utilizationPct) : "—"}
      </div>
      {utilization ? (
        <div className="mt-1 text-[11px] text-fg-faint">
          {formatCompact(utilization.actualRoMtd)} ROs vs {formatCompact(utilization.idealRoMtd)} ideal
        </div>
      ) : null}
      {utilization ? (
        <div className="mt-0.5 text-[11px] text-fg-faint">
          {formatCompact(utilization.bays)} bays
          {targetPerBayPerDay !== null ? ` · ${formatNumber(targetPerBayPerDay)} ROs/bay/day target` : ""}
        </div>
      ) : null}
    </div>
  );
}

function ProfitTile({ label, value, sub, strong }: { label: string; value: number | null; sub: ReactNode; strong?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 shadow-card ${strong ? "border-accent/20 bg-accent-soft/20" : "border-border-subtle bg-surface/60"}`}>
      <div className="text-[10px] font-semibold tracking-wide text-fg-subtle">{label}</div>
      <div className="mt-1.5 text-xl font-semibold tabular-nums tracking-tight text-fg">{formatCompactCurrency(value)}</div>
      <div className="mt-1 text-[10.5px] text-fg-faint">{sub}</div>
    </div>
  );
}
