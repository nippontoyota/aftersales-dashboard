import type { HeroSummary } from "./aggregate";
import { channelGrossProfit, computeHeroSummary, grossProfitPerRo, revenuePerRo } from "./aggregate";
import { bpBayUtilization, gsBayUtilization, sumBayUtilization, type BayUtilization } from "./bay-capacity";
import type { BranchReport } from "./report";

/**
 * Gross Profit / Revenue-per-RO formulas, shared by the CEO (ceo-data.ts)
 * and VP (vp-data.ts) views — extracted 2026-12-09 so the same numbers
 * never drift apart between the two. Pure functions over an already-built
 * HeroSummary (and, for computeUnitEconomics, bay-utilization figures) —
 * see aggregate.ts's grossProfitPerRo/revenuePerRo doc comments for why
 * these are summed-then-divided, never an average of each branch's own
 * ratio.
 */

/** The Profit family at whatever scope the caller sums branches to. The
 * per-RO figures are NOT averages of each branch's own ratio. */
export type ProfitBreakdown = {
  partsProfitMtd: number | null;
  labourProfitMtd: number | null;
  tglossMarginMtd: number | null;
  grossProfitMtd: number | null;
  gsGrossProfitPerRo: number | null;
  bpGrossProfitPerRo: number | null;
  blendedGrossProfitPerRo: number | null;
};

export function computeProfitBreakdown(hero: HeroSummary): ProfitBreakdown {
  const totalRo = hero.gusRoMtd !== null && hero.bpuRoMtd !== null ? hero.gusRoMtd + hero.bpuRoMtd : null;
  return {
    partsProfitMtd: hero.partsProfitMtd,
    labourProfitMtd: hero.labourProfitMtd,
    tglossMarginMtd: hero.tglossMarginMtd,
    grossProfitMtd: hero.profitMtd,
    gsGrossProfitPerRo: grossProfitPerRo(hero.gusLabourMtd, hero.gusPartsMtd, hero.gusRoMtd),
    bpGrossProfitPerRo: grossProfitPerRo(hero.bpuLabourMtd, hero.bpuPartsMtd, hero.bpuRoMtd),
    blendedGrossProfitPerRo: hero.profitMtd !== null && totalRo !== null && totalRo !== 0 ? hero.profitMtd / totalRo : null,
  };
}

/** Revenue/Profit per RO (GS/BP/blended) plus bay counts and per-bay
 * productivity targets, at whatever scope (group/region) the caller sums
 * branches to.
 *
 * blendedRevenuePerRo is GS+BP revenue only (matches gs/bpRevenuePerRo's own
 * scope) — note this is narrower than blendedProfitPerRo, which divides the
 * full modelled profitMtd (incl. TGLOSS/External Sales) by total ROs. The
 * two aren't directly comparable as a margin ratio; see BranchReport's
 * blendedRevenuePerRoMtd doc comment in report.ts for the same note at
 * branch scope. */
export type UnitEconomics = {
  gsRevenuePerRo: number | null;
  bpRevenuePerRo: number | null;
  blendedRevenuePerRo: number | null;
  gsProfitPerRo: number | null;
  bpProfitPerRo: number | null;
  blendedProfitPerRo: number | null;
  gsBays: number;
  bpBays: number;
  /** Ideal ROs/jobs per bay per day — GS is always the flat
   * GS_STANDARD_PRODUCTIVITY_PER_BAY_PER_DAY constant (bay-capacity.ts)
   * since it's algebraically derived from it; BP varies by job-mix. */
  gsTargetPerBayPerDay: number | null;
  bpTargetPerBayPerDay: number | null;
};

export function computeUnitEconomics(
  hero: HeroSummary,
  gsUtil: { idealRoMtd: number; bays: number } | null,
  bpUtil: { idealRoMtd: number; bays: number } | null,
  workingDaysElapsed: number
): UnitEconomics {
  const totalRo = hero.gusRoMtd !== null && hero.bpuRoMtd !== null ? hero.gusRoMtd + hero.bpuRoMtd : null;
  const gsRevenueMtd = hero.gusPartsMtd !== null && hero.gusLabourMtd !== null ? hero.gusPartsMtd + hero.gusLabourMtd : null;
  const bpRevenueMtd = hero.bpuPartsMtd !== null && hero.bpuLabourMtd !== null ? hero.bpuPartsMtd + hero.bpuLabourMtd : null;
  const totalRevenue = gsRevenueMtd !== null && bpRevenueMtd !== null ? gsRevenueMtd + bpRevenueMtd : null;

  const perBayPerDay = (util: { idealRoMtd: number; bays: number } | null) =>
    util && util.bays > 0 && workingDaysElapsed > 0 ? util.idealRoMtd / util.bays / workingDaysElapsed : null;

  return {
    gsRevenuePerRo: revenuePerRo(hero.gusLabourMtd, hero.gusPartsMtd, hero.gusRoMtd),
    bpRevenuePerRo: revenuePerRo(hero.bpuLabourMtd, hero.bpuPartsMtd, hero.bpuRoMtd),
    blendedRevenuePerRo: totalRevenue !== null && totalRo !== null && totalRo !== 0 ? totalRevenue / totalRo : null,
    gsProfitPerRo: grossProfitPerRo(hero.gusLabourMtd, hero.gusPartsMtd, hero.gusRoMtd),
    bpProfitPerRo: grossProfitPerRo(hero.bpuLabourMtd, hero.bpuPartsMtd, hero.bpuRoMtd),
    blendedProfitPerRo: hero.profitMtd !== null && totalRo !== null && totalRo !== 0 ? hero.profitMtd / totalRo : null,
    gsBays: gsUtil?.bays ?? 0,
    bpBays: bpUtil?.bays ?? 0,
    gsTargetPerBayPerDay: perBayPerDay(gsUtil),
    bpTargetPerBayPerDay: perBayPerDay(bpUtil),
  };
}

