import { pool } from "../db";

export type BillDeskDocumentType = "service" | "accessories" | "amc" | "body_paint" | "parts_counter_sale" | "unknown";
export type BillDeskParseStatus = "ok" | "needs_review";

export type BillDeskBillRow = {
  billdeskBillId: string;
  branchCode: string | null;
  jobCardReference: string | null;
  invoiceReference: string | null;
  /** ISO `YYYY-MM-DD`, or null — BillDesk bills we've seen always carry one,
   * but the column itself is nullable. */
  invoiceDate: string | null;
  customerName: string | null;
  vehicleNo: string | null;
  documentType: BillDeskDocumentType;
  labourAmount: number | null;
  partsAmount: number | null;
  totalAmount: number | null;
  parseStatus: BillDeskParseStatus;
  parseNotes: string | null;
};

type BillDeskBillDbRow = {
  billdesk_bill_id: string;
  branch_code: string | null;
  job_card_reference: string | null;
  invoice_reference: string | null;
  invoice_date: string | null;
  customer_name: string | null;
  vehicle_no: string | null;
  document_type: BillDeskDocumentType;
  labour_amount: string | null;
  parts_amount: string | null;
  total_amount: string | null;
  parse_status: BillDeskParseStatus;
  parse_notes: string | null;
};

const COLUMNS =
  "billdesk_bill_id, branch_code, job_card_reference, invoice_reference, invoice_date::text as invoice_date, " +
  "customer_name, vehicle_no, document_type, labour_amount, parts_amount, total_amount, parse_status, parse_notes";

function toBillDeskBillRow(row: BillDeskBillDbRow): BillDeskBillRow {
  return {
    billdeskBillId: row.billdesk_bill_id,
    branchCode: row.branch_code,
    jobCardReference: row.job_card_reference,
    invoiceReference: row.invoice_reference,
    invoiceDate: row.invoice_date,
    customerName: row.customer_name,
    vehicleNo: row.vehicle_no,
    documentType: row.document_type,
    labourAmount: row.labour_amount === null ? null : Number(row.labour_amount),
    partsAmount: row.parts_amount === null ? null : Number(row.parts_amount),
    totalAmount: row.total_amount === null ? null : Number(row.total_amount),
    parseStatus: row.parse_status,
    parseNotes: row.parse_notes,
  };
}

/**
 * `branches` scopes the viewer's access (their own branch, their region's
 * branches, or omitted entirely for HQ/HQ viewer — never trusted from the
 * client, always computed server-side from the signed-in admin). `fromDate`/
 * `toDate` are inclusive ISO `YYYY-MM-DD` day bounds, both optional.
 */
export async function loadBillDeskBills(params: {
  branches?: readonly string[];
  fromDate?: string;
  toDate?: string;
}): Promise<BillDeskBillRow[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (params.branches) {
    values.push(params.branches as string[]);
    conditions.push(`branch_code = any($${values.length})`);
  }
  if (params.fromDate) {
    values.push(params.fromDate);
    conditions.push(`invoice_date >= $${values.length}`);
  }
  if (params.toDate) {
    values.push(params.toDate);
    conditions.push(`invoice_date <= $${values.length}`);
  }

  const where = conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";
  const { rows } = await pool.query<BillDeskBillDbRow>(
    `select ${COLUMNS} from billdesk_bills ${where} order by invoice_date desc nulls last, synced_at desc`,
    values,
  );
  return rows.map(toBillDeskBillRow);
}

/** Every branch_code actually present in billdesk_bills right now — drives
 * the branch filter's option list without hardcoding to today's single
 * pilot branch (MV01A). Excludes null (a "branchless" BillDesk account). */
export async function loadBillDeskBranches(): Promise<string[]> {
  const { rows } = await pool.query<{ branch_code: string }>(
    "select distinct branch_code from billdesk_bills where branch_code is not null order by branch_code",
  );
  return rows.map((r) => r.branch_code);
}
