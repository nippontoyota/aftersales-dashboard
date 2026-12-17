/**
 * AMC PM-service due-date projection.
 *
 * The source data (see parse.ts) gives us a fixed list of KM checkpoints
 * per contract and which are still pending — but no date for any of them.
 * Projecting a calendar due date needs the vehicle's current mileage and
 * the date it was observed (from its most recent known service visit —
 * ce_leads' N-chain or a raw Service Info upload; this module takes those
 * as plain inputs and has no DB access of its own, same split as
 * src/lib/ce/rules.ts).
 *
 * This is deliberately NOT the same proxy as ce/rules.ts's ceDueDate
 * (12 months/10,000km since last visit) — AMC contracts have their own
 * fixed, pre-sold KM schedule, so there is no "whichever comes first"
 * months-vs-km comparison here, only a single km-rate projection.
 *
 * Assumption (undocumented anywhere in the source data, so stated plainly
 * here): the vehicle is assumed to have ~0 extra km on it at AMC purchase
 * date, so the lifetime mileage rate is current mileage ÷ days since
 * purchase. True for the overwhelmingly common case (AMC bought with a new
 * car), not necessarily for an AMC bought mid-life on a used car — no
 * field in the source data distinguishes the two.
 */

// Same floor as ce/rules.ts's CE_MIN_PLAUSIBLE_KM_PER_DAY and for the same
// reason: below this, the mileage/date on file is a placeholder or the
// rate it implies is not worth projecting a date from at all.
export const AMC_MIN_PLAUSIBLE_KM_PER_DAY = 1;

export function dateAgeInDays(fromIso: string, toIso: string): number {
  const ms = Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.floor(ms / 86_400_000);
}

function addDays(dateIso: string, days: number): string {
  return new Date(Date.parse(`${dateIso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function mileageRate(purchaseDate: string, currentMileageDate: string, currentMileage: number): number | null {
  const days = dateAgeInDays(purchaseDate, currentMileageDate);
  if (days <= 0 || currentMileage <= 0) return null;
  const rate = currentMileage / days;
  return rate >= AMC_MIN_PLAUSIBLE_KM_PER_DAY ? rate : null;
}

export type AmcMilestoneDue = {
  /** Null when there's no usable mileage/date to project from at all — the
   * caller should show "insufficient data", never guess a date. */
  dueDate: string | null;
  /** The projected due date (or, if already reached, the date it was
   * reached) falls on or after the current mileage observation date —
   * i.e. by the vehicle's own usage rate, this service is already due. */
  isOverdueByUsage: boolean;
  /** The projected due date falls after the contract's own expiry — the
   * customer risks losing this prepaid service entirely, not just being
   * late for it. Only meaningful when dueDate is non-null. */
  pastExpiry: boolean;
};

export type AmcUrgencyBucket = "at_risk" | "overdue" | "upcoming";

/** Same precedence the branch reminders page's badge/summary cards use:
 * a contract with any milestone past its own expiry is "at risk of
 * lapsing" regardless of what else is pending, then plain overdue, else
 * upcoming. Shared so the page and its Excel export can't drift apart. */
export function amcUrgencyBucket(row: { pastExpiryCount: number; overdueCount: number }): AmcUrgencyBucket {
  if (row.pastExpiryCount > 0) return "at_risk";
  if (row.overdueCount > 0) return "overdue";
  return "upcoming";
}

export type AmcMileageSource = "dms" | "manual" | "visit_log";
export type AmcMileageReading = { mileage: number; date: string; source: AmcMileageSource };

/** Merges the DMS-derived mileage/date (ce_leads' N chain), the manual
 * "serviced elsewhere" correction (2026-12-10 — amc_lead_workflow's
 * manual_mileage* columns), and the latest row of the per-visit Service
 * Info log (2026-12-17 — amc_service_visits; kept running alongside the
 * manual correction rather than replacing it, at the user's request), same
 * "most recent date wins" precedence as ce/rules.ts's
 * mergeCeServiceTimeline. Each of the three sources exists to catch a
 * service visit the other two might have missed, so whichever reading is
 * newest is always the truer picture of the vehicle's current mileage —
 * ties broken by mileage (odometers don't go backward). Null when none of
 * the three has a usable reading. */
export function mergeAmcMileage(
  dmsMileage: number | null, dmsDate: string | null,
  manualMileage: number | null, manualDate: string | null,
  visitMileage: number | null = null, visitDate: string | null = null,
): AmcMileageReading | null {
  const candidates: AmcMileageReading[] = [];
  if (dmsMileage !== null && dmsDate) candidates.push({ mileage: dmsMileage, date: dmsDate, source: "dms" });
  if (manualMileage !== null && manualDate) candidates.push({ mileage: manualMileage, date: manualDate, source: "manual" });
  if (visitMileage !== null && visitDate) candidates.push({ mileage: visitMileage, date: visitDate, source: "visit_log" });
  if (candidates.length === 0) return null;
  return candidates.reduce((best, candidate) => {
    if (candidate.date > best.date) return candidate;
    if (candidate.date < best.date) return best;
    return candidate.mileage > best.mileage ? candidate : best;
  });
}

export function amcMilestoneDueDate(input: {
  purchaseDate: string;
  expiryDate: string;
  milestoneKm: number;
  currentMileage: number | null;
  currentMileageDate: string | null;
}): AmcMilestoneDue {
  if (input.currentMileage === null || !input.currentMileageDate) {
    return { dueDate: null, isOverdueByUsage: false, pastExpiry: false };
  }
  const rate = mileageRate(input.purchaseDate, input.currentMileageDate, input.currentMileage);
  if (rate === null) return { dueDate: null, isOverdueByUsage: false, pastExpiry: false };

  const daysToMilestone = Math.round(input.milestoneKm / rate);
  const dueDate = addDays(input.purchaseDate, daysToMilestone);
  return {
    dueDate,
    isOverdueByUsage: dueDate <= input.currentMileageDate,
    pastExpiry: dueDate > input.expiryDate,
  };
}
