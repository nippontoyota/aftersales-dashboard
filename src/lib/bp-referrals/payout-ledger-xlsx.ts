import ExcelJS from "exceljs";
import { monthToRange, type MonthRange } from "@/lib/month-range";
import { loadPayoutLedger, loadPayoutDetailCandidates, type PayoutLedgerRow, type PayoutDetailCandidate } from "./store";
import { MONEY_FMT, addTitleAndHeader, styleDataRow, colLetter, asDate } from "./xlsx-style";

const VALIDATED_PAYOUT = 50;
const COMPLETED_PAYOUT = 200;

export type PayoutExportParams = { month: string; branches?: string[] };

function employeeKey(employeeId: string | null, employeeName: string | null, employeeBranch: string | null): string {
  return `${employeeId ?? ""}\u0000${employeeName ?? ""}\u0000${employeeBranch ?? ""}`;
}

function monthLabel(month: string): string {
  if (month === "all") return "All time";
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

/** d falls inside [range.start, range.end) — range is a plain "YYYY-MM-DD"
 * pair from monthToRange, end exclusive. null range (All time) always
 * matches. validated_at/ro_matched_at are timestamptz, so this is a real
 * instant comparison, not the local-midnight gotcha a bare `date` column
 * would have. */
function inRange(d: Date | string | null, range: MonthRange | null): boolean {
  if (!range) return true;
  if (!d) return false;
  const t = new Date(d).getTime();
  return t >= new Date(range.start).getTime() && t < new Date(range.end).getTime();
}

type DetailLine = {
  employeeId: string | null;
  employeeName: string | null;
  employeeBranch: string | null;
  employeeDept: string | null;
  referralId: number;
  vehicleRegNo: string | null;
  vehicleModel: string | null;
  customerPhone: string | null;
  submittedAt: Date | string | null;
  component: "Validated" | "Completed" | "Validated + Completed";
  validatedDate: Date | string | null;
  completedDate: Date | string | null;
  roNo: string | null;
  amount: number;
  estimateAmount: number | null;
  invoicedAmount: number | null;
};

/** One line per referral (2026-12-08, at the user's request — this used to
 * be one line per component, so a car that earned both ₹50 and ₹200 showed
 * up twice). Scoped by the referral's own submitted_at falling in `range`
 * (null = all time) — NOT by when each component was earned (2026-12-11, at
 * the user's request: the incentive is for referrals *submitted* that
 * month, so a car submitted in November but validated or RO-matched in
 * December still belongs in November's export, showing whatever it has
 * earned so far — and a car submitted in October stays out of November's
 * export even if it happened to validate or complete in November). A
 * referral in range that hasn't earned anything yet (no validation, no RO
 * entered) is left out, since it has nothing to pay. */
/** The ₹200 "Completed" component's own trigger date — the RO match date
 * once confirmed, otherwise the date the (still-pending) RO number was
 * entered at all (2026-12-10, at the user's request: the employee is owed
 * the ₹200 the moment the BPM enters an RO number, not only once it's
 * confirmed against an upload). */
function completedDateFor(c: PayoutDetailCandidate): Date | string | null {
  return c.roMatchedAt ?? c.pendingRoEnteredAt;
}

function buildDetailLines(candidates: PayoutDetailCandidate[], range: MonthRange | null): DetailLine[] {
  const lines: DetailLine[] = [];
  for (const c of candidates) {
    if (!inRange(c.submittedAt, range)) continue;

    const includeValidated = !!c.validatedAt;
    const completedDate = completedDateFor(c);
    const includeCompleted = !!completedDate;
    if (!includeValidated && !includeCompleted) continue;

    const component =
      includeValidated && includeCompleted ? "Validated + Completed" : includeValidated ? "Validated" : "Completed";
    lines.push({
      employeeId: c.employeeId,
      employeeName: c.employeeName,
      employeeBranch: c.employeeBranch,
      employeeDept: c.employeeDept,
      referralId: c.referralId,
      vehicleRegNo: c.vehicleRegNo,
      vehicleModel: c.vehicleModel,
      customerPhone: c.customerPhone,
      submittedAt: c.submittedAt,
      component,
      validatedDate: includeValidated ? c.validatedAt : null,
      completedDate: includeCompleted ? completedDate : null,
      roNo: includeCompleted ? (c.matchedRoNo ?? c.pendingRoNo) : null,
      amount: (includeValidated ? VALIDATED_PAYOUT : 0) + (includeCompleted ? COMPLETED_PAYOUT : 0),
      estimateAmount: c.estimateAmount,
      invoicedAmount: c.invoicedAmount,
    });
  }
  return lines;
}

/** The exported Summary sheet's "Amount Paid Now" column header — read back
 * verbatim by payout-upload.ts when HR re-uploads this same file, so the two
 * sides of the round trip never drift apart. */
export const PAID_NOW_HEADER = "Amount Paid Now (₹) — fill in, then upload back";

/**
 * Builds the Payout ledger Excel workbook (2026-12-07, the user's request,
 * replacing the old plain CSV — see payout-export/route.ts). Two sheets:
 *
 * - Summary: same employee-level figures the on-screen ledger shows
 *   (lifetime Earned/Paid/Outstanding, unchanged semantics — see
 *   loadPayoutLedger's doc comment on why that stays all-time), plus, only
 *   when a specific month is selected, a parallel "earned in that month"
 *   slice — "that month" meaning referrals *submitted* that month (see
 *   buildDetailLines), not whenever they happened to validate/complete.
 *   Also carries the blank PAID_NOW_HEADER column HR fills in before
 *   uploading the file back.
 * - Detail: every individual car/RO line behind those Summary numbers (see
 *   buildDetailLines), scoped the same way, so the figures HR is asked to
 *   pay are never just a bare count.
 *
 * Both sheets are scoped to the same employees as the on-screen ledger
 * (outstanding balance > 0 only) — this is BP HO's payout run, not a
 * historical referral report (that's the separate Group Report export).
 * When a specific month is picked, an employee with no referral submitted
 * that month is left off both sheets entirely (2026-12-11, at the user's
 * request) — Outstanding itself is still the lifetime figure for whoever
 * remains, since that's the real running balance, not this month's slice.
 */
export async function buildPayoutLedgerWorkbook({ month, branches }: PayoutExportParams): Promise<ExcelJS.Workbook> {
  const ledger = await loadPayoutLedger(branches);
  const range = month === "all" ? null : monthToRange(month);
  const candidates = await loadPayoutDetailCandidates(branches);

  const ledgerKeys = new Set(ledger.map((r) => employeeKey(r.employeeId, r.employeeName, r.employeeBranch)));
  const scopedCandidates = candidates.filter((c) => ledgerKeys.has(employeeKey(c.employeeId, c.employeeName, c.employeeBranch)));
  const detailLines = buildDetailLines(scopedCandidates, range);

  const monthEarnedByEmployee = new Map<string, number>();
  if (range) {
    for (const line of detailLines) {
      const key = employeeKey(null, line.employeeName, line.employeeBranch);
      monthEarnedByEmployee.set(key, (monthEarnedByEmployee.get(key) ?? 0) + line.amount);
    }
  }

  // When a specific month is selected, only list employees who have at
  // least one referral *submitted* that month (2026-12-11, at the user's
  // request — the Summary used to list every outstanding employee
  // regardless of month, which looked like entries from other months
  // "leaking into" a November export; and scoping by submission date, not
  // by whenever a component happened to be earned, matches how the
  // incentive is actually decided). Outstanding itself stays the lifetime
  // figure for whoever remains (see loadPayoutLedger's doc comment on why
  // that can't be sliced by month).
  const scopedLedger = range ? ledger.filter((row) => monthEarnedByEmployee.has(employeeKey(null, row.employeeName, row.employeeBranch))) : ledger;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Aftersales Intelligence Dashboard";
  workbook.created = new Date();

  // ================= Sheet 1: Summary =================
  const summarySheet = workbook.addWorksheet("Summary");
  const baseHeaders = [
    "Employee ID", "Employee Name", "Branch", "Department", "Validated (₹50 each)", "Completed (₹200 each)",
    "Earned (₹)", "Already Paid (₹)", "Outstanding (₹)",
  ];
  const monthHeaders = range ? [`Earned in ${monthLabel(month)} (₹)`] : [];
  const headers = [...baseHeaders, ...monthHeaders, PAID_NOW_HEADER];
  summarySheet.columns = [12, 22, 14, 14, 14, 14, 13, 13, 13, ...(range ? [16] : []), 36].map((width) => ({ width }));
  addTitleAndHeader(summarySheet, `Payout Ledger — ${monthLabel(month)}`, headers);

  const moneyColIndexes = [7, 8, 9, ...(range ? [10] : [])];
  scopedLedger.forEach((row: PayoutLedgerRow, i) => {
    const r = 3 + i;
    const sheetRow = summarySheet.getRow(r);
    sheetRow.getCell(1).value = row.employeeId ?? "";
    sheetRow.getCell(2).value = row.employeeName ?? "";
    sheetRow.getCell(3).value = row.employeeBranch ?? "";
    sheetRow.getCell(4).value = row.employeeDept ?? "";
    sheetRow.getCell(5).value = row.validatedCount;
    sheetRow.getCell(6).value = row.completedCount;
    sheetRow.getCell(7).value = row.amountEarned;
    sheetRow.getCell(8).value = row.amountPaid;
    sheetRow.getCell(9).value = row.amountOwed;
    if (range) {
      const key = employeeKey(null, row.employeeName, row.employeeBranch);
      sheetRow.getCell(10).value = monthEarnedByEmployee.get(key) ?? 0;
    }
    for (const c of moneyColIndexes) sheetRow.getCell(c).numFmt = MONEY_FMT;
    styleDataRow(sheetRow, headers.length, { band: i % 2 === 1 });
  });
  if (scopedLedger.length === 0) {
    summarySheet.getRow(3).getCell(1).value = range ? `Nothing earned in ${monthLabel(month)}.` : "Nothing outstanding.";
  }

  // ================= Sheet 2: Detail (the car/RO trail) =================
  const detailSheet = workbook.addWorksheet("Detail");
  const detailHeaders = [
    "Employee ID", "Employee Name", "Branch", "Department", "Referral ID", "Vehicle Reg No", "Vehicle Model", "Customer Phone",
    "Submitted Date", "Component", "Validated Date", "Completed Date", "RO No",
    "Estimate Amount (₹)", "Invoiced Amount (₹)", "Amount (₹)",
  ];
  detailSheet.columns = [12, 22, 14, 14, 11, 14, 16, 14, 13, 18, 13, 13, 15, 16, 16, 12].map((width) => ({ width }));
  addTitleAndHeader(detailSheet, `Payout Ledger — Detail (${monthLabel(month)})`, detailHeaders);

  detailLines.forEach((line, i) => {
    const r = 3 + i;
    const row = detailSheet.getRow(r);
    row.getCell(1).value = line.employeeId ?? "";
    row.getCell(2).value = line.employeeName ?? "";
    row.getCell(3).value = line.employeeBranch ?? "";
    row.getCell(4).value = line.employeeDept ?? "";
    row.getCell(5).value = line.referralId;
    row.getCell(6).value = line.vehicleRegNo ?? "";
    row.getCell(7).value = line.vehicleModel ?? "";
    row.getCell(8).value = line.customerPhone ?? "";
    row.getCell(9).value = asDate(line.submittedAt);
    row.getCell(10).value = line.component;
    row.getCell(11).value = asDate(line.validatedDate);
    row.getCell(12).value = asDate(line.completedDate);
    row.getCell(13).value = line.roNo ?? "";
    row.getCell(14).value = line.estimateAmount;
    row.getCell(15).value = line.invoicedAmount;
    row.getCell(16).value = line.amount;
    for (const c of [9, 11, 12]) row.getCell(c).numFmt = "dd/mm/yyyy";
    for (const c of [14, 15, 16]) row.getCell(c).numFmt = MONEY_FMT;
    styleDataRow(row, detailHeaders.length, { band: i % 2 === 1 });
  });
  if (detailLines.length === 0) {
    detailSheet.getRow(3).getCell(1).value = "No backing referrals in this scope.";
  } else {
    const totalRowNum = 3 + detailLines.length;
    const totalRow = detailSheet.getRow(totalRowNum);
    totalRow.getCell(13).value = "Total";
    const total = detailLines.reduce((sum, l) => sum + l.amount, 0);
    totalRow.getCell(16).value = { formula: `SUM(${colLetter(16)}3:${colLetter(16)}${totalRowNum - 1})`, result: total };
    totalRow.getCell(16).numFmt = MONEY_FMT;
    styleDataRow(totalRow, detailHeaders.length, { total: true });
  }

  return workbook;
}
