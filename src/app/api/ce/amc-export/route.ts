import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getCurrentAdmin } from "@/lib/auth";
import { CE_CONQUEST_BULK_OUTCOME_OPTIONS, CE_STATUSES, formatCeDate, indiaDate, type CeStatus } from "@/lib/ce/rules";
import { loadAmcLeadPage, type AmcUrgencyFilter, type AmcLeadListRow } from "@/lib/amc/store";

/** Excel download of the AMC due-services catch list (2026-12-10, at the
 * user's request) — same "download, call offline, reupload" flow already
 * built for MRS/Conquest (see /api/ce/mrs-export's doc comment), the same
 * rows /ce/amc shows under whatever search/dealer/workflow/urgency filters
 * were active when "Download Excel" was clicked. AMC Sale ID (unique,
 * already shown on screen and already one of the fields the page searches
 * by) is the reupload's join key — not the numeric contract id, which
 * nobody on the CE/dealer side would recognize. Reuses
 * CE_CONQUEST_BULK_OUTCOME_OPTIONS — the same "every outcome, minus the
 * MRS-only shortcut" list applies here too, since an AMC lead was never on
 * an MRS list either. */
const EXPORT_ROW_CAP = 20_000;

const READONLY_HEADERS = ["AMC Sale ID", "Customer", "Contact", "VIN", "Model", "Dealer", "Expiry", "Urgency", "Workflow"];
const READONLY_WIDTHS = [16, 22, 15, 20, 20, 10, 13, 20, 18];
const FILLABLE_HEADERS = ["Outcome", "Follow-up / Appointment Date (DD/MM/YYYY)", "Note"];
const FILLABLE_WIDTHS = [26, 30, 40];

/** Mirrors the on-screen UrgencyBadge's own precedence (past-expiry beats
 * overdue beats upcoming) — see /ce/amc/page.tsx. */
function urgencyLabel(row: AmcLeadListRow): string {
  if (row.pastExpiryCount > 0) return "At risk of lapsing";
  if (row.overdueCount > 0) return `Overdue ×${row.overdueCount}`;
  return `Upcoming ×${row.upcomingCount}`;
}

export async function GET(request: Request) {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "hq")) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim().slice(0, 100) || undefined;
  const dealers = searchParams.getAll("dealer");
  const statuses = searchParams.getAll("status").filter((item): item is CeStatus => CE_STATUSES.includes(item as CeStatus));
  const urgency = searchParams.getAll("urgency").filter((item): item is AmcUrgencyFilter => ["overdue", "past_expiry", "upcoming"].includes(item));
  // An agent can only ever export their own assigned leads — same scoping
  // as the page itself, not just whatever filters happened to be in the URL.
  const assignedTo = admin.role === "ce_agent" ? admin.username : undefined;
  const today = indiaDate();

  const data = await loadAmcLeadPage({ today, query, statuses, urgency, dealers, assignedTo, page: 1, limit: EXPORT_ROW_CAP });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("AMC due services");
  sheet.columns = [...READONLY_WIDTHS, ...FILLABLE_WIDTHS].map((width) => ({ width }));
  sheet.addRow([...READONLY_HEADERS, ...FILLABLE_HEADERS]);
  sheet.getRow(1).font = { bold: true };

  for (const row of data.rows) {
    sheet.addRow([row.amcSaleId, row.customerName ?? "", row.contactNumber ?? "", row.vin, row.model ?? "", row.dealerCode, formatCeDate(row.expiryDate), urgencyLabel(row), row.status]);
  }

  const lastRow = data.rows.length + 1;
  const outcomeCol = READONLY_HEADERS.length + 1;
  const dateCol = READONLY_HEADERS.length + 2;

  // Same hidden-sheet dropdown technique as MRS/Conquest's export — an
  // inline list formula would split on the comma inside "Ringing, no answer".
  const optionsSheet = workbook.addWorksheet("Outcomes");
  optionsSheet.state = "veryHidden";
  CE_CONQUEST_BULK_OUTCOME_OPTIONS.forEach((option, index) => { optionsSheet.getCell(index + 1, 1).value = option; });

  for (let r = 2; r <= lastRow; r++) {
    sheet.getCell(r, outcomeCol).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`Outcomes!$A$1:$A$${CE_CONQUEST_BULK_OUTCOME_OPTIONS.length}`],
      showErrorMessage: true,
      errorStyle: "warning",
      error: "Pick one of the dropdown values — typing something else will be rejected on reupload.",
    };
    sheet.getCell(r, dateCol).numFmt = "@";
  }

  const buffer = await workbook.xlsx.writeBuffer();

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="amc-due-services-${today}.xlsx"`,
    },
  });
}
