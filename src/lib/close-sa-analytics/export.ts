import * as XLSX from "xlsx";
import { bpOtdPct, bpSmbUtilizationPct, em60OtdPct, gsOtdPct, sameDayDeliveryPct, type CloseSaPeriodTotals, type SaCategory } from "./aggregate";

/**
 * SA Analytics — Excel export (2026-12-03, at every branch's request, plus
 * HQ wanting a company-wide download). Shared by the one export route
 * (api/close-sa-analytics/export) — the route only differs in *which* rows
 * it loads (one branch / a region / company-wide), everything about turning
 * those rows into a workbook lives here.
 *
 * Column presence per category mirrors close-sa-analytics-table.tsx's
 * SaRow/variant show* flags exactly (SaCategory here ↔ SaVariant there: GS =
 * "default", Accessories = "accessories", PDI = "pdi") — kept in sync by
 * hand since there's no shared module between the UI component and this
 * export yet. A field that UI shows as "—" (not applicable to this
 * category) is left blank here too, never forced to 0.
 */

function categoryFlags(category: SaCategory) {
  return {
    showMoneyCols: category !== "PDI",
    showBattery: category === "GS" || category === "BP",
    showGsOtd: category === "GS",
    showSameDayDelivery: category !== "BP",
    showBpOtdSmb: category === "BP",
    showEm60: category === "GS",
    // Engine Flush / Injector Cleaner / Synthetic Oil / Brake Cleaning —
    // close-sa-analytics-table.tsx's showFullPartsDetail.
    showFullPartsDetail: category === "GS" || category === "BP",
    showJobMix: category === "GS" || category === "BP",
    showAmcFsEm: category === "GS",
    showLabourDetail: category !== "PDI",
    showEmToPm: category === "GS",
    showPartsDetail: category !== "PDI", // DIY
    splitJobDescsByTgloss: category === "GS" || category === "BP",
    showBpBlock: category !== "PDI",
  };
}

function countsSummary(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
}

function whole(n: number): number {
  return Math.round(n);
}

function pct(n: number | null): number | "" {
  return n === null ? "" : Math.round(n * 100);
}

const MAIN_HEADER = [
  "Category",
  "Close SA",
  "Branch",
  "ROs",
  "Vehicles",
  "Labour ₹",
  "Parts ₹ (matched)",
  "Parts Matched ROs",
  "TGLOSS ₹",
  "Tyre",
  "Battery",
  "GS OTD on-time",
  "GS OTD eligible",
  "GS OTD %",
  "Same Day Delivery",
  "Same Day Delivery total ROs",
  "Same Day Delivery %",
  "BP OTD on-time",
  "BP OTD eligible",
  "BP OTD %",
  "SMB Work Orders",
  "SMB BP ROs",
  "SMB Utilization %",
  "EM60",
  "EM60 On-Time",
  "EM60 OTD %",
  "Injector Cleaner",
  "Engine Flush",
];

function mainRow(t: CloseSaPeriodTotals, category: SaCategory): (string | number)[] {
  const f = categoryFlags(category);
  const blank = "" as const;
  return [
    category,
    t.closeSaName,
    t.branches.join(", "),
    t.roCount,
    t.distinctVehicleCount,
    f.showMoneyCols ? whole(t.labourRevenueAfter) : blank,
    f.showMoneyCols ? whole(t.partsRevenue) : blank,
    f.showMoneyCols ? t.partsMatchedRoCount : blank,
    f.showMoneyCols ? whole(t.vasBillRevenue) : blank,
    f.showMoneyCols ? t.tyreCount : blank,
    f.showBattery ? t.batteryCount : blank,
    f.showGsOtd ? t.otdOnTimeCount : blank,
    f.showGsOtd ? t.otdEligibleCount : blank,
    f.showGsOtd ? pct(gsOtdPct(t)) : blank,
    f.showSameDayDelivery ? t.sameDayDeliveryCount : blank,
    f.showSameDayDelivery ? t.roCount : blank,
    f.showSameDayDelivery ? pct(sameDayDeliveryPct(t)) : blank,
    f.showBpOtdSmb ? t.bpOtdOnTimeCount : blank,
    f.showBpOtdSmb ? t.bpOtdEligibleCount : blank,
    f.showBpOtdSmb ? pct(bpOtdPct(t)) : blank,
    f.showBpOtdSmb ? t.bpWorkOrderCount : blank,
    f.showBpOtdSmb ? t.bpRoCount : blank,
    f.showBpOtdSmb ? pct(bpSmbUtilizationPct(t)) : blank,
    f.showEm60 ? t.em60Count : blank,
    f.showEm60 ? t.em60OnTimeCount : blank,
    f.showEm60 ? pct(em60OtdPct(t)) : blank,
    f.showFullPartsDetail ? t.injectorCleanerCount : blank,
    f.showFullPartsDetail ? t.engineFlushCount : blank,
  ];
}

