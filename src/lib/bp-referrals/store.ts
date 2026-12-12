import { pool } from "@/lib/db";
import { listBranchCodes } from "@/lib/admin-store";
import { REGIONS, regionForBranch, type RegionName } from "@/lib/regions";
import { resolveBranchCode } from "./branch-match";
import { normalizeRoNo, normalizeRegNo, NORMALIZE_RO_SQL } from "./ro-normalize";
import { monthToRange, currentMonthKey, type MonthRange } from "@/lib/month-range";

// Re-exported for every existing caller (bp-referrals/page.tsx and others)
// that imports these from here — the actual date-range math now lives in
// month-range.ts, shared with inactive-referrals/store.ts, which scopes its
// own HQ analytics view to a month the same way (2026-12-01).
export { monthToRange, currentMonthKey, type MonthRange };

export type BpReferralRow = {
  id: number;
  referring_employee_id: string | null;
  referring_employee_name: string | null;
  referring_employee_branch: string | null;
  referring_employee_dept: string | null;
  vehicle_image_url: string | null;
  customer_phone: string | null;
  submitted_at: Date | string | null;
  vehicle_reg_no: string | null;
  /** Captured by the WhatsApp webhook from 2026-10-15 onward (Shiva's
   * commit) — null on anything submitted before that. The BPM needs this to
   * give an estimate, so it's surfaced right next to the reg no everywhere
   * a referral is shown. */
  vehicle_model: string | null;
  location: string | null;
  description: string | null;
  assigned_branch: string | null;
  call_status: "pending" | "not_connected" | "connected";
  genuine: boolean | null;
  estimate_amount: string | null;
  customer_interested: boolean | null;
  payment_type: "CP" | "IP" | null;
  validated_at: Date | string | null;
  handled_by: string | null;
  matched_ro_no: string | null;
  ro_matched_at: Date | string | null;
  pending_ro_no: string | null;
  pending_ro_entered_at: Date | string | null;
  closed_at: Date | string | null;
  closed_reason: "not_genuine" | "not_interested" | "lost" | "self_arrived" | null;
  /** Why the customer declined, once genuine + not interested — a distinct
   * structured field from the call-outcome remark/damage description,
   * which stays in bp_referral_activity (2026-10-17, the user's call). */
  not_interested_reason: string | null;
  /** Why a validated (genuine + interested) referral got closed out as
   * "Lost" instead of completing — e.g. the customer took the car to
   * another workshop. Mandatory on that path, same shape as
   * not_interested_reason (2026-10-27, the user's request). */
  lost_reason: string | null;
  /** How the BPM found out the customer brought the car in on their own
   * before any call — mandatory on that path, same shape as lost_reason
   * (2026-11-23, the user's request). */
  self_arrived_reason: string | null;
  last_contacted_at: Date | string | null;
  /** BPE-prefixed proof that the vehicle has physically arrived — insurance-
   * paid (IP) referrals only, see logFollowUpContact below. Its presence is
   * what moves a referral from Follow-up into the "Vehicle received"
   * section (see classify() in bpm-queue-client.tsx /
   * bp-ho-analytics-client.tsx). */
  bp_estimate_invoice_no: string | null;
  bp_estimate_invoice_entered_at: Date | string | null;
  /** Most recent transfer's origin branch, if this referral has ever been
   * transferred — null otherwise. Joined in, not a real column. */
  transferred_from: string | null;
  /** The earlier referral this one is a possible duplicate of, if any —
   * same vehicle, submitted first — null when there isn't one. See
   * DUPLICATE_CHECK_JOIN's doc comment for the exact rules. Joined in, not
   * a real column. */
  duplicate_of_id: number | null;
  duplicate_of_employee_name: string | null;
  duplicate_of_branch: string | null;
  duplicate_of_description: string | null;
  duplicate_of_submitted_at: Date | string | null;
};

const SELECT_COLUMNS = `
  r.id, r.referring_employee_id, r.referring_employee_name, r.referring_employee_branch, r.referring_employee_dept,
  r.vehicle_image_url, r.customer_phone, r.submitted_at, r.vehicle_reg_no, r.vehicle_model, r.location, r.description,
  r.assigned_branch, r.call_status, r.genuine, r.estimate_amount, r.customer_interested, r.payment_type,
  r.validated_at, r.handled_by, r.matched_ro_no, r.ro_matched_at, r.pending_ro_no, r.pending_ro_entered_at,
  r.closed_at, r.closed_reason, r.not_interested_reason, r.lost_reason, r.self_arrived_reason,
  r.last_contacted_at, r.bp_estimate_invoice_no, r.bp_estimate_invoice_entered_at,
  lt.from_branch as transferred_from,
  dup.id as duplicate_of_id, dup.referring_employee_name as duplicate_of_employee_name,
  dup.assigned_branch as duplicate_of_branch, dup.description as duplicate_of_description,
  dup.submitted_at as duplicate_of_submitted_at
`;

const LATEST_TRANSFER_JOIN = `
  left join lateral (
    select from_branch from bp_referral_transfers t
    where t.referral_id = r.id order by t.transferred_at desc limit 1
  ) lt on true
`;

/** The earlier referral (if any) this one is a possible duplicate of — same
 * vehicle, submitted first (2026-11-18, at the user's request: one branch's
 * employee refers a car, then someone else later refers the same car).
 * "Not genuine" priors don't count as a real first claim; otherwise an
 * earlier referral keeps blocking forever once it actually completed (car
 * came in and got repaired), or for 60 days from its own submission while
 * it's still open/dropped/not-interested/lost — past that it's considered
 * stale and a new referral for the same car is a fresh case. Deliberately
 * doesn't try to compare the free-text damage description itself (two
 * different-wording descriptions of the same damage, or two genuinely
 * different incidents on the same car, are impossible to tell apart
 * reliably from text alone) — both descriptions are surfaced to the BPM
 * instead, who makes that call themselves, same as the Genuine decision
 * already works. */
