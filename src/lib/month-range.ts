/** Shared by bp-referrals/store.ts and inactive-referrals/store.ts — both
 * analytics dashboards scope their KPIs/branch-breakdown/referral-list to one
 * month at a time (see each page.tsx's ?month= handling), and the two
 * features' month pickers are otherwise independent, so this is just the
 * date-range math they have in common. */
export type MonthRange = { start: string; end: string };

/** "YYYY-MM" -> the submitted_at window it covers (end exclusive). */
export function monthToRange(month: string): MonthRange {
  const [year, mon] = month.split("-").map(Number);
  const start = `${year}-${String(mon).padStart(2, "0")}-01`;
  const end = mon === 12 ? `${year + 1}-01-01` : `${year}-${String(mon + 1).padStart(2, "0")}-01`;
  return { start, end };
}

/** This month, in IST — the analytics view's default when no ?month= is
 * given. */
export function currentMonthKey(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")!.value;
  const month = parts.find((p) => p.type === "month")!.value;
  return `${year}-${month}`;
}