const DETAIL_HEADER = [
  "Category",
  "Close SA",
  "Branch",
  "AMC",
  "FS",
  "EM",
  "Job Type Summary",
  "Repeat Jobs (30-day)",
  "Wheel Balancing",
  "Wheel Alignment",
  "Brake Skimming",
  "Evaporator Cleaning",
  "Mech Care",
  "TGLOSS Pitched ROs",
  "TGLOSS Pitch Rate %",
  "Synthetic Oil (L)",
  "Brake Cleaning (Parts)",
  "Brake Cleaning (Labour)",
  "DIY Count",
  "DIY Revenue ₹",
  "PM ROs",
  "EM-to-PM %",
  "BP ROs",
  "BP Estimate ₹",
  "BP Final Invoice ₹",
  "BP Repair Type Summary",
  "Job Desc — General",
  "Job Desc — TGLOSS",
];

function detailRow(t: CloseSaPeriodTotals, category: SaCategory): (string | number)[] {
  const f = categoryFlags(category);
  const blank = "" as const;
  const topJobDescs = Object.entries(t.jobDescCounts).sort((a, b) => b[1] - a[1]);
  const generalDescs = f.splitJobDescsByTgloss ? topJobDescs.filter(([d]) => !d.startsWith("TGLOSS")) : topJobDescs;
  const tglossDescs = f.splitJobDescsByTgloss ? topJobDescs.filter(([d]) => d.startsWith("TGLOSS")) : [];
  const pitchRate = t.roCount > 0 ? t.tglossPitchedRoCount / t.roCount : null;
  const emToPm = t.pmRoCount > 0 ? t.emCount / t.pmRoCount : null;
  const hasBp = t.bpRoCount > 0;

  return [
    category,
    t.closeSaName,
    t.branches.join(", "),
    f.showAmcFsEm ? t.amcCount : blank,
    f.showAmcFsEm ? t.fmscCount : blank,
    f.showAmcFsEm ? t.emCount : blank,
    f.showJobMix ? countsSummary(t.jobTypeCounts) : blank,
    f.showJobMix && t.repeatJobCount > 0 ? t.repeatJobCount : blank,
    f.showLabourDetail ? t.wheelBalancingCount : blank,
    f.showLabourDetail ? t.wheelAlignmentCount : blank,
    f.showLabourDetail ? t.brakeSkimmingCount : blank,
    f.showLabourDetail ? t.evaporatorCleaningCount : blank,
    f.showLabourDetail ? t.mechCareCount : blank,
    f.showLabourDetail ? t.tglossPitchedRoCount : blank,
    f.showLabourDetail ? pct(pitchRate) : blank,
    f.showFullPartsDetail ? Math.round(t.syntheticOilLtrs * 10) / 10 : blank,
    f.showFullPartsDetail ? t.brakeCleaningCount : blank,
    f.showFullPartsDetail ? t.brakeCleaningLabourCount : blank,
    f.showPartsDetail ? t.diyCount : blank,
    f.showPartsDetail ? whole(t.diyRevenue) : blank,
    f.showEmToPm ? t.pmRoCount : blank,
    f.showEmToPm ? pct(emToPm) : blank,
    f.showBpBlock && hasBp ? t.bpRoCount : blank,
    f.showBpBlock && hasBp ? whole(t.bpEstimateAmount) : blank,
    f.showBpBlock && hasBp ? whole(t.bpFinalInvoiceAmount) : blank,
    f.showBpBlock && hasBp ? countsSummary(t.bpRepairTypeCounts) : blank,
    generalDescs.length > 0 ? countsSummary(Object.fromEntries(generalDescs)) : blank,
    f.splitJobDescsByTgloss && tglossDescs.length > 0 ? countsSummary(Object.fromEntries(tglossDescs)) : blank,
  ];
}

export type SaAnalyticsExportRow = { totals: CloseSaPeriodTotals; category: SaCategory };

export function buildSaAnalyticsWorkbook(rows: SaAnalyticsExportRow[], opts: { date: string; scopeLabel: string }): Buffer {
  const workbook = XLSX.utils.book_new();

  const mainRows: (string | number)[][] = [
    [`SA Analytics — ${opts.scopeLabel}`],
    [`Month-to-date through ${opts.date}`],
    [],
    MAIN_HEADER,
    ...rows.map(({ totals, category }) => mainRow(totals, category)),
  ];
  const mainSheet = XLSX.utils.aoa_to_sheet(mainRows);
  mainSheet["!cols"] = MAIN_HEADER.map((h) => ({ wch: Math.max(10, h.length + 2) }));
  XLSX.utils.book_append_sheet(workbook, mainSheet, "SA Analytics");

  const detailRows: (string | number)[][] = [
    [`SA Analytics — Details — ${opts.scopeLabel}`],
    [`Month-to-date through ${opts.date}`],
    [],
    DETAIL_HEADER,
    ...rows.map(({ totals, category }) => detailRow(totals, category)),
  ];
  const detailSheet = XLSX.utils.aoa_to_sheet(detailRows);
  detailSheet["!cols"] = DETAIL_HEADER.map((h) => ({ wch: Math.max(12, h.length + 2) }));
  XLSX.utils.book_append_sheet(workbook, detailSheet, "Details");

  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