const DUPLICATE_CHECK_JOIN = `
  left join lateral (
    select d.id, d.referring_employee_name, d.assigned_branch, d.description, d.submitted_at
    from bp_referrals d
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

/** Resolves and persists assigned_branch for any referral the external
 * WhatsApp bot inserted without one (every new row — the bot has no
 * knowledge of this column) or whose stored value isn't a real branch code
 * yet. Self-healing: cheap at current volume, run once before any queue
 * read. Rows whose free-text branch name doesn't match anything known stay
 * unresolved (assigned_branch null) — they fall outside every BPM's queue
 * until BP HO manually assigns one (a later step), rather than silently
 * landing on a guessed branch. */
export async function ensureAssignedBranches(): Promise<void> {
  const validCodes = await listBranchCodes();
  const { rows } = await pool.query<{ id: number; referring_employee_branch: string | null }>(
    `select id, referring_employee_branch from bp_referrals
     where assigned_branch is null or assigned_branch <> all($1::text[])`,
    [validCodes],
  );
  for (const row of rows) {
    const resolved = resolveBranchCode(row.referring_employee_branch);
    if (resolved && validCodes.includes(resolved)) {
      await pool.query(`update bp_referrals set assigned_branch = $1 where id = $2`, [resolved, row.id]);
    }
  }
}

export async function loadQueueForBranch(branch: string): Promise<BpReferralRow[]> {
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = $1 order by r.submitted_at desc`,
    [branch],
  );
  return rows;
}

/** Read-only, for the three regional-lead BPMs (CO01A/KL01B/TI01A) — every
 * referral across their whole region, own branch included. */
export async function loadRegionRollup(region: RegionName, range?: MonthRange): Promise<BpReferralRow[]> {
  const branches = REGIONS[region].filter((b) => b !== "CO01C");
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = any($1::text[])
       and ($2::date is null or r.submitted_at >= $2::date)
       and ($3::date is null or r.submitted_at < $3::date)
     order by r.submitted_at desc`,
    [branches, range?.start ?? null, range?.end ?? null],
  );
  return rows;
}

/** The region a BPM's own branch leads a rollup for — null for the other
 * 15 branches, which only ever see their own queue. */
export function regionalLeadFor(branch: string): RegionName | null {
  if (branch === "CO01A") return "Central";
  if (branch === "KL01B") return "South";
  if (branch === "TI01A") return "North";
  return null;
}

/** Server-side check for whether the BPE estimate-invoice field is actually
 * required on a "vehicle_received" follow-up submission — never trust the
 * client's own payment_type, see logFollowUpContactAction. */
export async function loadReferralPaymentType(id: number): Promise<"CP" | "IP" | null> {
  const { rows } = await pool.query<{ payment_type: "CP" | "IP" | null }>(`select payment_type from bp_referrals where id = $1`, [id]);
  return rows[0]?.payment_type ?? null;
}

async function assertOwnedByBranch(id: number, branch: string): Promise<void> {
  const { rows } = await pool.query<{ assigned_branch: string | null }>(
    `select assigned_branch from bp_referrals where id = $1`,
    [id],
  );
  if (!rows[0] || rows[0].assigned_branch !== branch) {
    throw new Error("This referral isn't assigned to your branch.");
  }
}

async function logActivity(
  referralId: number,
  activityType: "not_connected" | "call_outcome" | "follow_up" | "ro_entered" | "lost" | "payment_type_change" | "details_filled" | "reg_no_corrected" | "self_arrived",
  remark: string,
  performedBy: string,
  notConnectedReason?: string,
  followUpStage?: string,
): Promise<void> {
  await pool.query(
    `insert into bp_referral_activity (referral_id, activity_type, remark, performed_by, not_connected_reason, follow_up_stage)
     values ($1, $2, $3, $4, $5, $6)`,
    [referralId, activityType, remark, performedBy, notConnectedReason ?? null, followUpStage ?? null],
  );
}

/** Every BP referral action requires a reason/remark (2026-10-15, the
 * user's explicit call for accountability) — see bp_referral_activity in
 * schema.sql for the full history this builds up. `reason` is the
 * structured code (see not-connected-reasons.ts); `remark` is the display
 * text — the matching preset label, or the BPM's own text for "other"
 * (2026-10-20, so the common cases are countable without parsing free
 * text). */
export async function markNotConnected(
  id: number,
  branch: string,
  performedBy: string,
  reason: string,
  remark: string,
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  await pool.query(`update bp_referrals set call_status = 'not_connected', last_contacted_at = now() where id = $1`, [id]);
  await logActivity(id, "not_connected", remark, performedBy, reason);
}

/** Hours after which a validated (genuine + interested) referral with no
 * contact needs a follow-up — 2026-10-15, down from 3 days at the user's
 * request, since the car hasn't come in yet and the lead can go cold fast. */
export const FOLLOW_UP_OVERDUE_HOURS = 24;

/** Hours after which an unconnected referral (never reached, or reached but
 * not yet resolved) needs its first nudge — 2026-10-15. Paired with
 * UNCONNECTED_DROP_DAYS below: past that many days with still no contact,
 * it's no longer "overdue", it's dropped (see classify() in
 * bpm-queue-client.tsx and bp-ho-analytics-client.tsx, which apply this
 * same window client-side from data already on the page). */
export const UNCONNECTED_REMINDER_HOURS = 2;
export const UNCONNECTED_DROP_DAYS = 3;

/** Validated (genuine + interested) referrals the BPM hasn't checked in on
 * for FOLLOW_UP_OVERDUE_HOURS+ and the car still hasn't come in — the
 * follow-up popup's data source (see bp-followup-popup-gate.tsx).
 * last_contacted_at is the clock: set when the call outcome is first
 * recorded, and bumped again by logFollowUpContact below every time the
 * BPM re-contacts the customer. */
export async function loadOverdueFollowUps(branch: string): Promise<BpReferralRow[]> {
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = $1 and r.genuine = true and r.customer_interested = true
       and r.closed_at is null and r.ro_matched_at is null and r.pending_ro_no is null
       and r.bp_estimate_invoice_no is null
       and r.last_contacted_at <= now() - interval '${FOLLOW_UP_OVERDUE_HOURS} hours'
     order by r.last_contacted_at asc`,
    [branch],
  );
  return rows;
}

