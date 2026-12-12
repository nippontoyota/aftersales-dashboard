import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { pool } from "@/lib/db";
import { loadPayoutLedger } from "./store";
import { PAID_NOW_HEADER } from "./payout-ledger-xlsx";

export type PayoutUploadResult = {
  matched: number;
  skipped: number;
  errors: string[];
  totalPaid: number;
};

function employeeKey(employeeId: string | null, employeeName: string | null, employeeBranch: string | null): string {
  return `${employeeId ?? ""}\u0000${employeeName ?? ""}\u0000${employeeBranch ?? ""}`;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "result" in (value as object)) return String((value as { result: unknown }).result ?? "");
  return String(value).trim();
}

function cellNumber(value: ExcelJS.CellValue): number {
  const s = cellText(value).replace(/[,₹\s]/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parses an uploaded "Payout Ledger" workbook (the same file
 * buildPayoutLedgerWorkbook exported — see its PAID_NOW_HEADER column) and
 * settles every row HR filled in an amount for, in one transaction (2026-12-
 * 07, the user's request): HR pays out against the exported ledger, then
 * uploads that same file back so the dashboard's Outstanding figures catch
 * up with what was actually paid, instead of BP HO re-clicking "Mark paid"
 * once per employee.
 *
 * Deliberately reuses markPayoutPaid's existing append-only, aggregate-
 * amount model (bp_referral_payouts) rather than inventing a per-referral
 * paid flag — that table already *is* the paid-vs-outstanding ledger via
 * amountPaid/amountOwed, so an upload is just a bulk version of the manual
 * "Mark paid" button, one insert per matched row.
 *
 * Safety rules, all enforced before anything is written:
 * - An identical file (by sha256) is rejected outright — see
 *   bp_referral_payout_uploads' unique index — so a re-upload can never
 *   double-record a payment.
 * - A row whose Employee ID/Name/Branch don't match any row on the CURRENT
 *   ledger is reported as an error and nothing is inserted for it (there's
 *   no FK on bp_referral_payouts' employee columns, so this check is the
 *   only thing stopping a bad/renamed row from silently recording a
 *   payment against nobody).
 * - A row whose paid amount exceeds that employee's current Outstanding is
 *   also reported as an error, not silently clamped — HR corrects the file
 *   and re-uploads rather than the system guessing what they meant.
 * - A blank/zero amount is just skipped (not an error) — HR's template
 *   naturally has one row per ledger employee whether or not they were
 *   actually paid this run.
 */
export async function reconcilePayoutUpload(buffer: Buffer, sourceFileName: string, uploadedBy: string): Promise<PayoutUploadResult> {
  const fileSha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  const { rows: existing } = await pool.query<{ uploaded_at: Date; uploaded_by: string }>(
    `select uploaded_at, uploaded_by from bp_referral_payout_uploads where file_sha256 = $1`,
    [fileSha256],
  );
  if (existing.length > 0) {
    const e = existing[0];
    throw new Error(
      `This exact file was already uploaded on ${new Date(e.uploaded_at).toLocaleString("en-IN")} by ${e.uploaded_by} — ` +
        `re-export a fresh copy if you need to record another payment.`,
    );
  }

  const workbook = new ExcelJS.Workbook();
  // exceljs's own .d.ts declares a structurally slightly different `Buffer`
  // than this project's @types/node version resolves to (cosmetic — it's
  // the same bytes at runtime either way).
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.getWorksheet("Summary") ?? workbook.worksheets[0];
  if (!sheet) throw new Error("Couldn't find a Summary sheet in this file.");

  const headerRow = sheet.getRow(2);
  const headerIndex = new Map<string, number>();
  headerRow.eachCell((cell, colNumber) => {
    const text = cellText(cell.value);
    if (text) headerIndex.set(text, colNumber);
  });
  const idCol = headerIndex.get("Employee ID");
  const nameCol = headerIndex.get("Employee Name");
  const branchCol = headerIndex.get("Branch");
  const paidCol = headerIndex.get(PAID_NOW_HEADER);
  if (!nameCol || !branchCol || !paidCol) {
    throw new Error("This doesn't look like a Payout Ledger export — the expected columns weren't found.");
  }

  const ledger = await loadPayoutLedger();
  const ledgerByKey = new Map(ledger.map((r) => [employeeKey(r.employeeId, r.employeeName, r.employeeBranch), r]));

  type PendingPayment = { employeeId: string | null; employeeName: string | null; employeeBranch: string | null; amount: number };
  const pending: PendingPayment[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (let r = 3; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const employeeId = idCol ? cellText(row.getCell(idCol).value) || null : null;
    const employeeName = cellText(row.getCell(nameCol).value) || null;
    const employeeBranch = cellText(row.getCell(branchCol).value) || null;
    if (!employeeName && !employeeBranch && !employeeId) continue; // blank trailing row

    const amount = cellNumber(row.getCell(paidCol).value);
    if (amount <= 0) {
      skipped++;
      continue;
    }

    const label = `${employeeName ?? "(no name)"} (${employeeBranch ?? "no branch"})`;
    const match = ledgerByKey.get(employeeKey(employeeId, employeeName, employeeBranch));
    if (!match) {
      errors.push(`${label}: no matching outstanding balance on the current ledger.`);
      continue;
    }
    if (amount > match.amountOwed) {
      errors.push(`${label}: amount ₹${amount.toLocaleString("en-IN")} exceeds outstanding ₹${match.amountOwed.toLocaleString("en-IN")}.`);
      continue;
    }
    pending.push({ employeeId, employeeName, employeeBranch, amount });
  }

  const totalPaid = pending.reduce((sum, p) => sum + p.amount, 0);

  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const p of pending) {
      await client.query(
        `insert into bp_referral_payouts (employee_id, employee_name, employee_branch, amount, paid_by)
         values ($1, $2, $3, $4, $5)`,
        [p.employeeId, p.employeeName, p.employeeBranch, p.amount, uploadedBy],
      );
    }
    await client.query(
      `insert into bp_referral_payout_uploads
         (source_file_name, file_sha256, uploaded_by, matched_count, skipped_count, error_count, total_amount)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [sourceFileName, fileSha256, uploadedBy, pending.length, skipped, errors.length, totalPaid],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }

  return { matched: pending.length, skipped, errors, totalPaid };
}
