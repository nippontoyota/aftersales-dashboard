"use server";

import { listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { getOfferDataThrough, getOfferLeaderboard, OFFER_END_DATE, type OfferLeaderboardRow } from "@/lib/vas-offer-leaderboard/compute";

export type OfferLeaderboardResult = {
  show: boolean;
  viewerBranch: string;
  branches: string[];
  dataThrough: string | null;
  rows: OfferLeaderboardRow[];
};

/** Today in IST, YYYY-MM-DD — same Intl.DateTimeFormat approach as
 * month-range.ts's currentMonthKey(), extended to the full date since the
 * offer's end-date cutoff needs day granularity, not just month. */
function todayIst(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(
    new Date(),
  );
  const year = parts.find((p) => p.type === "year")!.value;
  const month = parts.find((p) => p.type === "month")!.value;
  const day = parts.find((p) => p.type === "day")!.value;
  return `${year}-${month}-${day}`;
}

/** Branch-only, and only through the offer's last day — see
 * offer-leaderboard-popup-gate.tsx for the once-per-day display gate on top
 * of this. The /offer-leaderboard page has its own access check and stays
 * open after the offer ends. */
export async function getOfferLeaderboardAction(): Promise<OfferLeaderboardResult> {
  const admin = await getCurrentAdmin();
  if (!admin || admin.role !== "branch" || todayIst() > OFFER_END_DATE) {
    return { show: false, viewerBranch: "", branches: [], dataThrough: null, rows: [] };
  }

  const [rows, branches, dataThrough] = await Promise.all([getOfferLeaderboard(), listBranchCodes(), getOfferDataThrough()]);
  return { show: true, viewerBranch: admin.branch, branches, dataThrough, rows };
}