/** A referral never yet connected (still "to call" or "not connected"),
 * UNCONNECTED_REMINDER_HOURS+ since it last had any attempt (or since
 * submission if never attempted), and not yet past the drop window — the
 * urgent-contact popup's data source (see bp-urgent-contact-popup-gate.tsx).
 * Once past UNCONNECTED_DROP_DAYS it's dropped instead (classify() in the
 * UI treats that as its own bucket, no longer "needs a reminder"). */
export async function loadUrgentUnconnected(branch: string): Promise<BpReferralRow[]> {
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where r.assigned_branch = $1 and r.call_status in ('pending', 'not_connected')
       and r.closed_at is null and r.validated_at is null
       and coalesce(r.last_contacted_at, r.submitted_at) <= now() - interval '${UNCONNECTED_REMINDER_HOURS} hours'
       and coalesce(r.last_contacted_at, r.submitted_at) > now() - interval '${UNCONNECTED_DROP_DAYS} days'
     order by coalesce(r.last_contacted_at, r.submitted_at) asc`,
    [branch],
  );
  return rows;
}

/** BPM re-contacted the customer, or logged a progress note, on an already-
 * validated referral — resets the follow-up clock and, when followUpStage
 * is given, records which stage this note is about (see
 * followup-stages.ts). `estimateInvoiceNo`, when given, is the BPE-prefixed
 * proof the vehicle's arrived — only ever sent by the UI for an insurance-
 * paid (IP) referral logging the "vehicle_received" stage for the first
 * time (2026-11-06, the user's pipeline) — and is what actually moves this
 * referral into the "Vehicle received" section; once set it's never
 * overwritten (the UI won't ask again once bp_estimate_invoice_no is on
 * file). followUpStage itself is optional — the login popup's quick "spoke
 * to them" form intentionally skips it, see bp-followup-popup-gate.tsx. */
export async function logFollowUpContact(
  id: number,
  branch: string,
  performedBy: string,
  remark: string,
  followUpStage?: string,
  estimateInvoiceNo?: string,
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    validated_at: Date | string | null;
  }>(`select closed_at, ro_matched_at, validated_at from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || !referral.validated_at || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a follow-up.");
  }
  if (estimateInvoiceNo) {
    await pool.query(
      `update bp_referrals set last_contacted_at = now(),
         bp_estimate_invoice_no = coalesce(bp_estimate_invoice_no, $2),
         bp_estimate_invoice_entered_at = coalesce(bp_estimate_invoice_entered_at, now())
       where id = $1`,
      [id, estimateInvoiceNo],
    );
  } else {
    await pool.query(`update bp_referrals set last_contacted_at = now() where id = $1`, [id]);
  }
  await logActivity(id, "follow_up", remark, performedBy, undefined, followUpStage);
}

/** BPM closes out a validated (genuine + interested) referral as "Lost" —
 * the customer took the car elsewhere instead of bringing it in, so there's
 * no point following up any further (2026-10-27, the user's request). Only
 * valid while the referral is still open and unmatched — once an RO is
 * entered or matched the case is already done, and a closed case can't be
 * closed again. validated_at is left untouched, so the referring employee
 * keeps their ₹50 validation payout, same precedent as not_interested. */
export async function closeFollowUpAsLost(id: number, branch: string, performedBy: string, lostReason: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    validated_at: Date | string | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
  }>(`select validated_at, closed_at, ro_matched_at, pending_ro_no from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || !referral.validated_at || referral.closed_at || referral.ro_matched_at || referral.pending_ro_no) {
    throw new Error("This referral isn't open for a Lost close-out.");
  }
  await pool.query(
    `update bp_referrals set closed_at = now(), closed_reason = 'lost', lost_reason = $2, handled_by = $3 where id = $1`,
    [id, lostReason, performedBy],
  );
  await logActivity(id, "lost", lostReason, performedBy);
}

/** The customer brought the car in on their own before the BPM ever got to
 * call (2026-11-23, at the user's request) — reached straight from "To
 * call"/"Not connected", unlike closeFollowUpAsLost above which requires a
 * referral to already be validated. One click, one mandatory remark,
 * nothing else: never sets genuine/customer_interested/validated_at, so
 * neither the ₹50 nor the ₹200 payout can ever fire for it — the user's
 * explicit call that this one earns the referring employee nothing at all.
 * Its own closed_reason, kept apart from not_genuine/not_interested/lost in
 * every view that shows those (classify() in bpm-queue-client.tsx /
 * bp-ho-analytics-client.tsx, remarksFor in group-report.ts). */
export async function markSelfArrived(id: number, branch: string, performedBy: string, reason: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    validated_at: Date | string | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
  }>(`select validated_at, closed_at, ro_matched_at from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.validated_at || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a self-arrived close-out.");
  }
  await pool.query(
    `update bp_referrals set call_status = 'connected', closed_at = now(), closed_reason = 'self_arrived',
       self_arrived_reason = $2, handled_by = $3
     where id = $1`,
    [id, reason, performedBy],
  );
  await logActivity(id, "self_arrived", reason, performedBy);
}

/** BPM corrects an already-chosen payment type (2026-11-11, at the user's
 * request) — this used to be a one-time pick made at call-outcome time
 * (submitCallOutcome above) with no way back if it turned out wrong.
 * Allowed any time the referral is still open for a follow-up at all (same
 * window as logFollowUpContact — validated, not closed, not yet RO-
 * matched); payment type no longer matters once the RO's confirmed.
 *
 * Switching to IP when the vehicle's already been received under CP (so no
 * BPE was ever asked for — CP skips that step, see logFollowUpContact's doc
 * comment) needs its BPE number backfilled right here, since no future
 * "vehicle_received" log is coming to ask for it. Re-derives whether that
 * applies itself from pending_ro_no/bp_estimate_invoice_no — never trusts
 * what the client claims — and throws if estimateInvoiceNo is missing when
 * it does. */
