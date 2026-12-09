import { formatCompactCurrency } from "@/lib/format";
import type { VpScopeMetrics } from "@/lib/vp-data";

/**
 * "What makes up this number" legend for the Total Revenue Stream hero card —
 * a colour-dot breakdown of the same components RevenueStreamGrid labels as
 * "GUS + BPU parts & labour + External Sales + scrap/used oil", sorted
 * biggest-first so the dominant line is always on top. Sits next to the
 * incentive-slab rings inside that one card; the rings answer "on pace for
 * which slab", this answers "out of what".
 */
const DOT_COLORS = {
  gusParts: "var(--color-info-solid)",
  gusLabour: "var(--color-warn-solid)",
  bpuParts: "var(--color-good-solid)",
  bpuLabour: "var(--color-indigo)",
  externalSales: "var(--color-teal)",
  scrapOil: "var(--color-fg-faint)",
} as const;

export function VpRevenueMixLegend({ group }: { group: VpScopeMetrics }) {
  type Row = { key: keyof typeof DOT_COLORS; label: string; value: number };
  const allRows: Row[] = [
    { key: "gusParts", label: "GUS Parts", value: group.gusPartsMtd ?? 0 },
    { key: "gusLabour", label: "GUS Labour", value: group.gusLabourMtd ?? 0 },
    { key: "bpuParts", label: "BPU Parts", value: group.bpuPartsMtd ?? 0 },
    { key: "bpuLabour", label: "BPU Labour", value: group.bpuLabourMtd ?? 0 },
    { key: "externalSales", label: "External Sales", value: group.externalSalesMtd ?? 0 },
    { key: "scrapOil", label: "Scrap & Oil", value: (group.scrapMtd ?? 0) + (group.usedOilMtd ?? 0) },
  ];
  const rows = allRows.filter((row) => row.value > 0).sort((a, b) => b.value - a.value);

  if (rows.length === 0) return null;

  return (
    <div className="w-full space-y-0.5">
      {rows.map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-1.5" title={`${row.label}: ${formatCompactCurrency(row.value)}`}>
          <div className="flex min-w-0 items-center gap-1">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: DOT_COLORS[row.key] }} aria-hidden="true" />
            <span className="truncate text-[9px] text-fg-faint">{row.label}</span>
          </div>
          <span className="shrink-0 text-[9px] font-semibold tabular-nums text-fg-muted">{formatCompactCurrency(row.value)}</span>
        </div>
      ))}
    </div>
  );
}
