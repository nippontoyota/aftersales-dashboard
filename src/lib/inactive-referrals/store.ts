import { pool } from "@/lib/db";
import { listBranchCodes } from "@/lib/admin-store";
import { redirectBpOnlyBranchForInactiveReferral, resolveBranchCode } from "@/lib/bp-referrals/branch-match";
import { REGIONS, regionForBranch, type RegionName } from "@/lib/regions";
import { normalizeRoNo } from "./ro-normalize";
import { monthToRange, currentMonthKey, type MonthRange } from "@/lib/month-range";

export { monthToRange, currentMonthKey, type MonthRange };

export type InactiveReferralRow = {
  id: number;
  referralDate: string | null;
  vehicleRegNo: string;
  vehicleModel: string;
  customerName: string;
  customerPhone1: string;
  customerPhone2: string | null;
  customerAddress: string | null;
  referringEmployeeId: string;
  referringEmployeeName: string | null;
  referringEmployeeBranch: string | null;
  dealerCode: string | null;
  submittedAt: Date | string | null;
  assignedBranch: string | null;
  callStatus: "pending" | "not_connected" | "connected";
  handledBy: string | null;
  lastContactedAt: Date | string | null;
  genuine: boolean | null;
  customerInterested: boolean | null;
  validatedAt: Date | string | null;
  closedAt: Date | string | null;
  closedReason: "not_genuine" | "not_interested" | "lost" | "self_arrived" | null;
  notGenuineReason: string | null;
  notInterestedReason: string | null;
  /** Why a validated (genuine + interested) referral got closed out as
   * "Lost" instead of completing — e.g. the customer serviced elsewhere
   * before the branch could bring them in. Mirrors bp_referrals.lost_reason
   * (2026-12-01, at the user's request, phase 2 of the 3C/BP parity work). */
  lostReason: string | null;
  /** How the branch found out the customer had already visited/been served
   * before any call — mirrors bp_referrals.self_arrived_reason. */
  selfArrivedReason: string | null;
  appointmentDate: string | null;
  pendingRoNo: string | null;
  pendingRoEnteredAt: Date | string | null;
  matchedRoNo: string | null;
  roMatchedAt: Date | string | null;
  visitedAckAt: Date | string | null;
  visitedAckBy: string | null;
  /** Most recent transfer's origin branch, if this referral has ever been
   * transferred — null otherwise. Joined in, not a real column. */
  transferredFrom: string | null;
  /** The earlier referral this one is a possible duplicate of, if any — same
   * vehicle, submitted first. See DUPLICATE_CHECK_JOIN's doc comment.
   * Joined in, not a real column. */
  duplicateOfId: number | null;
  duplicateOfEmployeeName: string | null;
  duplicateOfBranch: string | null;
  duplicateOfSubmittedAt: Date | string | null;
};

const SELECT_COLUMNS = `
  r.id, r.referral_date, r.vehicle_reg_no, r.vehicle_model, r.customer_name, r.customer_phone_1, r.customer_phone_2,
  r.customer_address, r.referring_employee_id, r.referring_employee_name, r.referring_employee_branch, r.dealer_code,
  r.submitted_at, r.assigned_branch, r.call_status, r.handled_by, r.last_contacted_at,
  r.genuine, r.customer_interested, r.validated_at, r.closed_at, r.closed_reason, r.not_genuine_reason, r.not_interested_reason,
  r.lost_reason, r.self_arrived_reason,
  r.appointment_date::text as appointment_date, r.pending_ro_no, r.pending_ro_entered_at, r.matched_ro_no, r.ro_matched_at,
  r.visited_ack_at, r.visited_ack_by,
  lt.from_branch as transferred_from,
  dup.id as duplicate_of_id, dup.referring_employee_name as duplicate_of_employee_name,
  dup.assigned_branch as duplicate_of_branch, dup.submitted_at as duplicate_of_submitted_at
`;

const LATEST_TRANSFER_JOIN = `
  left join lateral (
    select from_branch from inactive_referral_transfers t
    where t.referral_id = r.id order by t.transferred_at desc limit 1
  ) lt on true
`;

/** The earlier referral (if any) this one is a possible duplicate of — same
 * vehicle, submitted first. Mirrors bp-referrals/store.ts's
 * DUPLICATE_CHECK_JOIN exactly (see its doc comment for the full rules):
 * a "not genuine" prior claim doesn't count, and an earlier referral stops
 * blocking once it's either completed (ro_matched_at) or 60+ days stale. */
