import "server-only";
import { pool } from "@/lib/db";
import { deriveCeCallUpdate, indiaDate, type CeCallStatus, type CeFollowUpFilter, type CeStatus } from "../ce/rules";
import { amcMilestoneDueDate, mergeAmcMileage, type AmcMileageSource } from "./rules";

function dateOnly(value: unknown): string {
  return String(value ?? "").slice(0, 10);
}

// "MRS follow-up already scheduled" never applies here — same reasoning as
// ce_conquest_workflow's own status check (an AMC lead was never on TKM's
// N-9/MRS list to begin with).
export const AMC_LEAD_STATUSES: CeStatus[] = ([
  "New", "Attempted", "Connected", "Follow-up", "Appointment booked",
  "Converted", "Vehicle sold", "Serviced elsewhere", "Not interested", "Unreachable",
]) as CeStatus[];

export type AmcLeadMilestoneSummary = {
  overdueCount: number;
  upcomingCount: number;
  pastExpiryCount: number;
  noDataCount: number;
  /** Earliest projected due date among this contract's pending milestones
   * that we could project at all (null-dueDate ones excluded) — null when
   * none could be projected. Used to sort the list most-urgent first. */
  nearestDueDate: string | null;
};

export type AmcLeadListRow = {
  contractId: string;
  amcSaleId: string;
  vin: string;
  dealerCode: string;
  dealerName: string | null;
  customerName: string | null;
  contactNumber: string | null;
  model: string | null;
  purchaseDate: string;
  expiryDate: string;
  status: CeStatus;
  nextFollowUpDate: string | null;
  attemptCount: number;
  assignedTo: string | null;
} & AmcLeadMilestoneSummary;

/** One row per pending milestone, joined to the vehicle's latest known
 * mileage (ce_leads' N-chain) for the due-date projection — see
 * src/lib/amc/rules.ts for why that's the input it needs. Computed in SQL
 * (not loaded raw then reduced in JS) because the list page needs the
 * aggregated counts for filtering/sorting across thousands of contracts;
 * amcMilestoneDueDate itself still runs in JS per milestone (pure
 * function, no SQL equivalent worth writing for logic this small). */
async function dueSummaryByContract(contractIds: string[]): Promise<Map<string, AmcLeadMilestoneSummary>> {
  if (contractIds.length === 0) return new Map();
  const { rows } = await pool.query<{
    amc_contract_id: string;
    purchase_date: string;
    expiry_date: string;
    milestone_km: string;
    n_mileage: string | null;
    n_report_date: string | null;
    manual_mileage: string | null;
    manual_mileage_date: string | null;
    visit_mileage: string | null;
    visit_date: string | null;
  }>(
    `select c.id as amc_contract_id, c.purchase_date::text, c.expiry_date::text, m.milestone_km,
            l.n_mileage, l.n_report_date::text,
            w.manual_mileage, w.manual_mileage_date::text,
            sv.mileage_km as visit_mileage, sv.service_date as visit_date
     from amc_pm_milestones m
     join amc_contracts c on c.id = m.amc_contract_id
     join amc_lead_workflow w on w.amc_contract_id = c.id
     left join ce_leads l on l.vin = c.vin
     left join lateral (
       select v.mileage_km, v.service_date::text as service_date
       from amc_service_visits v
       where v.amc_contract_id = c.id and v.mileage_km is not null
       order by v.service_date desc, v.mileage_km desc, v.id desc
       limit 1
     ) sv on true
     where m.amc_contract_id = any($1::bigint[]) and m.status = 'pending'`,
    [contractIds],
  );

  const summaries = new Map<string, AmcLeadMilestoneSummary>();
  for (const row of rows) {
    const reading = mergeAmcMileage(
      row.n_mileage === null ? null : Number(row.n_mileage), row.n_report_date,
      row.manual_mileage === null ? null : Number(row.manual_mileage), row.manual_mileage_date,
      row.visit_mileage === null ? null : Number(row.visit_mileage), row.visit_date,
    );
    const due = amcMilestoneDueDate({
      purchaseDate: row.purchase_date,
      expiryDate: row.expiry_date,
      milestoneKm: Number(row.milestone_km),
      currentMileage: reading?.mileage ?? null,
      currentMileageDate: reading?.date ?? null,
    });
    const existing = summaries.get(row.amc_contract_id) ?? { overdueCount: 0, upcomingCount: 0, pastExpiryCount: 0, noDataCount: 0, nearestDueDate: null };
    if (due.dueDate === null) {
      existing.noDataCount++;
    } else {
      if (due.isOverdueByUsage) existing.overdueCount++;
      else existing.upcomingCount++;
      if (due.pastExpiry) existing.pastExpiryCount++;
      if (existing.nearestDueDate === null || due.dueDate < existing.nearestDueDate) existing.nearestDueDate = due.dueDate;
    }
    summaries.set(row.amc_contract_id, existing);
  }
  return summaries;
}

