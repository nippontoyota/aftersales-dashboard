import "server-only";
import * as XLSX from "xlsx";
import {
  deriveCeCallUpdate,
  invalidCeFollowUpDateReason,
  outcomeNeedsDate,
  resolveCeBulkOutcome,
  type CeCallOutcome,
  type CeCallStatus,
  type CeStatus,
} from "../ce/rules";
import { loadAmcLeadsForBulkUpdate, updateAmcLead, type AmcBulkLeadLookup } from "./store";

/** AMC's own "download, call offline, reupload" workflow (2026-12-10, at
 * the user's request) — same idea as Conquest's version
 * (src/lib/ce/conquest-bulk-update.ts), keyed by each row's AMC Sale ID
 * instead of a Lead ID/VIN: it's unique, already shown on screen, and
 * already one of the fields /ce/amc searches by. Every row runs through
 * the exact same updateAmcLead function the single-lead form uses, so the
 * result is indistinguishable from doing it by hand. Generous, not a real
 * limit at any plausible daily volume — just enough to reject a garbage
 * file outright. */
const MAX_ROWS = 5_000;

export type CeAmcBulkRow = {
  rowNumber: number;
  amcSaleId: string;
  customerName: string | null;
  currentStatus: CeStatus | null;
  outcomeRaw: string;
  callStatus: CeCallStatus | null;
  outcome: CeCallOutcome | null;
  /** What the lead's status would become — informational only (preview
   * convenience); the actual write always recomputes this fresh against
   * whatever the lead's attempt count is at apply time. */
  newStatus: CeStatus | null;
  nextFollowUpDate: string | null;
  note: string;
  /** Blocks this row from being applied. */
  error: string | null;
  /** Doesn't block applying — just flagged for a second look (most
   * notably the "this looks like it was already done today" check). */
  warning: string | null;
  /** No outcome typed in yet — left for later, not a mistake. */
  empty: boolean;
};

function normalizeHeader(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function text(value: unknown): string {
  return String(value ?? "").trim();
}

function isoFromParts(year: number, month: number, day: number): string | null {
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Same date-cell handling as mrs-bulk-update.ts's parseBulkDateCell — kept
 * in sync by hand since the two modules are otherwise independent. */
function parseBulkDateCell(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    return isoFromParts(parsed.y, parsed.m, parsed.d);
  }
  const str = text(value);
  if (!str) return null;
  const ddmmyyyy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(str);
  if (ddmmyyyy) return isoFromParts(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]), Number(ddmmyyyy[1]));
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (iso) return isoFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return null;
}

type RawRow = { rowNumber: number; amcSaleId: string; outcomeRaw: string; dateRaw: unknown; note: string };

/** Finds whichever sheet has the columns this upload needs (matching by
 * header text, not position or sheet name), same tolerant approach as
 * mrs-bulk-update.ts's readBulkWorkbook. */
function readBulkWorkbook(buffer: Buffer): RawRow[] {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  let rows: unknown[][] | null = null;
  let indexes: Map<string, number> | null = null;

  for (const name of workbook.SheetNames) {
    const candidate = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: null, raw: true, blankrows: false });
    const header = (candidate[0] ?? []).map(normalizeHeader);
    if (header.includes("amc sale id") && header.some((h) => h.includes("outcome"))) {
      rows = candidate;
      indexes = new Map(header.map((value, index) => [value, index]));
      break;
    }
  }
  if (!rows || !indexes) throw new Error('Could not find a sheet with "AMC Sale ID" and "Outcome" columns — use the file from "Download Excel" without renaming its headers.');
  if (rows.length - 1 > MAX_ROWS) throw new Error(`Sheet has more than ${MAX_ROWS.toLocaleString()} data rows — split it into smaller batches.`);

  const idCol = indexes.get("amc sale id")!;
  const outcomeHeader = [...indexes.keys()].find((h) => h.includes("outcome"))!;
  const dateHeader = [...indexes.keys()].find((h) => h.includes("follow-up") || h.includes("appointment"));
  const noteHeader = [...indexes.keys()].find((h) => h.includes("note"));
  const outcomeCol = indexes.get(outcomeHeader)!;
  const dateCol = dateHeader !== undefined ? indexes.get(dateHeader)! : undefined;
  const noteCol = noteHeader !== undefined ? indexes.get(noteHeader)! : undefined;

  const result: RawRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const source = rows[i] ?? [];
    const amcSaleId = text(source[idCol]);
    const outcomeRaw = text(source[outcomeCol]);
    const dateRaw = dateCol !== undefined ? source[dateCol] : null;
    const note = noteCol !== undefined ? text(source[noteCol]) : "";
    if (!amcSaleId && !outcomeRaw && !text(dateRaw) && !note) continue;
    result.push({ rowNumber: i + 1, amcSaleId, outcomeRaw, dateRaw, note });
  }
  return result;
}