const DUPLICATE_CHECK_JOIN = `
  left join lateral (
    select d.id, d.referring_employee_name, d.assigned_branch, d.submitted_at
    from inactive_customer_referrals d
    where d.id <> r.id
      and d.vehicle_reg_no is not null and d.vehicle_reg_no <> ''
      and upper(regexp_replace(d.vehicle_reg_no, '[\\s-]', '', 'g')) = upper(regexp_replace(r.vehicle_reg_no, '[\\s-]', '', 'g'))
      and d.submitted_at < r.submitted_at
      and coalesce(d.closed_reason, '') <> 'not_genuine'
      and (d.ro_matched_at is not null or d.submitted_at >= now() - interval '60 days')
    order by d.submitted_at asc
    limit 1
  ) dup on r.vehicle_reg_no is not null and r.vehicle_reg_no <> ''
`;

type RawReferralRow = {
  id: number;
  referral_date: string | null;
  vehicle_reg_no: string;
  vehicle_model: string;
  customer_name: string;
  customer_phone_1: string;
  customer_phone_2: string | null;
  customer_address: string | null;
  referring_employee_id: string;
  referring_employee_name: string | null;
  referring_employee_branch: string | null;
  dealer_code: string | null;
  submitted_at: Date | string | null;
  assigned_branch: string | null;
  call_status: "pending" | "not_connected" | "connected";
  handled_by: string | null;
  last_contacted_at: Date | string | null;
  genuine: boolean | null;
  customer_interested: boolean | null;
  validated_at: Date | string | null;
  closed_at: Date | string | null;
  closed_reason: "not_genuine" | "not_interested" | "lost" | "self_arrived" | null;
  not_genuine_reason: string | null;
  not_interested_reason: string | null;
  lost_reason: string | null;
  self_arrived_reason: string | null;
  appointment_date: string | null;
  pending_ro_no: string | null;
  pending_ro_entered_at: Date | string | null;
  matched_ro_no: string | null;
  ro_matched_at: Date | string | null;
  visited_ack_at: Date | string | null;
  visited_ack_by: string | null;
  transferred_from: string | null;
  duplicate_of_id: number | null;
  duplicate_of_employee_name: string | null;
  duplicate_of_branch: string | null;
  duplicate_of_submitted_at: Date | string | null;
};

function toRow(r: RawReferralRow): InactiveReferralRow {
  return {
    id: r.id,
    referralDate: r.referral_date,
    vehicleRegNo: r.vehicle_reg_no,
    vehicleModel: r.vehicle_model,
    customerName: r.customer_name,
    customerPhone1: r.customer_phone_1,
    customerPhone2: r.customer_phone_2,
    customerAddress: r.customer_address,
    referringEmployeeId: r.referring_employee_id,
    referringEmployeeName: r.referring_employee_name,
    referringEmployeeBranch: r.referring_employee_branch,
    dealerCode: r.dealer_code,
    submittedAt: r.submitted_at,
    assignedBranch: r.assigned_branch,
    callStatus: r.call_status,
    handledBy: r.handled_by,
    lastContactedAt: r.last_contacted_at,
    genuine: r.genuine,
    customerInterested: r.customer_interested,
    validatedAt: r.validated_at,
    closedAt: r.closed_at,
    closedReason: r.closed_reason,
    notGenuineReason: r.not_genuine_reason,
    notInterestedReason: r.not_interested_reason,
    lostReason: r.lost_reason,
    selfArrivedReason: r.self_arrived_reason,
    appointmentDate: r.appointment_date,
    pendingRoNo: r.pending_ro_no,
    pendingRoEnteredAt: r.pending_ro_entered_at,
    matchedRoNo: r.matched_ro_no,
    roMatchedAt: r.ro_matched_at,
    visitedAckAt: r.visited_ack_at,
    visitedAckBy: r.visited_ack_by,
    transferredFrom: r.transferred_from,
    duplicateOfId: r.duplicate_of_id,
    duplicateOfEmployeeName: r.duplicate_of_employee_name,
    duplicateOfBranch: r.duplicate_of_branch,
    duplicateOfSubmittedAt: r.duplicate_of_submitted_at,
  };
}

/** Resolves and persists assigned_branch for any referral the webhook
 * inserted without one, or whose stored value isn't a real branch code —
 * same self-healing convention as bp-referrals/store.ts's
 * ensureAssignedBranches(). */