export type AmcUrgencyFilter = "overdue" | "past_expiry" | "upcoming";

/** Mirrors loadConquestLeadPage's shape — see that function's doc comment
 * for why this is a separate module from ce_leads/ce_lead_workflow. Active
 * contracts only (expiry_date >= today); the due-date summary is computed
 * for every active contract with at least one pending milestone, then
 * filtered/sorted/paginated in JS — the company only has ~19k active
 * contracts at a time (see the 2026-12-05 import), so this is simpler than
 * pushing the whole projection into SQL and still fast enough. */
export async function loadAmcLeadPage(options: {
  today: string;
  query?: string;
  statuses?: CeStatus[];
  urgency?: AmcUrgencyFilter[];
  dealers?: string[];
  assignedTo?: string;
  page?: number;
  limit?: number;
}) {
  const values: unknown[] = [options.today];
  const where = ["c.expiry_date >= $1::date"];
  if (options.assignedTo) {
    values.push(options.assignedTo);
    where.push(`w.assigned_to = $${values.length}`);
  }
  if (options.dealers?.length) {
    values.push(options.dealers);
    where.push(`c.dealer_code = any($${values.length}::text[])`);
  }
  if (options.query) {
    values.push(`%${options.query}%`);
    where.push(`(c.customer_name ilike $${values.length} or c.vin ilike $${values.length} or c.amc_sale_id ilike $${values.length} or l.contact_number ilike $${values.length})`);
  }
  if (options.statuses?.length) {
    values.push(options.statuses);
    where.push(`w.status = any($${values.length}::text[])`);
  }
  const clause = where.join(" and ");

  const { rows } = await pool.query(
    `select c.id as contract_id, c.amc_sale_id, c.vin, c.dealer_code, c.dealer_name, c.customer_name, c.model,
            c.purchase_date::text, c.expiry_date::text,
            l.contact_number,
            w.status, w.next_follow_up_date::text, w.attempt_count, w.assigned_to
     from amc_contracts c
     join amc_lead_workflow w on w.amc_contract_id = c.id
     left join ce_leads l on l.vin = c.vin
     where ${clause}`,
    values,
  );

  const summaries = await dueSummaryByContract(rows.map((r) => String(r.contract_id)));

  let allRows: AmcLeadListRow[] = rows.map((row) => {
    const summary = summaries.get(String(row.contract_id)) ?? { overdueCount: 0, upcomingCount: 0, pastExpiryCount: 0, noDataCount: 0, nearestDueDate: null };
    return {
      contractId: String(row.contract_id),
      amcSaleId: row.amc_sale_id,
      vin: row.vin,
      dealerCode: row.dealer_code,
      dealerName: row.dealer_name,
      customerName: row.customer_name,
      contactNumber: row.contact_number,
      model: row.model,
      purchaseDate: dateOnly(row.purchase_date),
      expiryDate: dateOnly(row.expiry_date),
      status: row.status,
      nextFollowUpDate: row.next_follow_up_date ? dateOnly(row.next_follow_up_date) : null,
      attemptCount: Number(row.attempt_count),
      assignedTo: row.assigned_to,
      ...summary,
    };
  });

  // Only a contract with at least one pending milestone we could project
  // is a "lead" worth showing — a contract with nothing pending, or
  // nothing we can project a date for, has nothing to call about today.
  allRows = allRows.filter((r) => r.overdueCount + r.upcomingCount + r.pastExpiryCount > 0);

  if (options.urgency?.length) {
    const want = new Set(options.urgency);
    allRows = allRows.filter((r) => (want.has("overdue") && r.overdueCount > 0) || (want.has("past_expiry") && r.pastExpiryCount > 0) || (want.has("upcoming") && r.upcomingCount > 0 && r.overdueCount === 0));
  }

  allRows.sort((a, b) => {
    // Past-expiry-at-risk leads first (they lapse soonest), then earliest
    // due date, nulls (nothing projectable) last.
    if (a.pastExpiryCount > 0 !== b.pastExpiryCount > 0) return a.pastExpiryCount > 0 ? -1 : 1;
    if (a.nearestDueDate === null) return 1;
    if (b.nearestDueDate === null) return -1;
    return a.nearestDueDate.localeCompare(b.nearestDueDate);
  });

  const totalCount = allRows.length;
  const dealers = [...new Set(rows.map((r) => String(r.dealer_code)))].sort();
  const statusCounts: Partial<Record<CeStatus, number>> = {};
  for (const row of allRows) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
  const urgencyCounts = {
    overdue: allRows.filter((r) => r.overdueCount > 0).length,
    past_expiry: allRows.filter((r) => r.pastExpiryCount > 0).length,
    upcoming: allRows.filter((r) => r.upcomingCount > 0 && r.overdueCount === 0).length,
  };

  const page = Math.max(1, options.page ?? 1);
  const limit = options.limit ?? 50;
  const pageRows = allRows.slice((page - 1) * limit, page * limit);

  return {
    rows: pageRows,
    total: totalCount,
    page,
    pageCount: Math.max(1, Math.ceil(totalCount / limit)),
    dealers,
    statusCounts,
    urgencyCounts,
  };
}

