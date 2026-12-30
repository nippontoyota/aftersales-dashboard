import { NextResponse } from "next/server";
import { listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { getOfferDataThrough, getOfferLeaderboard } from "@/lib/vas-offer-leaderboard/compute";
import { buildOfferLeaderboardWorkbook } from "@/lib/vas-offer-leaderboard/xlsx";

/** Same roles as the /offer-leaderboard page, all of which can already see
 * every branch there, so `?branch=` is a filter and not an access scope. */
const ALLOWED_ROLES = ["branch", "bp_manager", "regional", "hq", "hq_viewer", "bp_ho"];

/** Excel download of the Santa's Jackpot leaderboard, for the branch picked
 * on the page (all branches when `?branch=` is absent). */
export async function GET(request: Request) {
  const admin = await getCurrentAdmin();
  if (!admin || !ALLOWED_ROLES.includes(admin.role)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  const branch = new URL(request.url).searchParams.get("branch");
  if (branch && !(await listBranchCodes()).includes(branch)) {
    return NextResponse.json({ error: "Unknown branch." }, { status: 400 });
  }

  const [allRows, dataThrough] = await Promise.all([getOfferLeaderboard(), getOfferDataThrough()]);
  const rows = branch ? allRows.filter((row) => row.branch === branch) : allRows;
  const buffer = await buildOfferLeaderboardWorkbook(rows, branch, dataThrough).xlsx.writeBuffer();

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="santas-jackpot-leaderboard-${branch ?? "all-branches"}${dataThrough ? `-${dataThrough}` : ""}.xlsx"`,
    },
  });
}