export async function ensureAssignedBranches(): Promise<void> {
  const validCodes = await listBranchCodes();
  const { rows } = await pool.query<{ id: number; referring_employee_branch: string | null; dealer_code: string | null }>(
    `select id, referring_employee_branch, dealer_code from inactive_customer_referrals
     where assigned_branch is null or assigned_branch <> all($1::text[])`,
    [validCodes],
  );
  for (const row of rows) {
    const rawResolved =
      resolveBranchCode(row.referring_employee_branch) ??
      (row.dealer_code && validCodes.includes(row.dealer_code) ? row.dealer_code : null) ??
      resolveBranchCode(row.dealer_code);
    // 3C routes the three B&P-only branches (CO01E/KL01B/TR01B) to their
    // paired main branch instead — the opposite of BP Referrals, which keep
    // resolveBranchCode()'s result as-is. See branch-match.ts.
    const resolved = redirectBpOnlyBranchForInactiveReferral(rawResolved);
    if (resolved && validCodes.includes(resolved)) {
      await pool.query(`update inactive_customer_referrals set assigned_branch = $1 where id = $2`, [resolved, row.id]);
    }
  }
}

export async function loadQueueForBranch(branch: string): Promise<InactiveReferralRow[]> {
  const { rows } = await pool.query<RawReferralRow>(
    `select ${SELECT_COLUMNS} from inactive_customer_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = $1 order by r.submitted_at desc`,
    [branch],
  );
  return rows.map(toRow);
}

/** Read-only, for a regional manager's own region — every referral across
 * every branch in it, newest first. Mirrors bp-referrals/store.ts's
 * loadRegionRollup. */
export async function loadRegionRollup(region: RegionName, range?: MonthRange): Promise<InactiveReferralRow[]> {
  const branches = REGIONS[region] as readonly string[];
  const { rows } = await pool.query<RawReferralRow>(
    `select ${SELECT_COLUMNS} from inactive_customer_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = any($1::text[])
       and ($2::date is null or r.submitted_at >= $2::date)
       and ($3::date is null or r.submitted_at < $3::date)
     order by r.submitted_at desc`,
    [branches, range?.start ?? null, range?.end ?? null],
  );
  return rows.map(toRow);
}

/** HQ's read-only company-wide view — every referral, newest first.
 * `range`, when given, scopes this to one month (2026-12-01, mirroring
 * bp-referrals/store.ts's loadAllReferrals) — the dashboard's "Needs
 * attention" boxes still pass no range, reading live/all-time instead, same
 * convention as BP Referrals. */
export async function loadAllReferrals(range?: MonthRange): Promise<InactiveReferralRow[]> {
  const { rows } = await pool.query<RawReferralRow>(
    `select ${SELECT_COLUMNS} from inactive_customer_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where ($1::date is null or r.submitted_at >= $1::date)
       and ($2::date is null or r.submitted_at < $2::date)
     order by r.submitted_at desc`,
    [range?.start ?? null, range?.end ?? null],
  );
  return rows.map(toRow);
}

async function assertOwnedByBranch(id: number, branch: string): Promise<void> {
  const { rows } = await pool.query<{ assigned_branch: string | null }>(
    `select assigned_branch from inactive_customer_referrals where id = $1`,
    [id],
  );
  if (!rows[0] || rows[0].assigned_branch !== branch) {
    throw new Error("This referral isn't assigned to your branch.");
  }
}

export type ActivityType =
  | "not_connected"
  | "connected"
  | "appointment_set"
  | "rescheduled"
  | "ro_entered"
  | "already_visited"
  | "lost"
  | "self_arrived"
  | "details_filled"
  | "reg_no_corrected"
  | "transferred";

/** Every 3C action gets its own row in the activity log, same accountability
 * convention as bp_referral_activity (2026-12-01, phase 2 of the BP-parity
 * work — this used to be a narrower "call log" that only ever recorded
 * not_connected/connected). call_status stays limited to the two values the
 * column's own check constraint allows — 'connected' is the bucket for
 * every post-connection event (appointment set/rescheduled/RO entered/etc.),
 * same as it already implicitly was before activity_type existed; the new
 * column is what actually distinguishes them in the UI (see
 * ACTIVITY_LABEL in referrals-queue-client.tsx). */
async function logActivity(
  referralId: number,
  activityType: ActivityType,
  remark: string,
  performedBy: string,
  notConnectedReason?: string,
): Promise<void> {
  const callStatus = activityType === "not_connected" ? "not_connected" : "connected";
  await pool.query(
    `insert into inactive_referral_calls (referral_id, call_status, activity_type, remark, performed_by, not_connected_reason)
     values ($1, $2, $3, $4, $5, $6)`,
    [referralId, callStatus, activityType, remark, performedBy, notConnectedReason ?? null],
  );
}