export type AmcMilestoneDetail = { km: number; status: "pending" | "completed"; reconciledAt: string | null; dueDate: string | null; isOverdueByUsage: boolean; pastExpiry: boolean };

export type AmcLeadDetail = Omit<AmcLeadListRow, keyof AmcLeadMilestoneSummary> & {
  milestones: AmcMilestoneDetail[];
  /** The merged figure (DMS vs manual correction, most-recent-date wins —
   * see mergeAmcMileage) actually driving the due-date projection above. */
  currentMileage: number | null;
  currentMileageDate: string | null;
  currentMileageSource: AmcMileageSource | null;
  amountPaid: number | null;
  amountUtilized: number | null;
  /** The manual correction's own raw fields (not the merged figure) — for
   * the correction form's defaults and the "last corrected by" caption. */
  manualMileage: number | null;
  manualMileageDate: string | null;
  manualMileageNote: string | null;
  manualMileageRecordedBy: string | null;
  manualMileageRecordedAt: string | null;
};

export type AmcLeadActivityItem = {
  id: string;
  previousStatus: string;
  status: string;
  nextFollowUpDate: string | null;
  note: string;
  attemptNumber: number | null;
  callStatus: CeCallStatus | null;
  outcome: string | null;
  author: string;
  createdAt: string;
};

export type AmcServiceVisitVisited = "came_in" | "went_elsewhere" | "skipped";

export type AmcServiceVisitItem = {
  id: string;
  serviceDate: string;
  mileageKm: number | null;
  visited: AmcServiceVisitVisited;
  dealerName: string | null;
  milestoneKm: number | null;
  note: string | null;
  source: "branch" | "ce";
  recordedBy: string;
  recordedAt: string;
};

