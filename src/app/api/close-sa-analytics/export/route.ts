import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { listAccessoriesStaffNamesForBranch, listAllAccessoriesStaff } from "@/lib/accessories-staff-store";
import { aggregateCloseSaRows, classifySaCategory, type CloseSaPeriodTotals, type SaCategory } from "@/lib/close-sa-analytics/aggregate";
import { buildSaAnalyticsWorkbook, type SaAnalyticsExportRow } from "@/lib/close-sa-analytics/export";
import { loadCloseSaAnalyticsForAllBranches, loadCloseSaAnalyticsForBranch, type CloseSaAnalyticsRow } from "@/lib/close-sa-analytics/store";
import { REGIONS } from "@/lib/regions";

/**
 * SA Analytics — Excel download (2026-12-03, at every branch's request,
 * mirroring /branches and /dashboard's own SA Analytics sections exactly —
 * same aggregateCloseSaRows/classifySaCategory this app already uses, no
 * metric recomputed here). Role-scoped server-side, not just by hiding the
 * download button:
 * - branch: always their own admin.branch, any `branch` param is ignored.
 * - hq / hq_viewer / bp_ho: all branches, or one via `branch` param — same
 *   as /branches' saBranch filter.
 * - regional: that admin's own region's branches only, or one of them via
 *   `branch` (rejected if outside the region).
 * - everything else: 403, same as api/model-wise/export.
 */
export async function GET(request: Request) {
  const admin = await getCurrentAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const date = searchParams.get("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Missing or invalid date." }, { status: 400 });
  }
  const monthStart = `${date.slice(0, 7)}-01`;
  const requestedBranch = searchParams.get("branch");

  let rows: CloseSaAnalyticsRow[];
  let accessoriesStaffNamesByBranch: Map<string, string[]>;
  let scopeLabel: string;
  let fileSuffix = "";

  if (admin.role === "branch") {
    const branch = admin.branch;
    rows = await loadCloseSaAnalyticsForBranch(branch, monthStart, date);
    accessoriesStaffNamesByBranch = new Map([[branch, await listAccessoriesStaffNamesForBranch(branch)]]);
    scopeLabel = branch;
    fileSuffix = `-${branch}`;
  } else if (admin.role === "hq" || admin.role === "hq_viewer" || admin.role === "bp_ho") {
    if (requestedBranch) {
      rows = await loadCloseSaAnalyticsForBranch(requestedBranch, monthStart, date);
      accessoriesStaffNamesByBranch = new Map([[requestedBranch, await listAccessoriesStaffNamesForBranch(requestedBranch)]]);
      scopeLabel = requestedBranch;
      fileSuffix = `-${requestedBranch}`;
    } else {
      rows = await loadCloseSaAnalyticsForAllBranches(monthStart, date);
      const allStaff = await listAllAccessoriesStaff();
      accessoriesStaffNamesByBranch = new Map();
      for (const s of allStaff) {
        if (!accessoriesStaffNamesByBranch.has(s.branch)) accessoriesStaffNamesByBranch.set(s.branch, []);
        accessoriesStaffNamesByBranch.get(s.branch)!.push(s.name);
      }
      scopeLabel = "company-wide";
    }
  } else if (admin.role === "regional") {
    const regionBranches = REGIONS[admin.region] as readonly string[];
    if (requestedBranch && !regionBranches.includes(requestedBranch)) {
      return NextResponse.json({ error: "That branch isn't in your region." }, { status: 403 });
    }
    const branchesToLoad = requestedBranch ? [requestedBranch] : [...regionBranches];
    const [perBranchRows, perBranchStaff] = await Promise.all([
      Promise.all(branchesToLoad.map((b) => loadCloseSaAnalyticsForBranch(b, monthStart, date))),
      Promise.all(branchesToLoad.map((b) => listAccessoriesStaffNamesForBranch(b))),
    ]);
    rows = perBranchRows.flat();
    accessoriesStaffNamesByBranch = new Map(branchesToLoad.map((b, i) => [b, perBranchStaff[i]]));
    scopeLabel = requestedBranch ?? `${admin.region} region`;
    fileSuffix = requestedBranch ? `-${requestedBranch}` : `-${admin.region}`;
  } else {
    return NextResponse.json({ error: "Not authorized for this export." }, { status: 403 });
  }

  const totals = aggregateCloseSaRows(rows);
  if (totals.length === 0) {
    return NextResponse.json({ error: "No SA Analytics data for this date/branch." }, { status: 404 });
  }

  const exportRows: SaAnalyticsExportRow[] = totals.map((t: CloseSaPeriodTotals) => ({
    totals: t,
    category: classifySaCategory(t, accessoriesStaffNamesByBranch.get(t.branches[0] ?? "") ?? []) as SaCategory,
  }));

  const buffer = buildSaAnalyticsWorkbook(exportRows, { date, scopeLabel });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="sa-analytics-${date}${fileSuffix}.xlsx"`,
    },
  });
}
