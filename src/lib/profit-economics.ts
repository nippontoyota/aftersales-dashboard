import type { HeroSummary } from "./aggregate";
import { grossProfitPerRo, revenuePerRo } from "./aggregate";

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