export async function changePaymentType(
  id: number,
  branch: string,
  performedBy: string,
  newPaymentType: "CP" | "IP",
  remark: string,
  estimateInvoiceNo?: string,
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    payment_type: "CP" | "IP" | null;
    validated_at: Date | string | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
    bp_estimate_invoice_no: string | null;
  }>(
    `select payment_type, validated_at, closed_at, ro_matched_at, pending_ro_no, bp_estimate_invoice_no
     from bp_referrals where id = $1`,
    [id],
  );
  const referral = rows[0];
  if (!referral || !referral.validated_at || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a payment-type change.");
  }
  if (referral.payment_type === newPaymentType) {
    throw new Error("That's already the current payment type.");
  }

  const alreadyReceived = !!referral.pending_ro_no || !!referral.bp_estimate_invoice_no;
  const needsEstimateInvoice = newPaymentType === "IP" && alreadyReceived && !referral.bp_estimate_invoice_no;
  if (needsEstimateInvoice && !estimateInvoiceNo) {
    throw new Error("Enter the BP Estimate Invoice number.");
  }

  if (estimateInvoiceNo) {
    await pool.query(
      `update bp_referrals set payment_type = $2,
         bp_estimate_invoice_no = coalesce(bp_estimate_invoice_no, $3),
         bp_estimate_invoice_entered_at = coalesce(bp_estimate_invoice_entered_at, now())
       where id = $1`,
      [id, newPaymentType, estimateInvoiceNo],
    );
  } else {
    await pool.query(`update bp_referrals set payment_type = $2 where id = $1`, [id, newPaymentType]);
  }
  await logActivity(
    id,
    "payment_type_change",
    `Payment type changed to ${newPaymentType === "CP" ? "Customer paid" : "Insurance paid"} — ${remark}`,
    performedBy,
  );
}

/** BPM fills in a vehicle reg no / customer phone / vehicle model the
 * referring employee left blank in the WhatsApp submission, once they've
 * actually gotten it from the customer themselves (2026-11-12, at the
 * user's request). Fill-only by design — never overwrites a value that's
 * already on file, no matter what the caller passes, so the employee's own
 * submission is never silently altered. Allowed through To call /
 * Follow-up / Vehicle received; locks once an RO is entered (pending_ro_no
 * set), since vehicle_reg_no is already load-bearing for RO-matching by
 * then and shouldn't move under it. No remark — this is plain data
 * completion, not a judgment call like the other actions here. */
export async function fillMissingReferralDetails(
  id: number,
  branch: string,
  performedBy: string,
  updates: { vehicleRegNo?: string; customerPhone?: string; vehicleModel?: string },
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const { rows } = await pool.query<{
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
  }>(`select closed_at, ro_matched_at, pending_ro_no from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.closed_at || referral.ro_matched_at || referral.pending_ro_no) {
    throw new Error("This referral isn't open for adding details.");
  }

  const filled: string[] = [];
  if (updates.vehicleRegNo) filled.push("vehicle reg no");
  if (updates.customerPhone) filled.push("phone");
  if (updates.vehicleModel) filled.push("vehicle model");
  if (filled.length === 0) return;

  await pool.query(
    `update bp_referrals set
       vehicle_reg_no = coalesce(vehicle_reg_no, nullif($2, '')),
       customer_phone = coalesce(customer_phone, nullif($3, '')),
       vehicle_model = coalesce(vehicle_model, nullif($4, ''))
     where id = $1`,
    [id, updates.vehicleRegNo ?? "", updates.customerPhone ?? "", updates.vehicleModel ?? ""],
  );
  await logActivity(id, "details_filled", `Details added: ${filled.join(", ")}`, performedBy);
}

/** BPM corrects a mistyped vehicle reg no (2026-11-18, at the user's
 * request) — unlike fillMissingReferralDetails above, this overwrites
 * whatever's already on file; the whole point is fixing a typo, not
 * preserving the employee's original submission. Allowed any time before
 * the RO is actually matched — not just before one's entered, unlike the
 * fill-only window above — because a wrong reg no is often exactly what
 * causes enterRoNumber to reject an RO as "recorded against a different
 * vehicle" in the first place, so the BPM needs to be able to fix it and
 * retry even with a pending RO already on file. Logs the before/after to
 * History; no reason required, same as fillMissingReferralDetails. */
export async function correctVehicleRegNo(id: number, branch: string, performedBy: string, newRegNo: string): Promise<void> {
  await assertOwnedByBranch(id, branch);
  const trimmed = newRegNo.trim();
  if (!trimmed) throw new Error("Enter a vehicle registration number.");

  const { rows } = await pool.query<{
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    vehicle_reg_no: string | null;
  }>(`select closed_at, ro_matched_at, vehicle_reg_no from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for a reg no correction.");
  }

  const oldRegNo = referral.vehicle_reg_no;
  if (oldRegNo === trimmed) return;
  await pool.query(`update bp_referrals set vehicle_reg_no = $2 where id = $1`, [id, trimmed]);
  await logActivity(id, "reg_no_corrected", `Vehicle reg corrected: ${oldRegNo ?? "—"} → ${trimmed}`, performedBy);
}

export type ActivityRow = {
  id: number;
  activityType: "not_connected" | "call_outcome" | "follow_up" | "ro_entered" | "lost" | "payment_type_change" | "details_filled" | "reg_no_corrected" | "self_arrived";
  remark: string;
  notConnectedReason: string | null;
  followUpStage: string | null;
  performedBy: string;
  performedAt: Date | string;
};