export async function markNotConnected(id: number, branch: string, performedBy: string, remark: string, reason: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  await pool.query(
    `update inactive_customer_referrals set call_status = 'not_connected', handled_by = $2, last_contacted_at = now() where id = $1`,
    [id, performedBy],
  );
  await logActivity(id, "not_connected", remark, performedBy, reason);
}

export type CallOutcome =
  | { genuine: false; reason: string }
  | { genuine: true; customerInterested: false; reason: string }
  | { genuine: true; customerInterested: true; appointmentDate?: string; remark?: string };

/** The call-outcome submission once a branch actually connects with the
 * customer. genuine alone is the ₹50 payout trigger (validated_at) — the
 * user's explicit call: paid once the call confirms this really is an
 * inactive customer worth it, regardless of whether they agree to come in.
 * genuine=false or genuine+not-interested both close the referral out
 * (closed_at/closed_reason, each with its own labeled reason — 2026-11-27,
 * at the user's request, mirroring bp_referrals.not_interested_reason)
 * with no further follow-up; genuine+interested stays open. appointmentDate
 * is captured right here when the branch already has one off the call —
 * the form has a date picker right where "interested" is answered, rather
 * than making the branch reopen the referral for a separate step; left
 * blank it falls back to "Set appointment date" on the Connected stage,
 * for when a customer agrees "in principle" but can't commit a date on
 * the spot. A genuine outcome also writes a row to
 * verified_inactive_contacts — the user's explicit request that a verified-
 * genuine inactive customer's number "enters our database". */
export async function submitCallOutcome(id: number, branch: string, handledBy: string, outcome: CallOutcome): Promise<void> {
  await assertOwnedByBranch(id, branch);
  let logRemark: string;
  if (!outcome.genuine) {
    await pool.query(
      `update inactive_customer_referrals set call_status = 'connected', genuine = false, handled_by = $2,
         last_contacted_at = now(), closed_at = now(), closed_reason = 'not_genuine', not_genuine_reason = $3
       where id = $1`,
      [id, handledBy, outcome.reason],
    );
    logRemark = outcome.reason;
  } else if (!outcome.customerInterested) {
    await pool.query(
      `update inactive_customer_referrals set call_status = 'connected', genuine = true, customer_interested = false,
         handled_by = $2, last_contacted_at = now(), validated_at = now(),
         closed_at = now(), closed_reason = 'not_interested', not_interested_reason = $3
       where id = $1`,
      [id, handledBy, outcome.reason],
    );
    logRemark = outcome.reason;
  } else {
    await pool.query(
      `update inactive_customer_referrals set call_status = 'connected', genuine = true, customer_interested = true,
         handled_by = $2, last_contacted_at = now(), validated_at = now(), appointment_date = coalesce($3::date, appointment_date)
       where id = $1`,
      [id, handledBy, outcome.appointmentDate ?? null],
    );
    logRemark = outcome.remark?.trim() || (outcome.appointmentDate ? `Appointment set for ${outcome.appointmentDate}.` : "Interested — no appointment date yet.");
  }
  await logActivity(id, "connected", logRemark, handledBy);

  if (outcome.genuine) {
    await pool.query(
      `insert into verified_inactive_contacts (referral_id, customer_name, customer_phone_1, customer_phone_2, vehicle_reg_no, vehicle_model, branch)
       select id, customer_name, customer_phone_1, customer_phone_2, vehicle_reg_no, vehicle_model, assigned_branch
       from inactive_customer_referrals where id = $1
       on conflict (referral_id) do nothing`,
      [id],
    );
  }
}

/** Branch sets (or re-sets, on reschedule after a no-show) the date the
 * customer agreed to come in. Overwrites rather than versions
 * appointment_date — the user's explicit call: a reschedule just logs a
 * new call entry and replaces the date, no appointment history table. */