function buildRow(raw: RawRow, lookup: Map<string, AmcBulkLeadLookup>, context: { today: string; holidays: ReadonlySet<string>; requireAssignedTo?: string }): CeAmcBulkRow {
  const base = { rowNumber: raw.rowNumber, amcSaleId: raw.amcSaleId, outcomeRaw: raw.outcomeRaw, note: raw.note };
  const blocked = (error: string, lead?: AmcBulkLeadLookup): CeAmcBulkRow => ({
    ...base,
    customerName: lead?.customerName ?? null,
    currentStatus: lead?.status ?? null,
    callStatus: null,
    outcome: null,
    newStatus: null,
    nextFollowUpDate: null,
    error,
    warning: null,
    empty: false,
  });

  if (!raw.amcSaleId) return blocked("Missing AMC Sale ID.");
  const lead = lookup.get(raw.amcSaleId);
  if (!lead) return blocked("AMC Sale ID not found among active AMC leads.");

  if (!raw.outcomeRaw) {
    return { ...base, customerName: lead.customerName, currentStatus: lead.status, callStatus: null, outcome: null, newStatus: null, nextFollowUpDate: null, error: null, warning: null, empty: true };
  }
  if (context.requireAssignedTo && lead.assignedTo !== context.requireAssignedTo) return blocked("This lead isn't assigned to you.", lead);

  const resolution = resolveCeBulkOutcome(raw.outcomeRaw);
  // AMC's dropdown never offers the MRS-only shortcut (these leads were
  // never on an MRS list) — if someone typed it anyway, it's just as
  // invalid as any other unrecognized value.
  if (resolution.kind === "unrecognized" || resolution.kind === "mrs_follow_up_scheduled") {
    return blocked(`Unrecognized outcome "${raw.outcomeRaw}" — pick one of the dropdown values exactly.`, lead);
  }

  let nextFollowUpDate: string | null = null;
  let error: string | null = null;
  if (outcomeNeedsDate(resolution.outcome)) {
    const parsed = parseBulkDateCell(raw.dateRaw);
    if (!parsed) {
      error = `"${resolution.outcome}" needs a follow-up/appointment date — enter it as DD/MM/YYYY.`;
    } else {
      const reason = invalidCeFollowUpDateReason(parsed, context.holidays, context.today);
      if (reason) error = `Follow-up/appointment date ${reason}.`;
      else nextFollowUpDate = parsed;
    }
  }
  if (!error && !raw.note.trim()) error = "A note on what the customer said is required.";

  const warning = !error && lead.latestOutcome === resolution.outcome && lead.updatedDateIst === context.today
    ? "This lead's latest outcome already matches — possible duplicate upload?"
    : null;

  const newStatus = error ? null : deriveCeCallUpdate({ currentAttemptCount: lead.attemptCount, callStatus: resolution.callStatus, outcome: resolution.outcome, followUpDate: nextFollowUpDate, today: context.today }).status;

  return {
    ...base,
    customerName: lead.customerName,
    currentStatus: lead.status,
    callStatus: resolution.callStatus,
    outcome: resolution.outcome,
    newStatus,
    nextFollowUpDate,
    error,
    warning,
    empty: false,
  };
}

/** Shared by both the preview and apply routes so they can never drift —
 * apply re-parses and re-validates the same file from scratch rather than
 * trusting anything the client sent back from preview. */
export async function validateAmcBulkRows(buffer: Buffer, context: { today: string; holidays: ReadonlySet<string>; requireAssignedTo?: string }): Promise<CeAmcBulkRow[]> {
  const raw = readBulkWorkbook(buffer);
  if (raw.length === 0) return [];
  const amcSaleIds = [...new Set(raw.map((r) => r.amcSaleId).filter(Boolean))];
  const lookup = await loadAmcLeadsForBulkUpdate(amcSaleIds);
  return raw.map((row) => buildRow(row, lookup, context));
}

export type CeAmcBulkApplyResult = { rowNumber: number; amcSaleId: string; success: boolean; message: string };

/** Applies every row that came back error-free and non-empty, one at a
 * time — each row already has its own transaction inside updateAmcLead, so
 * a typo three rows from the end shouldn't undo the good ones ahead of it.
 * Needs the same lookup preview already built (by AMC Sale ID) to resolve
 * each row's underlying contract id — updateAmcLead itself still keys off
 * that, not the sale id. */
export async function applyAmcBulkRows(rows: CeAmcBulkRow[], username: string, requireAssignedTo?: string): Promise<CeAmcBulkApplyResult[]> {
  const results: CeAmcBulkApplyResult[] = [];
  const toApply = rows.filter((row) => !row.empty && !row.error);
  const lookup = await loadAmcLeadsForBulkUpdate([...new Set(toApply.map((r) => r.amcSaleId))]);

  for (const row of toApply) {
    const lead = lookup.get(row.amcSaleId);
    if (!lead) {
      results.push({ rowNumber: row.rowNumber, amcSaleId: row.amcSaleId, success: false, message: "AMC Sale ID not found among active AMC leads." });
      continue;
    }
    try {
      if (row.callStatus && row.outcome) {
        await updateAmcLead({ contractId: lead.contractId, callStatus: row.callStatus, outcome: row.outcome, nextFollowUpDate: row.nextFollowUpDate, note: row.note, username, requireAssignedTo });
      } else {
        continue;
      }
      results.push({ rowNumber: row.rowNumber, amcSaleId: row.amcSaleId, success: true, message: "Updated." });
    } catch (error) {
      results.push({ rowNumber: row.rowNumber, amcSaleId: row.amcSaleId, success: false, message: error instanceof Error ? error.message : "Could not update this lead." });
    }
  }
  return results;
}