/** Full action history for one referral — every not-connected attempt,
 * the call outcome, and every follow-up, each with its own remark — for
 * the detail view's "History" section. */
export async function loadActivityForReferral(referralId: number): Promise<ActivityRow[]> {
  const { rows } = await pool.query<{
    id: number;
    activity_type: "not_connected" | "call_outcome" | "follow_up" | "ro_entered" | "lost" | "payment_type_change" | "details_filled" | "reg_no_corrected" | "self_arrived";
    remark: string;
    not_connected_reason: string | null;
    follow_up_stage: string | null;
    performed_by: string;
    performed_at: Date | string;
  }>(
    `select id, activity_type, remark, not_connected_reason, follow_up_stage, performed_by, performed_at from bp_referral_activity
     where referral_id = $1 order by performed_at desc`,
    [referralId],
  );
  return rows.map((r) => ({
    id: r.id,
    activityType: r.activity_type,
    remark: r.remark,
    notConnectedReason: r.not_connected_reason,
    followUpStage: r.follow_up_stage,
    performedBy: r.performed_by,
    performedAt: r.performed_at,
  }));
}

export type CallOutcome =
  | { genuine: false }
  | { genuine: true; estimateAmount: number; customerInterested: false; notInterestedReason: string }
  | { genuine: true; estimateAmount: number; customerInterested: true; paymentType: "CP" | "IP" };

/** The one-form submission once a BPM actually connects with the customer —
 * genuine/estimate/interested/CP-IP all recorded together, plus a mandatory
 * remark explaining the outcome (the damage description when genuine, the
 * reason when not). Genuine-but-not-interested additionally requires its
 * own structured not_interested_reason (2026-10-17, the user's call) —
 * distinct from the remark, so BP HO can see at a glance why a customer
 * declined.
 *
 * Not genuine closes the referral out with zero payout — the lead itself
 * was never real, so nothing is owed. Genuine-but-not-interested ALSO
 * closes it out (no follow-up — they're not bringing the car in), but the
 * referring employee still earns the ₹50 validation payout, since the lead
 * itself was genuine regardless of what the customer decided (2026-10-15,
 * the user's explicit clarification — validated_at/eligibility_triggered_at
 * fire on genuine alone, not genuine+interested as this read before the
 * fix). Only genuine+interested additionally stays open for the ₹200
 * completion payout once an RO is matched. */
export async function submitCallOutcome(
  id: number,
  branch: string,
  handledBy: string,
  outcome: CallOutcome,
  remark: string,
): Promise<void> {
  await assertOwnedByBranch(id, branch);
  if (!outcome.genuine) {
    await pool.query(
      `update bp_referrals set call_status = 'connected', genuine = false, handled_by = $2,
         last_contacted_at = now(), closed_at = now(), closed_reason = 'not_genuine'
       where id = $1`,
      [id, handledBy],
    );
  } else if (!outcome.customerInterested) {
    await pool.query(
      `update bp_referrals set call_status = 'connected', genuine = true, estimate_amount = $3,
         customer_interested = false, not_interested_reason = $4, handled_by = $2,
         last_contacted_at = now(), closed_at = now(), closed_reason = 'not_interested',
         validated_at = now(), eligibility_triggered_at = now()
       where id = $1`,
      [id, handledBy, outcome.estimateAmount, outcome.notInterestedReason],
    );
  } else {
    await pool.query(
      `update bp_referrals set call_status = 'connected', genuine = true, estimate_amount = $3,
         customer_interested = true, payment_type = $4, handled_by = $2,
         last_contacted_at = now(), validated_at = now(), eligibility_triggered_at = now()
       where id = $1`,
      [id, handledBy, outcome.estimateAmount, outcome.paymentType],
    );
  }
  await logActivity(id, "call_outcome", remark, handledBy);
}

/** Branch transfer — e.g. a Kalamassery employee's referral whose customer
 * actually wants Kollam's showroom to do the work. assigned_branch moves to
 * the new branch; referring_employee_branch (and so the payout attribution)
 * never changes. Logged in bp_referral_transfers for BP HO's audit trail.
 * Allowed any time before the referral is closed or RO-matched. */