/** One branch's Productivity-per-Bay + Gross Profit detail row — shared by
 * the branch dashboard (own branch only) and the regional manager's
 * dashboard (every branch, company-wide), per the user's 2026-12-15 request.
 * Reuses the same gsBayUtilization/bpBayUtilization/grossProfitPerRo
 * formulas the VP (vp-data.ts's buildBranchUtilRow) and CEO views already
 * use, at branch scope, so these numbers can never drift from theirs. */
export type BranchProductivityRow = {
  branch: string;
  gs: BayUtilization | null;
  bp: BayUtilization | null;
  /** Channel Gross Profit, Rs — Labour + 20% × Parts, MTD. */
  gsGrossProfitMtd: number | null;
  bpGrossProfitMtd: number | null;
  gsGrossProfitPerRo: number | null;
  bpGrossProfitPerRo: number | null;
  /** The branch's full modelled Gross Profit (Parts + Labour Profit + TGLOSS
   * Margin + Scrap & Used Oil) — BranchReport.profitMtd, same figure the CEO
   * dashboard's Profit tile shows. Not gsGrossProfitMtd + bpGrossProfitMtd
   * (those two exclude TGLOSS/External Sales/Scrap & Used Oil, which aren't
   * split by channel). */
  combinedGrossProfitMtd: number | null;
  /** combinedGrossProfitMtd ÷ (GUS + BPU ROs) — the blended Gross Profit/RO. */
  blendedGrossProfitPerRo: number | null;
  /** Always a number, never null — same as BranchReport's own fields. */
  scrapRevenueMtd: number;
  usedOilRevenueMtd: number;
  totalRevenueMtd: number | null;
};

export function buildBranchProductivityRow(branch: BranchReport, workingDaysElapsed: number): BranchProductivityRow {
  const totalRo = branch.gusRoMtd !== null && branch.bpuRoMtd !== null ? branch.gusRoMtd + branch.bpuRoMtd : null;
  return {
    branch: branch.branch,
    gs: gsBayUtilization(branch.branch, branch.gusRoMtd, workingDaysElapsed),
    bp: bpBayUtilization(branch.branch, branch.bpuRoMtd, workingDaysElapsed),
    gsGrossProfitMtd: channelGrossProfit(branch.gusLabourMtd, branch.gusPartsMtd),
    bpGrossProfitMtd: channelGrossProfit(branch.bpuLabourMtd, branch.bpuPartsMtd),
    gsGrossProfitPerRo: grossProfitPerRo(branch.gusLabourMtd, branch.gusPartsMtd, branch.gusRoMtd),
    bpGrossProfitPerRo: grossProfitPerRo(branch.bpuLabourMtd, branch.bpuPartsMtd, branch.bpuRoMtd),
    combinedGrossProfitMtd: branch.profitMtd,
    blendedGrossProfitPerRo: branch.profitMtd !== null && totalRo !== null && totalRo !== 0 ? branch.profitMtd / totalRo : null,
    scrapRevenueMtd: branch.scrapRevenueMtd,
    usedOilRevenueMtd: branch.usedOilRevenueMtd,
    totalRevenueMtd: branch.totalRevenueStreamMtd,
  };
}

/** The same row for a whole group of branches (company or region) — every
 * ratio is summed-then-divided, matching the CEO dashboard's group figures.
 * `label` fills the row's `branch` field. */
export function buildGroupProductivityRow(label: string, branches: BranchReport[], workingDaysElapsed: number): BranchProductivityRow {
  const hero = computeHeroSummary(branches);
  const profit = computeProfitBreakdown(hero);
  return {
    branch: label,
    gs: sumBayUtilization(branches.map((b) => gsBayUtilization(b.branch, b.gusRoMtd, workingDaysElapsed))),
    bp: sumBayUtilization(branches.map((b) => bpBayUtilization(b.branch, b.bpuRoMtd, workingDaysElapsed))),
    gsGrossProfitMtd: channelGrossProfit(hero.gusLabourMtd, hero.gusPartsMtd),
    bpGrossProfitMtd: channelGrossProfit(hero.bpuLabourMtd, hero.bpuPartsMtd),
    gsGrossProfitPerRo: profit.gsGrossProfitPerRo,
    bpGrossProfitPerRo: profit.bpGrossProfitPerRo,
    combinedGrossProfitMtd: profit.grossProfitMtd,
    blendedGrossProfitPerRo: profit.blendedGrossProfitPerRo,
    scrapRevenueMtd: hero.scrapRevenueMtd ?? 0,
    usedOilRevenueMtd: hero.usedOilRevenueMtd ?? 0,
    totalRevenueMtd: hero.totalRevenueStreamMtd,
  };
}