export async function setAppointmentDate(id: number, branch: string, performedBy: string, appointmentDate: string, remark: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{ genuine: boolean | null; customer_interested: boolean | null; closed_at: Date | string | null; appointment_date: string | null }>(
    `select genuine, customer_interested, closed_at, appointment_date::text as appointment_date from inactive_customer_referrals where id = $1`,
    [id],
  );
  const referral = rows[0];
  if (!referral || !referral.genuine || !referral.customer_interested || referral.closed_at) {
    throw new Error("This referral isn't open for an appointment date.");
  }
  const isReschedule = !!referral.appointment_date;
  await pool.query(
    `update inactive_customer_referrals set appointment_date = $2, last_contacted_at = now() where id = $1`,
    [id, appointmentDate],
  );
  await logActivity(id, isReschedule ? "rescheduled" : "appointment_set", remark, performedBy);
}

/** Branch types in the actual RO number once the customer visits — the
 * ₹200 completion trigger once verified against a GS Service Info upload
 * (see ro-matcher.ts). Checked immediately against everything already
 * uploaded; if not found yet, saved as pending and the next Service Info
 * upload (or HQ's re-scan backstop) confirms it automatically. */
export async function enterRoNumber(id: number, branch: string, enteredBy: string, roNo: string): Promise<"completed" | "pending"> {
  await assertOwnedByBranch(id, branch);

  const { rows } = await pool.query<{ genuine: boolean | null; customer_interested: boolean | null; closed_at: Date | string | null; ro_matched_at: Date | string | null }>(
    `select genuine, customer_interested, closed_at, ro_matched_at from inactive_customer_referrals where id = $1`,
    [id],
  );
  const referral = rows[0];
  if (!referral || !referral.genuine || !referral.customer_interested || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for an RO entry.");
  }

  const normalizedRo = normalizeRoNo(roNo);

  const { rows: uploaded } = await pool.query<{ found: boolean }>(
    `select true as found from raw_upload_rows
     where report_type = 'service_info' and branch = $1
       and regexp_replace(upper(coalesce(row_data->>'Job Order No', '')), '[\\s-]', '', 'g') = $2
     limit 1`,
    [branch, normalizedRo],
  );

  if (uploaded.length > 0) {
    await pool.query(
      `update inactive_customer_referrals set matched_ro_no = $2, ro_matched_at = now(), pending_ro_no = null where id = $1`,
      [id, normalizedRo],
    );
    await logActivity(id, "ro_entered", `RO entered: ${normalizedRo} (confirmed)`, enteredBy);
    return "completed";
  }

  await pool.query(
    `update inactive_customer_referrals set pending_ro_no = $2, pending_ro_entered_at = now() where id = $1`,
    [id, normalizedRo],
  );
  await logActivity(id, "ro_entered", `RO entered: ${normalizedRo} (pending confirmation)`, enteredBy);
  return "pending";
}

/** Branch's quick escape hatch (2026-11-28, at the user's request) for a
 * referral the system is about to brand "No show" when the vehicle has
 * actually already visited — e.g. the branch hasn't had time to look up the
 * RO number yet. Purely a UI signal: it suppresses the no-show flag
 * (referrals-queue-client.tsx's classify()) but does NOT complete the
 * referral or touch payout fields — ro_matched_at (the ₹200 trigger) still
 * only comes from an actual RO entered via enterRoNumber() above. */
export async function markAlreadyVisited(id: number, branch: string, performedBy: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{ genuine: boolean | null; customer_interested: boolean | null; closed_at: Date | string | null; ro_matched_at: Date | string | null }>(
    `select genuine, customer_interested, closed_at, ro_matched_at from inactive_customer_referrals where id = $1`,
    [id],
  );
  const referral = rows[0];
  if (!referral || !referral.genuine || !referral.customer_interested || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open to mark as visited.");
  }
  await pool.query(
    `update inactive_customer_referrals set visited_ack_at = now(), visited_ack_by = $2 where id = $1`,
    [id, performedBy],
  );
  await logActivity(id, "already_visited", "Marked as already visited — RO pending", performedBy);
}

/** Closes out a validated (genuine + interested) referral as "Lost" — the
 * customer got serviced elsewhere, or otherwise isn't coming in, before the
 * branch could bring them in. Mirrors bp-referrals/store.ts's
 * closeFollowUpAsLost exactly: only valid while still open and unmatched
 * (no RO entered or matched yet) — once either is on file the case is
 * already done. validated_at is left untouched, so the referring employee
 * keeps their ₹50 validation payout. */
