import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { formatCeDate, indiaDate } from "@/lib/ce/rules";
import { loadAmcDealerReminders, type AmcDealerReminderRow } from "@/lib/amc/store";
import { amcUrgencyBucket, type AmcUrgencyBucket } from "@/lib/amc/rules";

/** Excel download for the branch/HQ-facing AMC Reminders page (2026-12-09,
 * at the user's request) — mirrors whatever the page itself is showing
 * (all rows, or just the card the user clicked), so the dealer/status are
 * re-derived server-side from the same auth/role scoping the page uses,
 * never trusted wholesale from the query string. */
const HEADERS = ["Customer", "Contact", "VIN", "Model", "AMC Sale ID", "Expires", "Status"];
const WIDTHS = [24, 15, 20, 20, 14, 14, 22];

const STATUS_LABEL: Record<AmcUrgencyBucket, (row: AmcDealerReminderRow) => string> = {
  at_risk: () => "At risk of lapsing",
  overdue: (row) => `Overdue ×${row.overdueCount}`,
  upcoming: (row) => `Upcoming ×${row.upcomingCount}`,
};

function isUrgencyBucket(value: string | null): value is AmcUrgencyBucket {
  return value === "at_risk" || value === "overdue" || value === "upcoming";
}

export async function GET(request: Request) {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "branch" && admin.role !== "hq")) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status");
  const status = isUrgencyBucket(statusParam) ? statusParam : null;

  let dealerCode: string;
  if (admin.role === "branch") {
    // Never the query string's dealer, if one were somehow passed — a
    // branch account can only ever export its own branch.
    dealerCode = admin.branch;
  } else {
    const requested = searchParams.get("dealer");
    const branchCodes = await listBranchCodes();
    if (!requested || !branchCodes.includes(requested)) {
      return NextResponse.json({ error: "Unknown dealer." }, { status: 400 });
    }
    dealerCode = requested;
  }

  const today = indiaDate();
  const { rows } = await loadAmcDealerReminders(dealerCode, today);
  const filteredRows = status ? rows.filter((row) => amcUrgencyBucket(row) === status) : rows;

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("AMC Reminders");
  sheet.columns = WIDTHS.map((width) => ({ width }));
  sheet.addRow(HEADERS);
  sheet.getRow(1).font = { bold: true };

  for (const row of filteredRows) {
    const bucket = amcUrgencyBucket(row);
    sheet.addRow([row.customerName || "Unnamed customer", row.contactNumber || "", row.vin, row.model || "", row.amcSaleId, formatCeDate(row.expiryDate), STATUS_LABEL[bucket](row)]);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = `amc-reminders-${dealerCode}-${status ?? "all"}-${today}.xlsx`;

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