export async function loadAmcLead(contractId: string): Promise<{ lead: AmcLeadDetail; activity: AmcLeadActivityItem[]; serviceVisits: AmcServiceVisitItem[] } | null> {
  const [leadResult, milestoneResult, activityResult, visitsResult] = await Promise.all([
    pool.query(
      `select c.id as contract_id, c.amc_sale_id, c.vin, c.dealer_code, c.dealer_name, c.customer_name, c.model,
              c.purchase_date::text, c.expiry_date::text, c.amount_paid, c.amount_utilized,
              l.contact_number, l.n_mileage, l.n_report_date::text,
              w.status, w.next_follow_up_date::text, w.attempt_count, w.assigned_to,
              w.manual_mileage, w.manual_mileage_date::text, w.manual_mileage_note,
              w.manual_mileage_recorded_by, w.manual_mileage_recorded_at,
              sv.mileage_km as visit_mileage, sv.service_date as visit_date
       from amc_contracts c
       join amc_lead_workflow w on w.amc_contract_id = c.id
       left join ce_leads l on l.vin = c.vin
       left join lateral (
         select v.mileage_km, v.service_date::text as service_date
         from amc_service_visits v
         where v.amc_contract_id = c.id and v.mileage_km is not null
         order by v.service_date desc, v.mileage_km desc, v.id desc
         limit 1
       ) sv on true
       where c.id = $1`,
      [contractId],
    ),
    pool.query<{ milestone_km: string; status: "pending" | "completed"; reconciled_at: string | null }>(
      `select milestone_km, status, reconciled_at from amc_pm_milestones where amc_contract_id = $1 order by milestone_km`,
      [contractId],
    ),
    pool.query("select * from amc_lead_activity where amc_contract_id = $1 order by created_at desc, id desc", [contractId]),
    pool.query("select * from amc_service_visits where amc_contract_id = $1 order by service_date desc, id desc", [contractId]),
  ]);
  const row = leadResult.rows[0];
  if (!row) return null;

  const manualMileage = row.manual_mileage === null ? null : Number(row.manual_mileage);
  const manualMileageDate: string | null = row.manual_mileage_date;
  const reading = mergeAmcMileage(
    row.n_mileage === null ? null : Number(row.n_mileage), row.n_report_date,
    manualMileage, manualMileageDate,
    row.visit_mileage === null ? null : Number(row.visit_mileage), row.visit_date,
  );
  const currentMileage = reading?.mileage ?? null;
  const currentMileageDate = reading?.date ?? null;
  const milestones: AmcMilestoneDetail[] = milestoneResult.rows.map((m) => {
    const km = Number(m.milestone_km);
    const reconciledAt = m.reconciled_at ? new Date(m.reconciled_at).toISOString() : null;
    if (m.status === "completed") return { km, status: "completed", reconciledAt, dueDate: null, isOverdueByUsage: false, pastExpiry: false };
    const due = amcMilestoneDueDate({ purchaseDate: dateOnly(row.purchase_date), expiryDate: dateOnly(row.expiry_date), milestoneKm: km, currentMileage, currentMileageDate });
    return { km, status: "pending", reconciledAt, ...due };
  });

  return {
    lead: {
      contractId: String(row.contract_id),
      amcSaleId: row.amc_sale_id,
      vin: row.vin,
      dealerCode: row.dealer_code,
      dealerName: row.dealer_name,
      customerName: row.customer_name,
      contactNumber: row.contact_number,
      model: row.model,
      purchaseDate: dateOnly(row.purchase_date),
      expiryDate: dateOnly(row.expiry_date),
      status: row.status,
      nextFollowUpDate: row.next_follow_up_date ? dateOnly(row.next_follow_up_date) : null,
      attemptCount: Number(row.attempt_count),
      assignedTo: row.assigned_to,
      amountPaid: row.amount_paid === null ? null : Number(row.amount_paid),
      amountUtilized: row.amount_utilized === null ? null : Number(row.amount_utilized),
      currentMileage,
      currentMileageDate,
      currentMileageSource: reading?.source ?? null,
      manualMileage,
      manualMileageDate,
      manualMileageNote: row.manual_mileage_note,
      manualMileageRecordedBy: row.manual_mileage_recorded_by,
      manualMileageRecordedAt: row.manual_mileage_recorded_at ? new Date(row.manual_mileage_recorded_at).toISOString() : null,
      milestones,
    },
    activity: activityResult.rows.map((item) => ({
      id: String(item.id),
      previousStatus: item.previous_status,
      status: item.status,
      nextFollowUpDate: item.next_follow_up_date ? dateOnly(item.next_follow_up_date) : null,
      note: item.note,
      attemptNumber: item.attempt_number === null ? null : Number(item.attempt_number),
      callStatus: item.call_status,
      outcome: item.outcome,
      author: item.author,
      createdAt: new Date(item.created_at).toISOString(),
    })),
    serviceVisits: visitsResult.rows.map((v) => ({
      id: String(v.id),
      serviceDate: dateOnly(v.service_date),
      mileageKm: v.mileage_km === null ? null : Number(v.mileage_km),
      visited: v.visited,
      dealerName: v.dealer_name,
      milestoneKm: v.milestone_km === null ? null : Number(v.milestone_km),
      note: v.note,
      source: v.source,
      recordedBy: v.recorded_by,
      recordedAt: new Date(v.recorded_at).toISOString(),
    })),
  };
}

