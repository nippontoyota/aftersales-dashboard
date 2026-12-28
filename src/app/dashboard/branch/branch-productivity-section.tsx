import { achievementTone } from "@/lib/aggregate";
import { formatCompact, formatCompactCurrency, formatPercent } from "@/lib/format";
import type { BranchProductivityRow } from "@/lib/profit-economics";
import { eyebrow } from "@/lib/ui";

const TONE_TEXT = { good: "text-good", warn: "text-warn", critical: "text-bad", neutral: "text-fg" } as const;

/**
 * A branch's own Productivity per Bay (GS/BP) + Gross Profit detail — the
 * same gsBayUtilization/bpBayUtilization/grossProfitPerRo figures the
 * VP/CEO views already show, scoped to just this one branch (2026-12-15, at
 * the user's request: every branch should see its own productivity and
 * Gross Profit breakdown, not just HQ/VP/CEO). Also used on HQ's Reports
 * page, where `row` can be a whole company/region (buildGroupProductivityRow).
 */
export function BranchProductivitySection({ row }: { row: BranchProductivityRow }) {
  const gsTone = achievementTone(row.gs?.utilizationPct ?? null);
  const bpTone = achievementTone(row.bp?.utilizationPct ?? null);

  return (
    <div className="space-y-4">
      <section>
        <h2 className={eyebrow}>Productivity per Bay</h2>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UtilizationTile label="GS Bay Utilization" sub="General Service" utilization={row.gs} tone={gsTone} />
          <UtilizationTile label="BP Bay Utilization" sub="Body & Paint" utilization={row.bp} tone={bpTone} />
        </div>
      </section>

      <section>
        <h2 className={eyebrow}>Gross Profit Detail — MTD</h2>
        <div className="mt-2 rounded-xl border border-accent/20 bg-accent-soft/20 p-5 shadow-card">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-fg-subtle">Gross Profit · MTD</div>
          <div className="mt-1.5 text-3xl font-semibold tabular-nums tracking-tighter text-fg">{formatCompactCurrency(row.combinedGrossProfitMtd)}</div>
          <div className="mt-1 text-[11px] text-fg-faint">GS + BP Gross Profit + 20% External Sales + TGLOSS Margin + Scrap &amp; Used Oil</div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <ProfitTile label="GS Gross Profit" value={row.gsGrossProfitMtd} sub="GS Labour + 20% GS Parts" />
          <ProfitTile label="BP Gross Profit" value={row.bpGrossProfitMtd} sub="BP Labour + 20% BP Parts" />
          <ProfitTile label="Gross Profit / RO" value={row.blendedGrossProfitPerRo} sub="Gross Profit ÷ total ROs, both channels" strong />
          <ProfitTile label="GS Gross Profit / RO" value={row.gsGrossProfitPerRo} sub="GS Gross Profit ÷ GUS ROs" />
          <ProfitTile label="BP Gross Profit / RO" value={row.bpGrossProfitPerRo} sub="BP Gross Profit ÷ BPU ROs" />
          <ProfitTile
            label="Scrap & Used Oil"
            value={row.scrapRevenueMtd + row.usedOilRevenueMtd}
            sub={`Scrap: ${formatCompactCurrency(row.scrapRevenueMtd)} · Used Oil: ${formatCompactCurrency(row.usedOilRevenueMtd)}`}
          />
          <ProfitTile label="Total Revenue" value={row.totalRevenueMtd} sub="Total Revenue Stream, MTD" />
        </div>
      </section>
    </div>
  );
}

function UtilizationTile({
  label,
  sub,
  utilization,
  tone,
}: {
  label: string;
  sub: string;
  utilization: { utilizationPct: number; actualRoMtd: number; idealRoMtd: number; bays: number } | null;
  tone: ReturnType<typeof achievementTone>;
}) {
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
          {formatCompact(utilization.actualRoMtd)} ROs vs {formatCompact(utilization.idealRoMtd)} ideal · {formatCompact(utilization.bays)} bays
        </div>
      ) : (
        <div className="mt-1 text-[11px] text-fg-faint">No bays of this type at this branch</div>
      )}
    </div>
  );
}

function ProfitTile({ label, value, sub, strong }: { label: string; value: number | null; sub: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 shadow-card ${strong ? "border-accent/20 bg-accent-soft/20" : "border-border-subtle bg-surface/60"}`}>
      <div className="text-[10px] font-semibold tracking-wide text-fg-subtle">{label}</div>
      <div className="mt-1.5 text-xl font-semibold tabular-nums tracking-tight text-fg">{formatCompactCurrency(value)}</div>
      <div className="mt-1 text-[10.5px] text-fg-faint">{sub}</div>
    </div>
  );
}