export async function closeFollowUpAsLost(id: number, branch: string, performedBy: string, lostReason: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    validated_at: Date | string | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
  }>(`select validated_at, closed_at, ro_matched_at, pending_ro_no from inactive_customer_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || !referral.validated_at || referral.closed_at || referral.ro_matched_at || referral.pending_ro_no) {
    throw new Error("This referral isn't open for a Lost close-out.");
  }
  await pool.query(
    `update inactive_customer_referrals set closed_at = now(), closed_reason = 'lost', lost_reason = $2, handled_by = $3 where id = $1`,
    [id, lostReason, performedBy],
  );
  await logActivity(id, "lost", lostReason, performedBy);
}

/** The customer turns out to have already visited/been served before the
 * branch ever got to call — reached straight from "To call"/"Not
 * connected", mirroring bp-referrals/store.ts's markSelfArrived. One click,
 * one mandatory remark; never sets genuine/customer_interested/validated_at,
 * so no payout of any kind fires for it — the same explicit "this earns the
 * referring employee nothing" call BP Referrals made for its own self-
 * arrived case. */
export async function markSelfArrived(id: number, branch: string, performedBy: string, reason: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    validated_at: Date | string | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
  }>(`select validated_at, closed_at, ro_matched_at from inactive_customer_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.validated_at || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a self-arrived close-out.");
  }
  await pool.query(
    `update inactive_customer_referrals set call_status = 'connected', closed_at = now(), closed_reason = 'self_arrived',
       self_arrived_reason = $2, handled_by = $3
     where id = $1`,
    [id, reason, performedBy],
  );
  await logActivity(id, "self_arrived", reason, performedBy);
}

/** Branch fills in a vehicle reg no / customer phone / vehicle model the
 * referring employee left blank in the WhatsApp submission — mirrors
 * bp-referrals/store.ts's fillMissingReferralDetails exactly: fill-only
 * (never overwrites a value already on file), locks once an RO is entered.
 * No remark — plain data completion, not a judgment call. */
export async function fillMissingReferralDetails(
  id: number,
  branch: string,
  performedBy: string,
  updates: { vehicleRegNo?: string; customerPhone1?: string; customerPhone2?: string; vehicleModel?: string },
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
  }>(`select closed_at, ro_matched_at, pending_ro_no from inactive_customer_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.closed_at || referral.ro_matched_at || referral.pending_ro_no) {
    throw new Error("This referral isn't open for adding details.");
  }

  const filled: string[] = [];
  if (updates.vehicleRegNo) filled.push("vehicle reg no");
  if (updates.customerPhone1) filled.push("phone");
  if (updates.customerPhone2) filled.push("alternate phone");
  if (updates.vehicleModel) filled.push("vehicle model");
  if (filled.length === 0) return;

  await pool.query(
    `update inactive_customer_referrals set
       vehicle_reg_no = coalesce(nullif(vehicle_reg_no, ''), nullif($2, '')),
       customer_phone_1 = coalesce(nullif(customer_phone_1, ''), nullif($3, '')),
       customer_phone_2 = coalesce(customer_phone_2, nullif($4, '')),
       vehicle_model = coalesce(nullif(vehicle_model, ''), nullif($5, ''))
     where id = $1`,
    [id, updates.vehicleRegNo ?? "", updates.customerPhone1 ?? "", updates.customerPhone2 ?? "", updates.vehicleModel ?? ""],
  );
  await logActivity(id, "details_filled", `Details added: ${filled.join(", ")}`, performedBy);
}

/** Branch corrects a mistyped vehicle reg no — mirrors bp-referrals/
 * store.ts's correctVehicleRegNo: overwrites whatever's on file (unlike
 * fillMissingReferralDetails above), allowed any time before the RO is
 * actually matched. */
export async function correctVehicleRegNo(id: number, branch: string, performedBy: string, newRegNo: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const trimmed = newRegNo.trim();
  if (!trimmed) throw new Error("Enter a vehicle registration number.");

  const { rows } = await pool.query<{
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    vehicle_reg_no: string | null;
  }>(`select closed_at, ro_matched_at, vehicle_reg_no from inactive_customer_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a reg no correction.");
  }

  const oldRegNo = referral.vehicle_reg_no;
  if (oldRegNo === trimmed) return;
  await pool.query(`update inactive_customer_referrals set vehicle_reg_no = $2 where id = $1`, [id, trimmed]);
  await logActivity(id, "reg_no_corrected", `Vehicle reg corrected: ${oldRegNo ?? "—"} → ${trimmed}`, performedBy);
}

/** Branch transfer — mirrors bp-referrals/store.ts's transferReferral
 * exactly: assigned_branch moves to the new branch, referring_employee_id/
 * branch (and so payout attribution) never changes, logged in
 * inactive_referral_transfers for HQ's audit trail. Allowed any time before
 * the referral is closed or RO-matched. */