/** The per-visit Service Info log's save action (2026-12-17, at the user's
 * request) — append-only, kept alongside (not replacing) recordAmcManual
 * Mileage, same dealer-scope guard. mileage_km is required unless
 * visited is 'skipped' (nothing to log an odometer reading for if the
 * customer never went anywhere) — see db/schema.sql's amc_service_visits
 * comment. Nothing to recompute/cascade here either — same reasoning as
 * recordAmcManualMileage, mergeAmcMileage just picks it up on the next
 * read if it's the newest reading. */
export async function recordAmcServiceVisit(input: {
  contractId: string;
  serviceDate: string;
  mileageKm: number | null;
  visited: AmcServiceVisitVisited;
  dealerName: string | null;
  milestoneKm: number | null;
  note: string | null;
  source: "branch" | "ce";
  username: string;
  requireAssignedTo?: string;
  requireDealerCode?: string;
}) {
  if (input.visited !== "skipped") {
    if (input.mileageKm === null || !Number.isFinite(input.mileageKm) || input.mileageKm < 0) throw new Error("Enter a valid mileage.");
  }
  if (input.note && input.note.length > 500) throw new Error("Keep the note to 500 characters or fewer.");
  if (input.visited === "went_elsewhere" && !input.dealerName?.trim()) throw new Error("Enter where the service was done.");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const current = await client.query<{ assigned_to: string | null; dealer_code: string }>(
      `select w.assigned_to, c.dealer_code
       from amc_lead_workflow w join amc_contracts c on c.id = w.amc_contract_id
       where w.amc_contract_id = $1 for update of w`,
      [input.contractId],
    );
    if (!current.rows[0]) throw new Error("Lead not found.");
    if (input.requireAssignedTo && current.rows[0].assigned_to !== input.requireAssignedTo) throw new Error("This lead isn't assigned to you.");
    if (input.requireDealerCode && current.rows[0].dealer_code !== input.requireDealerCode) throw new Error("This lead isn't at your dealership.");
    await client.query(
      `insert into amc_service_visits
       (amc_contract_id, service_date, mileage_km, visited, dealer_name, milestone_km, note, source, recorded_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        input.contractId, input.serviceDate, input.visited === "skipped" ? null : input.mileageKm, input.visited,
        input.dealerName?.trim() || null, input.milestoneKm, input.note?.trim() || null, input.source, input.username,
      ],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Mirrors updateConquestLead exactly (same deriveCeCallUpdate state
 * machine), against the AMC tables instead. requireDealerCode is the
 * branch-role equivalent of requireAssignedTo (2026-12-10, at the user's
 * request — branches can now log calls on their own leads too): a branch
 * account has no "assigned_to" of its own, so it's restricted to its own
 * dealer's contracts instead, checked here inside the same locked
 * transaction rather than trusting the page's own notFound() gate. */
export async function updateAmcLead(input: {
  contractId: string;
  callStatus: string;
  outcome: string;
  nextFollowUpDate: string | null;
  note: string;
  username: string;
  requireAssignedTo?: string;
  requireDealerCode?: string;
}) {
  if (!input.note.trim()) throw new Error("What the customer said is required.");
  if (input.note.length > 2_000) throw new Error("Keep the customer response to 2,000 characters or fewer.");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const current = await client.query<{ status: CeStatus; attempt_count: number; assigned_to: string | null; dealer_code: string }>(
      `select w.status, w.attempt_count, w.assigned_to, c.dealer_code
       from amc_lead_workflow w join amc_contracts c on c.id = w.amc_contract_id
       where w.amc_contract_id = $1 for update of w`,
      [input.contractId],
    );
    if (!current.rows[0]) throw new Error("Lead not found.");
    if (input.requireAssignedTo && current.rows[0].assigned_to !== input.requireAssignedTo) throw new Error("This lead isn't assigned to you.");
    if (input.requireDealerCode && current.rows[0].dealer_code !== input.requireDealerCode) throw new Error("This lead isn't at your dealership.");
    const next = deriveCeCallUpdate({
      currentAttemptCount: Number(current.rows[0].attempt_count),
      callStatus: input.callStatus,
      outcome: input.outcome,
      followUpDate: input.nextFollowUpDate,
      today: indiaDate(),
    });
    await client.query(
      `update amc_lead_workflow set status = $2, next_follow_up_date = $3, attempt_count = $4,
       latest_call_status = $5, latest_outcome = $6, last_editor = $7, updated_at = now() where amc_contract_id = $1`,
      [input.contractId, next.status, next.nextFollowUpDate, next.attemptCount, next.callStatus, next.outcome, input.username],
    );
    await client.query(
      `insert into amc_lead_activity
       (amc_contract_id, previous_status, status, next_follow_up_date, note, attempt_number, call_status, outcome, author)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [input.contractId, current.rows[0].status, next.status, next.nextFollowUpDate, input.note.trim(), next.attemptCount, next.callStatus, next.outcome, input.username],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** The manual "serviced elsewhere" mileage correction (2026-12-10, at the
 * user's request) — a single overwritable latest value (confirmed with the
 * user, not an append-only log like amc_lead_activity), its own save
 * action independent of logging a call (also confirmed). Same dealer-scope
 * guard as updateAmcLead's requireDealerCode, checked inside the write
 * path itself. The written value only ever changes what mergeAmcMileage
 * computes on the next read — there's nothing to recompute/cascade here. */
export async function recordAmcManualMileage(input: {
  contractId: string;
  mileage: number;
  serviceDate: string;
  note: string | null;
  username: string;
  requireAssignedTo?: string;
  requireDealerCode?: string;
}) {
  if (!Number.isFinite(input.mileage) || input.mileage < 0) throw new Error("Enter a valid mileage.");
  if (input.note && input.note.length > 500) throw new Error("Keep the note to 500 characters or fewer.");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const current = await client.query<{ assigned_to: string | null; dealer_code: string }>(
      `select w.assigned_to, c.dealer_code
       from amc_lead_workflow w join amc_contracts c on c.id = w.amc_contract_id
       where w.amc_contract_id = $1 for update of w`,
      [input.contractId],
    );
    if (!current.rows[0]) throw new Error("Lead not found.");
    if (input.requireAssignedTo && current.rows[0].assigned_to !== input.requireAssignedTo) throw new Error("This lead isn't assigned to you.");
    if (input.requireDealerCode && current.rows[0].dealer_code !== input.requireDealerCode) throw new Error("This lead isn't at your dealership.");
    await client.query(
      `update amc_lead_workflow set manual_mileage = $2, manual_mileage_date = $3, manual_mileage_note = $4,
       manual_mileage_recorded_by = $5, manual_mileage_recorded_at = now() where amc_contract_id = $1`,
      [input.contractId, input.mileage, input.serviceDate, input.note?.trim() || null, input.username],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Mirrors assignConquestLeadsEvenly — same round-robin rule. */
export async function assignAmcLeadsEvenly(input: { contractIds: string[]; agents: string[] }): Promise<{ assignedCount: number }> {
  if (input.contractIds.length === 0 || input.agents.length === 0) return { assignedCount: 0 };
  const assignments = input.contractIds.map((id, i) => ({ id, assigned_to: input.agents[i % input.agents.length] }));
  await pool.query(
    `update amc_lead_workflow w set assigned_to = a.assigned_to
     from jsonb_to_recordset($1::jsonb) as a(id bigint, assigned_to text)
     where w.amc_contract_id = a.id`,
    [JSON.stringify(assignments)],
  );
  return { assignedCount: assignments.length };
}

export type AmcBulkLeadLookup = {
  contractId: string;
  amcSaleId: string;
  customerName: string | null;
  status: CeStatus;
  attemptCount: number;
  latestOutcome: string | null;
  /** IST calendar date (YYYY-MM-DD) the workflow row was last touched —
   * just what the bulk-upload duplicate-warning heuristic needs, mirrors
   * CeConquestBulkLeadLookup. */
  updatedDateIst: string;
  assignedTo: string | null;
};

/** One batched lookup for the whole sheet instead of one query per row —
 * mirrors loadConquestLeadsForBulkUpdate, keyed by AMC Sale ID (unique,
 * human-readable, and already the reupload's own join key — see
 * src/lib/amc/bulk-update.ts) rather than the numeric contract id. */
export async function loadAmcLeadsForBulkUpdate(amcSaleIds: string[]): Promise<Map<string, AmcBulkLeadLookup>> {
  if (amcSaleIds.length === 0) return new Map();
  const { rows } = await pool.query<{
    contract_id: string;
    amc_sale_id: string;
    customer_name: string | null;
    status: CeStatus;
    attempt_count: number;
    latest_outcome: string | null;
    updated_date_ist: string;
    assigned_to: string | null;
  }>(
    `select c.id as contract_id, c.amc_sale_id, c.customer_name,
            w.status, w.attempt_count, w.latest_outcome, w.assigned_to,
            (w.updated_at at time zone 'Asia/Kolkata')::date::text as updated_date_ist
     from amc_contracts c join amc_lead_workflow w on w.amc_contract_id = c.id
     where c.amc_sale_id = any($1::text[])`,
    [amcSaleIds],
  );
  const map = new Map<string, AmcBulkLeadLookup>();
  for (const row of rows) {
    map.set(row.amc_sale_id, {
      contractId: String(row.contract_id),
      amcSaleId: row.amc_sale_id,
      customerName: row.customer_name,
      status: row.status,
      attemptCount: Number(row.attempt_count),
      latestOutcome: row.latest_outcome,
      updatedDateIst: row.updated_date_ist,
      assignedTo: row.assigned_to,
    });
  }
  return map;
}

/** Mirrors logCeConquestBulkApplyResults — same shape, amc_sale_id in
 * place of lead_id. */
export async function logCeAmcBulkApplyResults(results: { rowNumber: number; amcSaleId: string; success: boolean; message: string }[], username: string, fileName?: string): Promise<void> {
  if (results.length === 0) return;
  const values: unknown[] = [];
  const tuples = results.map((r, i) => {
    const base = i * 6;
    values.push(username, fileName ?? null, r.rowNumber, r.amcSaleId, r.success, r.message);
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
  });
  await pool.query(
    `insert into ce_amc_bulk_apply_log (uploaded_by, file_name, row_number, amc_sale_id, success, message) values ${tuples.join(", ")}`,
    values,
  );
}

export type AmcDealerReminderRow = {
  contractId: string;
  amcSaleId: string;
  vin: string;
  customerName: string | null;
  contactNumber: string | null;
  model: string | null;
  expiryDate: string;
} & AmcLeadMilestoneSummary;

/** The dealer-facing (branch role) read-only reminder list — same due-date
 * logic as the CE list above, scoped to one dealer, no workflow/call
 * tracking (that's CE's job; a branch account can see the same figures
 * and call, but there's nothing here for them to "save" — see the AMC
 * feature's design discussion). */
export async function loadAmcDealerReminders(dealerCode: string, today: string): Promise<{ rows: AmcDealerReminderRow[]; pastExpiryCount: number; overdueCount: number }> {
  const { rows } = await pool.query(
    `select c.id as contract_id, c.amc_sale_id, c.vin, c.customer_name, c.model, c.expiry_date::text,
            l.contact_number
     from amc_contracts c
     left join ce_leads l on l.vin = c.vin
     where c.dealer_code = $1 and c.expiry_date >= $2::date`,
    [dealerCode, today],
  );
  const summaries = await dueSummaryByContract(rows.map((r) => String(r.contract_id)));

  const allRows: AmcDealerReminderRow[] = rows
    .map((row) => {
      const summary = summaries.get(String(row.contract_id)) ?? { overdueCount: 0, upcomingCount: 0, pastExpiryCount: 0, noDataCount: 0, nearestDueDate: null };
      return {
        contractId: String(row.contract_id),
        amcSaleId: row.amc_sale_id,
        vin: row.vin,
        customerName: row.customer_name,
        contactNumber: row.contact_number,
        model: row.model,
        expiryDate: dateOnly(row.expiry_date),
        ...summary,
      };
    })
    .filter((r) => r.overdueCount + r.upcomingCount + r.pastExpiryCount > 0)
    .sort((a, b) => {
      if (a.pastExpiryCount > 0 !== b.pastExpiryCount > 0) return a.pastExpiryCount > 0 ? -1 : 1;
      if (a.nearestDueDate === null) return 1;
      if (b.nearestDueDate === null) return -1;
      return a.nearestDueDate.localeCompare(b.nearestDueDate);
    });

  return {
    rows: allRows,
    pastExpiryCount: allRows.filter((r) => r.pastExpiryCount > 0).length,
    overdueCount: allRows.filter((r) => r.overdueCount > 0).length,
  };
}

export type { CeFollowUpFilter };