export async function transferReferral(id: number, fromBranch: string, toBranch: string, transferredBy: string): Promise<void> {
  await assertOwnedByBranch(id, fromBranch);
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into bp_referral_transfers (referral_id, from_branch, to_branch, transferred_by) values ($1, $2, $3, $4)`,
      [id, fromBranch, toBranch, transferredBy],
    );
    await client.query(`update bp_referrals set assigned_branch = $2 where id = $1`, [id, toBranch]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

/** BP HO's own version of transferReferral — unlike a BPM, who can only move
 * a referral out of their own branch, BP HO can move ANY referral to any
 * branch (e.g. a customer who asked for a different showroom after the
 * referral was already assigned). Narrower on the other axis though: only
 * while the vehicle genuinely hasn't come in yet (2026-12-12, the user's
 * explicit call) — once bp_estimate_invoice_no/pending_ro_no/ro_matched_at is
 * set (Vehicle received onward, see classify() in kpi-shared.tsx) or the
 * referral is closed, the branch has already started work against it and a
 * silent branch swap would orphan that. */
export async function transferReferralAsBpHo(id: number, toBranch: string, transferredBy: string): Promise<void> {
  const { rows } = await pool.query<{
    assigned_branch: string | null;
    bp_estimate_invoice_no: string | null;
    pending_ro_no: string | null;
    ro_matched_at: Date | string | null;
    closed_at: Date | string | null;
  }>(
    `select assigned_branch, bp_estimate_invoice_no, pending_ro_no, ro_matched_at, closed_at from bp_referrals where id = $1`,
    [id],
  );
  const referral = rows[0];
  if (!referral) throw new Error("Referral not found.");
  if (!referral.assigned_branch) throw new Error("Assign a branch before transferring.");
  if (referral.assigned_branch === toBranch) throw new Error("Already assigned to that branch.");
  if (referral.closed_at) throw new Error("This referral is already closed.");
  if (referral.bp_estimate_invoice_no || referral.pending_ro_no || referral.ro_matched_at) {
    throw new Error("The vehicle has already come in — this referral can no longer be transferred.");
  }

  const fromBranch = referral.assigned_branch;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into bp_referral_transfers (referral_id, from_branch, to_branch, transferred_by) values ($1, $2, $3, $4)`,
      [id, fromBranch, toBranch, transferredBy],
    );
    await client.query(`update bp_referrals set assigned_branch = $2 where id = $1`, [id, toBranch]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

/** BPM types in the actual RO number against their own queue entry
 * (2026-10-26, the user's call — replaces the old blind vehicle-reg-no-only
 * auto-match as the ₹200 completion trigger). Checked immediately against
 * everything already uploaded (raw_upload_rows, report_type 'ssrv089_bp',
 * BPJ-prefixed) — completes right away ("completed") if that RO's VehRegNo
 * matches this referral's own vehicle_reg_no. If the RO isn't in any upload
 * yet, it's saved as pending_ro_no ("pending") and the same upload-triggered
 * matcher that handles a fresh upload (see ro-matcher.ts) picks it up once
 * it lands — the BPM never has to re-enter it. If the RO IS found but
 * against a different vehicle, rejected outright with nothing saved, so a
 * mistyped RO can't silently misattribute a payout. */
export async function enterRoNumber(id: number, branch: string, enteredBy: string, roNo: string): Promise<"completed" | "pending"> {
  await assertOwnedByBranch(id, branch);

  const { rows } = await pool.query<{
    genuine: boolean | null;
    customer_interested: boolean | null;
    closed_at: Date | string | null;
    ro_matched_at: Date | string | null;
    vehicle_reg_no: string | null;
  }>(`select genuine, customer_interested, closed_at, ro_matched_at, vehicle_reg_no from bp_referrals where id = $1`, [id]);
  const referral = rows[0];
  if (!referral || !referral.genuine || !referral.customer_interested || referral.closed_at || referral.ro_matched_at) {
    throw new Error("This referral isn't open for an RO entry.");
  }
  if (!referral.vehicle_reg_no) {
    throw new Error("This referral has no vehicle registration number on record.");
  }

  const normalizedRo = normalizeRoNo(roNo);
  const normalizedReg = normalizeRegNo(referral.vehicle_reg_no);

  // Scoped to this referral's own branch (2026-11-11 — "BPJ" job order
  // numbers turned out to be a per-branch counter, not company-wide-unique;
  // see ro-matcher.ts's doc comment for the full story). `branch` here is
  // already asserted (above) to equal this referral's assigned_branch.
  const { rows: uploaded } = await pool.query<{ veh_reg_no: string | null }>(
    `select row_data->>'VehRegNo' as veh_reg_no from raw_upload_rows
     where report_type = 'ssrv089_bp' and branch = $1
       and ${NORMALIZE_RO_SQL(`upper(coalesce(row_data->>'JobOrder No', ''))`)} = $2
     order by uploaded_at desc
     limit 1`,
    [branch, normalizedRo],
  );

  if (uploaded.length > 0) {
    const uploadedReg = normalizeRegNo(String(uploaded[0].veh_reg_no ?? ""));
    if (uploadedReg !== normalizedReg) {
      throw new Error("That RO is recorded against a different vehicle — check the number and try again.");
    }
    await pool.query(
      `update bp_referrals set matched_ro_no = $2, ro_matched_at = now(), completion_triggered_at = now(), pending_ro_no = null
       where id = $1`,
      [id, normalizedRo],
    );
    await logActivity(id, "ro_entered", `RO entered: ${normalizedRo} (confirmed)`, enteredBy);
    return "completed";
  }

  await pool.query(
    `update bp_referrals set pending_ro_no = $2, pending_ro_entered_at = now(), pending_ro_entered_by = $3 where id = $1`,
    [id, normalizedRo, enteredBy],
  );
  await logActivity(id, "ro_entered", `RO entered: ${normalizedRo} (pending confirmation)`, enteredBy);
  return "pending";
}

/** Read-only, for a BPM whose own employee's referral got transferred
 * elsewhere (2026-10-17, the user's call) — the employee still belongs to
 * this branch, so the branch keeps visibility into how it turns out even
 * though another branch now owns the actual work. "Origin branch" is the
 * from_branch of the EARLIEST transfer a referral ever had (correctly
 * handles a referral transferred more than once — it's always the first
 * hop's origin that matters here, not any intermediate stop), excluding
 * anything that's since made its way back to this same branch. */
export async function loadTransferredOutFromBranch(branch: string): Promise<BpReferralRow[]> {
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     join (
       select distinct on (referral_id) referral_id, from_branch
       from bp_referral_transfers
       order by referral_id, transferred_at asc
     ) origin on origin.referral_id = r.id
     where origin.from_branch = $1 and r.assigned_branch <> $1
     order by r.submitted_at desc`,
    [branch],
  );
  return rows;
}

/** BP HO's company-wide view — every referral, newest first. Unlike a
 * BPM's own queue this isn't scoped to a branch; ensureAssignedBranches()
 * is still the caller's job to run first (see page.tsx) so assigned_branch
 * is resolved before this reads it. */
export async function loadAllReferrals(range?: MonthRange): Promise<BpReferralRow[]> {
  const { rows } = await pool.query<BpReferralRow>(
    `select ${SELECT_COLUMNS} from bp_referrals r ${LATEST_TRANSFER_JOIN} ${DUPLICATE_CHECK_JOIN}
     where ($1::date is null or r.submitted_at >= $1::date)
       and ($2::date is null or r.submitted_at < $2::date)
     order by r.submitted_at desc`,
    [range?.start ?? null, range?.end ?? null],
  );
  return rows;
}

export type PayoutLedgerRow = {
  employeeId: string | null;
  employeeName: string | null;
  /** The employee's own branch as submitted (free text, e.g. "Kalamassery")
   * — never assigned_branch, since the payout always follows the original
   * referring employee regardless of any transfer (see transferReferral). */
  employeeBranch: string | null;
  employeeDept: string | null;
  validatedCount: number;
  completedCount: number;
  /** Lifetime earned, before netting off bp_referral_payouts. */
  amountEarned: number;
  /** Already paid out (sum of bp_referral_payouts for this employee). */
  amountPaid: number;
  /** amountEarned - amountPaid. Only rows with amountOwed > 0 are returned —
   * see loadPayoutLedger's doc comment. */
  amountOwed: number;
};

const VALIDATED_PAYOUT = 50;
const COMPLETED_PAYOUT = 200;

/** ₹50 per validated (genuine + interested) referral, another ₹200 the
 * moment the BPM enters an RO number at all — pending or confirmed (2026-12-
 * 10, at the user's request: the employee shouldn't have to wait for the RO
 * to close and show up in our own SSRV089-BP upload before they're owed the
 * money; a mistyped/never-confirmed RO is a risk the BPM is taking, not the
 * employee's problem). Grouped per referring employee,
 * for BP HO to action payment manually (see the CSV export route and
 * markPayoutPaid below). Only employees with an outstanding balance appear
 * — once a payout record covers what they earned, they drop off this list
 * entirely (2026-11-06: this table used to list every employee who ever had
 * a validated referral, forever, with no way to settle one — see
 * bp_referral_payouts in schema.sql). Settled payouts are still visible via
 * loadPayoutHistory.
 *
 * `branches`, when given, scopes this to a region (a regional manager's own
 * view, see bp-referrals/page.tsx) — filtered on assigned_branch (where the
 * work currently sits, same convention as loadBranchRollup below), NOT
 * referring_employee_branch, since the latter is free text off the WhatsApp
 * submission ("Kalamassery") rather than a resolved branch code and can't be
 * matched against REGIONS reliably. Payout records aren't branch-scoped (only
 * bp_ho/hq can create them, against the company-wide view), so the paid
 * amount nets off the same regardless of which regional view is reading it.
 *
 * Deliberately NOT month-scoped, even though the rest of the BP HO analytics
 * view went month-wise on 2026-11-09 — this is the real running balance BP
 * HO pays against (Mark Paid settles whatever's owed, not one month's
 * slice), and a payment can settle an earlier month's earnings, so slicing
 * "owed" per month would misstate it. loadPayoutHistory below is the same
 * call. */
export async function loadPayoutLedger(branches?: string[]): Promise<PayoutLedgerRow[]> {
  const { rows } = await pool.query<{
    referring_employee_id: string | null;
    referring_employee_name: string | null;
    referring_employee_branch: string | null;
    referring_employee_dept: string | null;
    validated_count: string;
    completed_count: string;
    paid_amount: string;
  }>(
    `with earned as (
       select referring_employee_id, referring_employee_name, referring_employee_branch,
              max(referring_employee_dept) as referring_employee_dept,
              count(*) filter (where validated_at is not null) as validated_count,
              count(*) filter (where pending_ro_no is not null or ro_matched_at is not null) as completed_count
       from bp_referrals
       where validated_at is not null
         and ($1::text[] is null or assigned_branch = any($1::text[]))
       group by referring_employee_id, referring_employee_name, referring_employee_branch
     ),
     paid as (
       select employee_id, employee_name, employee_branch, sum(amount) as paid_amount
       from bp_referral_payouts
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
        employeeDept: r.referring_employee_dept,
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

export type PayoutDetailCandidate = {
  employeeId: string | null;
  employeeName: string | null;
  employeeBranch: string | null;
  employeeDept: string | null;
  referralId: number;
  vehicleRegNo: string | null;
  vehicleModel: string | null;
  customerPhone: string | null;
  submittedAt: Date | string | null;
  validatedAt: Date | string | null;
  matchedRoNo: string | null;
  roMatchedAt: Date | string | null;
  /** RO number entered but not yet confirmed against an upload, and when —
   * the ₹200 fires on this alone too now (2026-12-10), so the Payout ledger
   * Detail sheet needs it to show the "Completed" line even before
   * roMatchedAt is ever set. */
  pendingRoNo: string | null;
  pendingRoEnteredAt: Date | string | null;
  estimateAmount: number | null;
  /** The matched RO's real invoiced value ("Total Sale" off the DMS's own
   * Cost & Sales - BP upload), same join group-report.ts's
   * loadGroupReportRows already does for the separate Group Report export
   * (2026-12-07, the user's request to add this to the Payout ledger's own
   * Detail sheet too) — null for anything not RO-matched yet. */
  invoicedAmount: number | null;
};

/** The individual referrals backing loadPayoutLedger's per-employee counts —
 * the Payout ledger Excel export's Detail sheet reads straight off this (see
 * payout-ledger-xlsx.ts), so BP HO/HR has the actual car/RO trail behind
 * every ₹50/₹200 line instead of just a count. Every referral that ever
 * earned either component — the ₹200 on pending_ro_no alone, same definition
 * as loadPayoutLedger above, not only once ro_matched_at confirms it — is
 * returned (unfiltered by branch/month/ledger
 * membership here — the caller slices by month and by which employees are
 * still on the current ledger, same as loadPayoutLedger itself). There's no
 * customer-name column on bp_referrals (only customer_phone), so that's the
 * closest identifying detail available per car. */
function toAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

export async function loadPayoutDetailCandidates(branches?: string[]): Promise<PayoutDetailCandidate[]> {
  const { rows } = await pool.query<{
    referring_employee_id: string | null;
    referring_employee_name: string | null;
    referring_employee_branch: string | null;
    referring_employee_dept: string | null;
    id: number;
    vehicle_reg_no: string | null;
    vehicle_model: string | null;
    dms_vehicle_model: string | null;
    customer_phone: string | null;
    submitted_at: Date | string | null;
    validated_at: Date | string | null;
    matched_ro_no: string | null;
    ro_matched_at: Date | string | null;
    pending_ro_no: string | null;
    pending_ro_entered_at: Date | string | null;
    estimate_amount: string | null;
    total_sale: string | null;
  }>(
    `select r.referring_employee_id, r.referring_employee_name, r.referring_employee_branch, r.referring_employee_dept,
            r.id, r.vehicle_reg_no, r.vehicle_model, cl.vehicle_model as dms_vehicle_model,
            r.customer_phone, r.submitted_at,
            r.validated_at, r.matched_ro_no, r.ro_matched_at, r.pending_ro_no, r.pending_ro_entered_at,
            r.estimate_amount, coalesce(dms.total_sale, gs_dms.total_sale) as total_sale
     from bp_referrals r
     left join lateral (
       select row_data->>'Total Sale' as total_sale, row_data->>'VinNo' as vin_no
       from raw_upload_rows
       where report_type = 'ssrv089_bp'
         and r.matched_ro_no is not null and r.matched_ro_no <> ''
         and branch = r.assigned_branch
         and ${NORMALIZE_RO_SQL(`upper(coalesce(row_data->>'JobOrder No', ''))`)} = ${NORMALIZE_RO_SQL("upper(r.matched_ro_no)")}
       order by uploaded_at desc
       limit 1
     ) dms on true
     -- One-off fallback (2026-12-11, at the user's request, referral #292):
     -- a referral meant for Body & Paint but actually closed as a General
     -- Service job shows up as "BPJ" + the real GSJ/TXC/... job order (the
     -- BPM's "enter RO" field always prepends "BPJ"), so it never has a
     -- ssrv089_bp row to pull an invoiced amount from. Only kicks in when
     -- dms above found nothing AND matched_ro_no still has a letter
     -- (not just digits) right after "BPJ" — a genuine BPJ job order is
     -- "BPJ" + digits only, so this never fires for the normal case.
     left join lateral (
       select row_data->>'Total Sale' as total_sale, row_data->>'VinNo' as vin_no
       from raw_upload_rows
       where report_type = 'ssrv089'
         and dms.total_sale is null
         and r.matched_ro_no is not null
         and ${NORMALIZE_RO_SQL("upper(r.matched_ro_no)")} ~ '^BPJ[A-Z]'
         and branch = r.assigned_branch
         and ${NORMALIZE_RO_SQL(`upper(coalesce(row_data->>'JobOrder No', ''))`)} = regexp_replace(${NORMALIZE_RO_SQL("upper(r.matched_ro_no)")}, '^BPJ', '')
       order by uploaded_at desc
       limit 1
     ) gs_dms on true
     left join ce_leads cl on cl.vin = upper(trim(coalesce(dms.vin_no, gs_dms.vin_no)))
     where (r.validated_at is not null or r.pending_ro_no is not null or r.ro_matched_at is not null)
       and ($1::text[] is null or r.assigned_branch = any($1::text[]))
     order by r.referring_employee_name nulls last, r.submitted_at`,
    [branches ?? null],
  );
  return rows.map((r) => ({
    employeeId: r.referring_employee_id,
    employeeName: r.referring_employee_name,
    employeeBranch: r.referring_employee_branch,
    employeeDept: r.referring_employee_dept,
    referralId: r.id,
    vehicleRegNo: r.vehicle_reg_no,
    // Falls back to the VIN-derived model (matched RO's own DMS row -> the
    // N-9 vehicle master in ce_leads) whenever the referring employee didn't
    // supply one — same fallback group-report.ts's loadGroupReportRows
    // already uses, added here 2026-12-08 at the user's request after
    // noticing how often Vehicle Model was blank on a completed referral
    // even though the real model is sitting in that RO's own upload data.
    vehicleModel: r.vehicle_model ?? r.dms_vehicle_model,
    customerPhone: r.customer_phone,
    submittedAt: r.submitted_at,
    validatedAt: r.validated_at,
    matchedRoNo: r.matched_ro_no,
    roMatchedAt: r.ro_matched_at,
    pendingRoNo: r.pending_ro_no,
    pendingRoEnteredAt: r.pending_ro_entered_at,
    estimateAmount: toAmount(r.estimate_amount),
    invoicedAmount: toAmount(r.total_sale),
  }));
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

/** Settled payout records, newest first — the flip side of loadPayoutLedger
 * filtering out anyone fully paid. Company-wide; see that function's doc
 * comment on why payout records aren't region-scoped. */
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
     from bp_referral_payouts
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

/** Records a payout run for one referring employee — BP HO/HQ marking an
 * amount as settled (see bp-ho-actions.ts's markPayoutPaidAction). Append-
 * only, same convention as bp_referral_activity: never updates or deletes a
 * past record, so the payment trail stays intact even if a later ledger
 * recompute changes what's still owed. */
export async function markPayoutPaid(
  employeeId: string | null,
  employeeName: string | null,
  employeeBranch: string | null,
  amount: number,
  paidBy: string,
): Promise<void> {
  await pool.query(
    `insert into bp_referral_payouts (employee_id, employee_name, employee_branch, amount, paid_by)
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

/** Branch/region breakdown — grouped by assigned_branch (where the work
 * currently sits), not the referring employee's own branch. Company-wide by
 * default; `branches`, when given, scopes this to a region (a regional
 * manager's own view — see bp-referrals/page.tsx). */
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
     from bp_referrals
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

/** BP HO manually assigning a branch to a referral whose free-text location
 * didn't resolve to anything (resolveBranchCode() came back null) — the
 * only way such a referral ever becomes visible to a BPM's queue. No
 * ownership check (there's no current owner to check against), just that
 * the target is a real branch. */
export async function assignBranch(id: number, branch: string): Promise<void> {
  await pool.query(`update bp_referrals set assigned_branch = $2 where id = $1`, [id, branch]);
}