export async function transferReferral(id: number, fromBranch: string, toBranch: string, transferredBy: string): Promise<void> {
  await assertOwnedByBranch(id, fromBranch);
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into inactive_referral_transfers (referral_id, from_branch, to_branch, transferred_by) values ($1, $2, $3, $4)`,
      [id, fromBranch, toBranch, transferredBy],
    );
    await client.query(`update inactive_customer_referrals set assigned_branch = $2 where id = $1`, [id, toBranch]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  await logActivity(id, "transferred", `Transferred to ${toBranch}`, transferredBy);
}

/** HQ manually assigning a branch to a referral whose free-text location
 * didn't resolve to anything (see branch-match.ts) — the only way such a
 * referral ever becomes visible to a branch's queue. Mirrors bp-referrals/
 * store.ts's assignBranch. */
export async function assignBranch(id: number, branch: string): Promise<void> {
  await pool.query(`update inactive_customer_referrals set assigned_branch = $2 where id = $1`, [id, branch]);
}

export type InactiveReferralCallRow = {
  id: number;
  callStatus: "not_connected" | "connected";
  /** Null only for rows logged before 2026-12-01's activity-type widening —
   * the UI falls back to callStatus's own Connected/Not connected label for
   * those (see ACTIVITY_LABEL in referrals-queue-client.tsx). */
  activityType: ActivityType | null;
  remark: string;
  notConnectedReason: string | null;
  performedBy: string;
  performedAt: Date | string;
};

/** Full action history for one referral — every not-connected attempt, the
 * call outcome, and every later action, each with its own remark — for the
 * detail view's "Show call history" section. Mirrors bp-referrals/store.ts's
 * loadActivityForReferral. */
export async function loadCallHistory(referralId: number): Promise<InactiveReferralCallRow[]> {
  const { rows } = await pool.query<{
    id: number;
    call_status: "not_connected" | "connected";
    activity_type: ActivityType | null;
    remark: string;
    not_connected_reason: string | null;
    performed_by: string;
    performed_at: Date | string;
  }>(
    `select id, call_status, activity_type, remark, not_connected_reason, performed_by, performed_at from inactive_referral_calls
     where referral_id = $1 order by performed_at desc`,
    [referralId],
  );
  return rows.map((r) => ({
    id: r.id,
    callStatus: r.call_status,
    activityType: r.activity_type,
    remark: r.remark,
    notConnectedReason: r.not_connected_reason,
    performedBy: r.performed_by,
    performedAt: r.performed_at,
  }));
}

export type PayoutLedgerRow = {
  employeeId: string | null;
  employeeName: string | null;
  employeeBranch: string | null;
  validatedCount: number;
  completedCount: number;
  amountEarned: number;
  amountPaid: number;
  amountOwed: number;
};

const VALIDATED_PAYOUT = 50;
const COMPLETED_PAYOUT = 200;

/** ₹50 per genuine (validated_at is not null) referral, another ₹200 once
 * its RO is verified (ro_matched_at is not null) — grouped per referring
 * employee, for HQ to action payment manually. Mirrors bp-referrals/
 * store.ts's loadPayoutLedger exactly, including netting off
 * inactive_referral_payouts and dropping anyone fully settled.
 *
 * `branches`, when given, scopes this to a region (a regional manager's own
 * view, see referrals/page.tsx) — filtered on assigned_branch, same
 * convention as loadBranchRollup below. */
export async function loadPayoutLedger(branches?: string[]): Promise<PayoutLedgerRow[]> {
  const { rows } = await pool.query<{
    referring_employee_id: string | null;
    referring_employee_name: string | null;
    referring_employee_branch: string | null;
    validated_count: string;
    completed_count: string;
    paid_amount: string;
  }>(
    `with earned as (
       select referring_employee_id, referring_employee_name, referring_employee_branch,
              count(*) filter (where validated_at is not null) as validated_count,
              count(*) filter (where ro_matched_at is not null) as completed_count
       from inactive_customer_referrals
       where validated_at is not null
         and ($1::text[] is null or assigned_branch = any($1::text[]))
       group by referring_employee_id, referring_employee_name, referring_employee_branch
     ),
     paid as (
       select employee_id, employee_name, employee_branch, sum(amount) as paid_amount
       from inactive_referral_payouts
       group by employee_id, employee_name, employee_branch
     )
     select e.*, coalesce(p.paid_amount, 0) as paid_amount
     from earned e
     left join paid p
       on p.employee_id is not distinct from e.referring_employee_id
      and p.employee_name is not distinct from e.referring_employee_name
      and p.employee_branch is not distinct from e.referring_employee_branch`,
    [branches ?? null],
  );
  return rows
    .map((r) => {
      const validatedCount = Number(r.validated_count);
      const completedCount = Number(r.completed_count);
      const amountEarned = validatedCount * VALIDATED_PAYOUT + completedCount * COMPLETED_PAYOUT;
      const amountPaid = Number(r.paid_amount);
      return {
        employeeId: r.referring_employee_id,
        employeeName: r.referring_employee_name,
        employeeBranch: r.referring_employee_branch,
        validatedCount,
        completedCount,
        amountEarned,
        amountPaid,
        amountOwed: amountEarned - amountPaid,
      };
    })
    .filter((r) => r.amountOwed > 0)
    .sort((a, b) => b.amountOwed - a.amountOwed);
}

export type PayoutHistoryRow = {
  id: number;
  employeeId: string | null;
  employeeName: string | null;
  employeeBranch: string | null;
  amount: number;
  paidAt: string;
  paidBy: string | null;
};

export async function loadPayoutHistory(limit = 100): Promise<PayoutHistoryRow[]> {
  const { rows } = await pool.query<{
    id: number;
    employee_id: string | null;
    employee_name: string | null;
    employee_branch: string | null;
    amount: string;
    paid_at: string;
    paid_by: string | null;
  }>(
    `select id, employee_id, employee_name, employee_branch, amount, paid_at, paid_by
     from inactive_referral_payouts
     order by paid_at desc
     limit $1`,
    [limit],
  );
  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employee_id,
    employeeName: r.employee_name,
    employeeBranch: r.employee_branch,
    amount: Number(r.amount),
    paidAt: r.paid_at,
    paidBy: r.paid_by,
  }));
}

export async function markPayoutPaid(employeeId: string | null, employeeName: string | null, employeeBranch: string | null, amount: number, paidBy: string): Promise<void> {
  await pool.query(
    `insert into inactive_referral_payouts (employee_id, employee_name, employee_branch, amount, paid_by)
     values ($1, $2, $3, $4, $5)`,
    [employeeId, employeeName, employeeBranch, amount, paidBy],
  );
}

export type BranchRollupRow = {
  branch: string;
  region: RegionName | null;
  total: number;
  validated: number;
  completed: number;
  notGenuine: number;
  notInterested: number;
  lost: number;
  pending: number;
};

/** Branch/region breakdown for HQ's admin dashboard — grouped by
 * assigned_branch, mirrors bp-referrals/store.ts's loadBranchRollup.
 * `branches`/`range`, when given, scope this to a region and/or a month
 * (2026-12-01, phase 1/3 of the BP-parity work — this used to be always
 * company-wide, all-time). */
export async function loadBranchRollup(branches?: string[], range?: MonthRange): Promise<BranchRollupRow[]> {
  const { rows } = await pool.query<{
    assigned_branch: string | null;
    total: string;
    validated: string;
    completed: string;
    not_genuine: string;
    not_interested: string;
    lost: string;
    pending: string;
  }>(
    `select assigned_branch,
            count(*) as total,
            count(*) filter (where validated_at is not null) as validated,
            count(*) filter (where ro_matched_at is not null) as completed,
            count(*) filter (where closed_reason = 'not_genuine') as not_genuine,
            count(*) filter (where closed_reason = 'not_interested') as not_interested,
            count(*) filter (where closed_reason = 'lost') as lost,
            count(*) filter (where closed_at is null and validated_at is null) as pending
     from inactive_customer_referrals
     where assigned_branch is not null and assigned_branch <> ''
       and ($1::text[] is null or assigned_branch = any($1::text[]))
       and ($2::date is null or submitted_at >= $2::date)
       and ($3::date is null or submitted_at < $3::date)
     group by assigned_branch
     order by assigned_branch`,
    [branches ?? null, range?.start ?? null, range?.end ?? null],
  );
  return rows.map((r) => ({
    branch: r.assigned_branch ?? "",
    region: regionForBranch(r.assigned_branch ?? ""),
    total: Number(r.total),
    validated: Number(r.validated),
    completed: Number(r.completed),
    notGenuine: Number(r.not_genuine),
    notInterested: Number(r.not_interested),
    lost: Number(r.lost),
    pending: Number(r.pending),
  }));
}
