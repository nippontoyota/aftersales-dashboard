import * as XLSX from "xlsx";

/**
 * AMC (Annual Maintenance Contract) periodic snapshot export — one row per
 * contract, not per transaction. Confirmed against the real
 * "New Smiles plus ... - Live.xlsx" export (36,832 rows, 2026-12-05):
 *
 * - "No.of PM Services issued" and "No.of PM Services Pending" are both
 *   comma-separated lists of KM checkpoints (e.g. ", 1000, 10000, 20000"),
 *   not counts despite the header names. They are byte-identical on 84% of
 *   rows (nothing serviced yet under this contract); on the rest, "Pending"
 *   is always a subset of "issued" — never a superset, never a disjoint
 *   list — so completed = issued minus pending.
 * - "AMC start KMs"/"AMC end KMs" equal min/max of the "issued" KM list on
 *   99% of rows. The ~1% that don't carry a handful of clearly bogus extra
 *   values mixed into the list (repeating constants like 42214/43233 that
 *   decode as Excel date serials circa 2015/2018, and other far-out-of-range
 *   numbers like 311011/850081) — a DMS export artifact, not real KM
 *   checkpoints. Any parsed value outside [start, end] is dropped for this
 *   reason, and start/end themselves are always force-included so a
 *   contract never ends up with zero milestones.
 * - 30 "AMC Sale ID" values appear twice in the file (confirmed: same VIN
 *   and dealer both times, the later row always showing equal or more
 *   progress — e.g. one more completed milestone and a higher utilized
 *   amount) — two snapshots of the same contract caught in one export, not
 *   a real duplicate sale. Keeps the later occurrence only.
 */

export type AmcMilestone = { km: number; status: "pending" | "completed" };

export type ParsedAmcContract = {
  amcSaleId: string;
  vin: string;
  groupCode: string | null;
  dealerCode: string;
  dealerName: string | null;
  zone: string | null;
  customerCode: string | null;
  customerName: string | null;
  model: string | null;
  purchaseDate: string; // ISO yyyy-mm-dd
  expiryDate: string;
  startKm: number;
  endKm: number;
  amountPaid: number | null;
  amountUtilized: number | null;
  milestones: AmcMilestone[];
};

export type ParseAmcResult = {
  rows: ParsedAmcContract[];
  sourceRowCount: number;
  skipped: { rowNumber: number; reason: string }[];
};

const text = (value: unknown): string => String(value ?? "").trim();

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.valueOf())) return null;
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    return `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
  }
  return null;
}

function toNumber(value: unknown): number | null {
  const str = text(value).replace(/,/g, "");
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function parseKmList(raw: unknown): number[] {
  return text(raw)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => Number(item))
    .filter((num) => Number.isFinite(num) && num >= 0);
}

/** See the module doc comment above for why this logic exists as it does. */
export function parseMilestones(issuedRaw: unknown, pendingRaw: unknown, startKm: number, endKm: number): AmcMilestone[] {
  const lo = Math.min(startKm, endKm);
  const hi = Math.max(startKm, endKm);
  const issued = new Set(parseKmList(issuedRaw).filter((num) => num >= lo && num <= hi));
  issued.add(lo);
  issued.add(hi);

  const pendingTokens = parseKmList(pendingRaw).filter((num) => num >= lo && num <= hi);
  const sameRawString = text(issuedRaw) === text(pendingRaw);
  const pending = sameRawString || pendingTokens.length === 0 ? issued : new Set(pendingTokens);

  return [...issued].sort((a, b) => a - b).map((km) => ({ km, status: pending.has(km) ? ("pending" as const) : ("completed" as const) }));
}

const REQUIRED_COLUMNS = ["Vin No", "Dealer", "AMC Sale ID", "AMC Purchase Date", "Expiry Date", "AMC start KMs", "AMC end KMs"];

export function parseAmcWorkbook(buffer: Buffer): ParseAmcResult {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheet = workbook.Sheets["Sheet1"];
  if (!sheet) throw new Error('AMC workbook has no "Sheet1".');
  const rawRows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  if (rawRows.length === 0) throw new Error("AMC workbook has no data rows.");
  for (const column of REQUIRED_COLUMNS) {
    if (!Object.prototype.hasOwnProperty.call(rawRows[0], column)) {
      throw new Error(`AMC workbook is missing required column "${column}".`);
    }
  }

  const byAmcSaleId = new Map<string, number>();
  const rows: ParsedAmcContract[] = [];
  const skipped: { rowNumber: number; reason: string }[] = [];

  rawRows.forEach((row, index) => {
    const rowNumber = index + 2; // header is row 1
    const vin = text(row["Vin No"]).toUpperCase();
    const amcSaleId = text(row["AMC Sale ID"]);
    const dealerCode = text(row["Dealer"]);
    const purchaseDate = toIsoDate(row["AMC Purchase Date"]);
    const expiryDate = toIsoDate(row["Expiry Date"]);
    const startKm = toNumber(row["AMC start KMs"]);
    const endKm = toNumber(row["AMC end KMs"]);

    if (!vin) return skipped.push({ rowNumber, reason: "missing Vin No" });
    if (!amcSaleId) return skipped.push({ rowNumber, reason: "missing AMC Sale ID" });
    if (!dealerCode) return skipped.push({ rowNumber, reason: "missing Dealer" });
    if (!purchaseDate) return skipped.push({ rowNumber, reason: "unparseable AMC Purchase Date" });
    if (!expiryDate) return skipped.push({ rowNumber, reason: "unparseable Expiry Date" });
    if (startKm === null) return skipped.push({ rowNumber, reason: "unparseable AMC start KMs" });
    if (endKm === null) return skipped.push({ rowNumber, reason: "unparseable AMC end KMs" });

    const existingIndex = byAmcSaleId.get(amcSaleId);
    if (existingIndex !== undefined) {
      skipped.push({ rowNumber: existingIndex, reason: `duplicate AMC Sale ID ${amcSaleId} — kept the later row (${rowNumber}) instead` });
      rows.splice(rows.findIndex((r) => r.amcSaleId === amcSaleId), 1);
    }
    byAmcSaleId.set(amcSaleId, rowNumber);

    rows.push({
      amcSaleId,
      vin,
      groupCode: text(row["Group"]) || null,
      dealerCode,
      dealerName: text(row["Dealer Name"]) || null,
      zone: text(row["Zone"]) || null,
      customerCode: text(row["Customer Code"]) || null,
      customerName: text(row["Customer Name"]) || null,
      model: text(row["Model"]) || null,
      purchaseDate,
      expiryDate,
      startKm,
      endKm,
      amountPaid: toNumber(row["Total AMC Amount Paid by Customer (Without Tax)"]),
      amountUtilized: toNumber(row["Total AMC Amount Utilized by Customer (Without Tax)"]),
      milestones: parseMilestones(row["No.of PM Services issued"], row["No.of PM Services Pending"], startKm, endKm),
    });
  });

  return { rows, sourceRowCount: rawRows.length, skipped };
}
