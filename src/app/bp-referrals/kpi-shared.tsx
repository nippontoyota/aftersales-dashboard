"use client";

/** Shared KPI-card / needs-attention / referral-table building blocks used by
 * both BP HO's company-wide analytics view (bp-ho-analytics-client.tsx) and
 * the branch-role's own hero section (bpm-queue-client.tsx) — extracted
 * 2026-11-27 so the branch view's hero cards reuse the exact same visuals
 * instead of a second copy. */

import { useEffect, useMemo, useState } from "react";
import { control, eyebrow } from "@/lib/ui";
import { branchName } from "@/lib/branch-names";
import type { BpmQueueReferral } from "./bpm-queue-client";
import { AssignBranchForm, HoTransferControl } from "./bp-ho-controls";
import { getReferralActivityAction } from "./bpm-actions";
import type { ActivityRow } from "@/lib/bp-referrals/store";
import { followUpStageLabel } from "@/lib/bp-referrals/followup-stages";

export function fmt(ts: Date | string | null): string {
  if (!ts) return "—";
  const d = new Date(ts as string);
  if (isNaN(d.getTime())) return String(ts).slice(0, 16);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function inr(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}

export function hoursSince(ts: Date | string | null): number {
  if (!ts) return Infinity;
  const t = new Date(ts as string).getTime();
  if (isNaN(t)) return Infinity;
  return (Date.now() - t) / (1000 * 60 * 60);
}

/** Mirrors lib/bp-referrals/store.ts's thresholds — kept in sync by hand
 * (that module is server-only). */
export const UNCONNECTED_DROP_DAYS = 3;
export const FOLLOW_UP_OVERDUE_HOURS = 24;

export type Status =
  | "pending"
  | "not_connected"
  | "followup"
  | "followup_overdue"
  | "vehicle_received"
  | "repair_in_progress"
  | "completed"
  | "not_genuine"
  | "not_interested"
  | "lost"
  | "self_arrived"
  | "dropped";

/** Same pipeline as the BPM queue's own call-status/action flow: Follow-up ->
 * Vehicle received (BPE entered, insurance-paid only) -> Repair in progress
 * (RO entered) -> Completed (RO confirmed, ₹200 triggered). */
export function classify(r: BpmQueueReferral): Status {
  if (r.ro_matched_at) return "completed";
  if (r.pending_ro_no) return "repair_in_progress";
  if (r.closed_reason === "not_genuine") return "not_genuine";
  if (r.closed_reason === "not_interested") return "not_interested";
  if (r.closed_reason === "self_arrived") return "self_arrived";
  if (r.closed_reason === "lost") return "lost";
  if (r.bp_estimate_invoice_no) return "vehicle_received";
  if (r.validated_at) return hoursSince(r.last_contacted_at) >= FOLLOW_UP_OVERDUE_HOURS ? "followup_overdue" : "followup";
  if (hoursSince(r.last_contacted_at ?? r.submitted_at) >= UNCONNECTED_DROP_DAYS * 24) return "dropped";
  if (r.call_status === "not_connected") return "not_connected";
  return "pending";
}

export const STATUS_LABEL: Record<Status, string> = {
  pending: "To call",
  not_connected: "Not connected",
  followup: "Validated — follow up",
  followup_overdue: "Follow-up overdue",
  vehicle_received: "Vehicle received",
  repair_in_progress: "Repair in progress",
  completed: "Completed",
  not_genuine: "Not genuine",
  not_interested: "Not interested",
  lost: "Lost",
  self_arrived: "Self arrived",
  dropped: "Dropped",
};
const STATUS_CLASS: Record<Status, string> = {
  pending: "bg-accent-soft text-accent-text",
  not_connected: "bg-accent-soft text-accent-text",
  followup: "bg-warn-soft text-warn-text",
  followup_overdue: "bg-bad-soft text-bad",
  vehicle_received: "bg-info-soft text-info",
  repair_in_progress: "bg-accent-soft text-accent-text",
  completed: "bg-good-soft text-good-text",
  not_genuine: "bg-surface-2 text-fg-faint",
  not_interested: "bg-surface-2 text-fg-faint",
  lost: "bg-surface-2 text-fg-faint",
  self_arrived: "bg-surface-2 text-fg-faint",
  dropped: "bg-bad-soft text-bad",
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>;
}

// ---- icons (20x20 viewBox, matches dashboard-icons.tsx convention) ----
function iconBase(children: React.ReactNode) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-[18px] w-[18px]" aria-hidden="true">
      {children}
    </svg>
  );
}
export const TotalIcon = () => iconBase(<><rect x="3" y="3" width="6" height="6" rx="1" /><rect x="11" y="3" width="6" height="6" rx="1" /><rect x="3" y="11" width="6" height="6" rx="1" /><rect x="11" y="11" width="6" height="6" rx="1" /></>);
export const PhoneIcon = () => iconBase(<path d="M5 3h3l1.5 4-2 1.5a9 9 0 0 0 4 4l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A14 14 0 0 1 3.5 4.6 1.5 1.5 0 0 1 5 3z" strokeLinecap="round" strokeLinejoin="round" />);
export const PhoneOffIcon = () => iconBase(<><path d="M5 3h3l1.5 4-2 1.5a9 9 0 0 0 4 4l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A14 14 0 0 1 3.5 4.6 1.5 1.5 0 0 1 5 3z" strokeLinecap="round" strokeLinejoin="round" /><path d="M3 3l14 14" strokeLinecap="round" /></>);
export const ClockIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M10 6v4l3 2" strokeLinecap="round" strokeLinejoin="round" /></>);
export const AlarmIcon = () => iconBase(<><circle cx="10" cy="11" r="6.5" /><path d="M10 8v3l2 1.5" strokeLinecap="round" strokeLinejoin="round" /><path d="M6 4.5 4 6.5M14 4.5l2 2" strokeLinecap="round" /></>);
export const CheckCircleIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7 10l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" /></>);
export const CarIcon = () => iconBase(<><path d="M4 13V9.5L5.5 6h9L16 9.5V13" strokeLinecap="round" strokeLinejoin="round" /><path d="M3.5 13h13v2.5a.8.8 0 0 1-.8.8H14a.8.8 0 0 1-.8-.8V14.5h-6.4v1a.8.8 0 0 1-.8.8H4.3a.8.8 0 0 1-.8-.8V13z" strokeLinecap="round" strokeLinejoin="round" /><circle cx="6.5" cy="13" r="1" /><circle cx="13.5" cy="13" r="1" /></>);
export const WrenchIcon = () => iconBase(<path d="M13.5 4a3.5 3.5 0 0 0-4.6 3.9L4 12.8V16h3.2l4.9-4.9a3.5 3.5 0 0 0 3.9-4.6l-2.3 2.3-1.8-.6-.6-1.8L13.5 4z" strokeLinecap="round" strokeLinejoin="round" />);
export const XCircleIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7.5 7.5l5 5M12.5 7.5l-5 5" strokeLinecap="round" /></>);
export const DashCircleIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7 10h6" strokeLinecap="round" /></>);
export const WalletIcon = () => iconBase(<><rect x="3" y="5.5" width="14" height="10" rx="1.5" /><path d="M3 8.5h14" /><circle cx="14" cy="11.5" r="1" fill="currentColor" stroke="none" /></>);
export const BranchIcon = () => iconBase(<><path d="M5 3v6a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 12v5" strokeLinecap="round" /><circle cx="5" cy="3" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="10" cy="17" r="1.4" /></>);
export const ListIcon = () => iconBase(<><path d="M7 5h10M7 10h10M7 15h10" strokeLinecap="round" /><circle cx="3.5" cy="5" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.5" cy="10" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.5" cy="15" r="0.9" fill="currentColor" stroke="none" /></>);
export const ChevronRightIcon = () => iconBase(<path d="M7.5 4.5L13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />);

export type AccentColor = "neutral" | "accent" | "info" | "warn" | "bad" | "good";
const ACCENT: Record<AccentColor, { edge: string; chip: string }> = {
  neutral: { edge: "bg-fg-faint", chip: "bg-surface-2 text-fg-muted" },
  accent: { edge: "bg-accent", chip: "bg-accent-soft text-accent-text" },
  info: { edge: "bg-info-solid", chip: "bg-info-soft text-info" },
  warn: { edge: "bg-warn-solid", chip: "bg-warn-soft text-warn-text" },
  bad: { edge: "bg-bad-solid", chip: "bg-bad-soft text-bad" },
  good: { edge: "bg-good-solid", chip: "bg-good-soft text-good-text" },
};

export function KpiCard({
  icon,
  color,
  label,
  value,
  sub,
  onClick,
}: {
  icon: React.ReactNode;
  color: AccentColor;
  label: string;
  value: number;
  sub?: string;
  onClick: () => void;
}) {
  const accent = ACCENT[color];
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex flex-col items-start overflow-hidden rounded-xl border border-border bg-surface p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className={`absolute inset-x-0 top-0 h-0.5 ${accent.edge}`} aria-hidden="true" />
      <div className="flex w-full items-start justify-between">
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${accent.chip}`}>{icon}</div>
        <ChevronRightIcon />
      </div>
      <div className="mt-2.5 text-2xl font-bold tabular-nums text-fg">{value}</div>
      <div className="text-[11px] font-medium text-fg-subtle">{label}</div>
      {sub ? <div className="mt-0.5 text-[10px] text-fg-faint">{sub}</div> : null}
    </button>
  );
}

export function Lightbox({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80" onClick={onClose}>
      <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Vehicle photo" className="max-h-[85vh] max-w-[85vw] rounded-lg object-contain shadow-xl" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo"
          className="absolute -right-3 -top-3 flex h-7 w-7 items-center justify-center rounded-full bg-white text-gray-800 shadow-md hover:bg-gray-100"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}

const ACTIVITY_LABEL: Record<ActivityRow["activityType"], string> = {
  not_connected: "Not connected",
  call_outcome: "Call outcome",
  follow_up: "Follow-up",
  ro_entered: "RO entered",
  lost: "Lost",
  payment_type_change: "Payment type changed",
  details_filled: "Details added",
  reg_no_corrected: "Reg no corrected",
  self_arrived: "Self arrived",
};

/** The same audit trail the branch's own detail modal shows — every
 * bp_manager/bp_ho/hq viewer can read it (see getReferralActivityAction's
 * own doc comment). */
function ActivityHistory({ referralId }: { referralId: number }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getReferralActivityAction(referralId).then((r) => {
      if (!cancelled) setRows(r);
    });
    return () => {
      cancelled = true;
    };
  }, [referralId]);

  if (rows === null) return <p className="text-xs text-fg-faint">Loading history…</p>;
  if (rows.length === 0) return <p className="text-xs text-fg-faint">No actions logged yet.</p>;

  return (
    <ul className="space-y-2.5">
      {rows.map((a) => (
        <li key={a.id} className="rounded-md border border-border-subtle bg-surface-2/50 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-fg">
              {ACTIVITY_LABEL[a.activityType]}
              {a.followUpStage ? (
                <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent-text">
                  {followUpStageLabel(a.followUpStage) ?? a.followUpStage}
                </span>
              ) : null}
            </span>
            <span className="text-fg-faint">{fmt(a.performedAt)}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-fg-muted">{a.remark}</p>
          <p className="mt-1 text-[10px] text-fg-faint">by {a.performedBy}</p>
        </li>
      ))}
    </ul>
  );
}

/** Read-only version of the branch's own detail modal (bpm-queue-client.tsx)
 * — same fields and History section, minus every call/follow-up/RO/payment
 * action button, which stay bp_manager-only (see requireBpManager in
 * bpm-actions.ts). Gives BP HO/HQ the same case-detail view a branch already
 * gets when they click a row, just without the write controls (2026-12-21,
 * at the user's request). */
export function ReferralDetailModal({ referral, onClose }: { referral: BpmQueueReferral; onClose: () => void }) {
  const r = referral;
  const status = classify(r);
  const showOutcome = status !== "pending" && status !== "not_connected" && status !== "dropped";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-fg">{r.referring_employee_name ?? "—"}</h2>
            <p className="text-xs text-fg-faint">
              ID: {r.referring_employee_id ?? "—"} · {r.referring_employee_branch || "—"}
              {r.referring_employee_dept ? ` · ${r.referring_employee_dept}` : ""}
              {r.transferred_from ? ` · Transferred from ${branchName(r.transferred_from)}` : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-fg-faint hover:bg-surface-2">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
              <path d="M3 3l10 10M13 3L3 13" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <StatusBadge status={status} />
          {r.assigned_branch ? (
            <span className="text-xs text-fg-muted">
              {branchName(r.assigned_branch)} ({r.assigned_branch})
            </span>
          ) : null}
        </div>

        {r.duplicate_of_id ? (
          <div className="mt-3 rounded-md border border-warn/30 bg-warn-soft/60 px-3 py-2 text-xs text-warn">
            <p className="font-semibold">Possible duplicate</p>
            <p className="mt-0.5">
              Same vehicle already referred by <span className="font-medium">{r.duplicate_of_employee_name ?? "—"}</span>
              {r.duplicate_of_branch ? ` (${branchName(r.duplicate_of_branch)})` : ""} on {fmt(r.duplicate_of_submitted_at)}.
            </p>
            {r.duplicate_of_description ? <p className="mt-1 italic">Their description: &ldquo;{r.duplicate_of_description}&rdquo;</p> : null}
            {r.description ? <p className="mt-1 italic">This one&rsquo;s description: &ldquo;{r.description}&rdquo;</p> : null}
          </div>
        ) : null}

        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-fg-faint">Customer phone</dt>
            <dd className="font-semibold text-fg">{r.customer_phone ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-fg-faint">Vehicle reg</dt>
            <dd className="font-mono text-fg">{r.vehicle_reg_no ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-fg-faint">Vehicle model</dt>
            <dd className="font-semibold text-fg">{r.vehicle_model ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-fg-faint">Submitted</dt>
            <dd className="text-fg-muted">{fmt(r.submitted_at)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="shrink-0 text-fg-faint">Location</dt>
            <dd className="text-right text-fg-muted">{r.location || "—"}</dd>
          </div>
          <div>
            <dt className="text-fg-faint">Description</dt>
            <dd className="mt-0.5 text-fg-muted">{r.description || "—"}</dd>
          </div>
        </dl>

        {r.vehicle_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/bp-referrals/photo/${r.id}`}
            alt="Vehicle"
            loading="lazy"
            className="mt-3 max-h-56 w-full rounded-md border border-border object-contain"
          />
        ) : null}

        {showOutcome ? (
          <div className="mt-4 space-y-1.5 border-t border-border-subtle pt-3 text-sm">
            <div className="flex justify-between">
              <span className="text-fg-faint">Genuine</span>
              <span className="text-fg">{r.genuine === null ? "—" : r.genuine ? "Yes" : "No"}</span>
            </div>
            {r.estimate_amount != null ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">Estimate</span>
                <span className="text-fg">{inr(Number(r.estimate_amount))}</span>
              </div>
            ) : null}
            {r.customer_interested !== null ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">Interested</span>
                <span className="text-fg">{r.customer_interested ? "Yes" : "No"}</span>
              </div>
            ) : null}
            {r.not_interested_reason ? (
              <div>
                <span className="text-fg-faint">Reason not interested</span>
                <p className="mt-0.5 text-fg">{r.not_interested_reason}</p>
              </div>
            ) : null}
            {r.lost_reason ? (
              <div>
                <span className="text-fg-faint">Reason lost</span>
                <p className="mt-0.5 text-fg">{r.lost_reason}</p>
              </div>
            ) : null}
            {r.self_arrived_reason ? (
              <div>
                <span className="text-fg-faint">Self arrived</span>
                <p className="mt-0.5 text-fg">{r.self_arrived_reason}</p>
              </div>
            ) : null}
            {r.payment_type ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">Payment type</span>
                <span className="text-fg">{r.payment_type === "CP" ? "Customer paid" : "Insurance paid"}</span>
              </div>
            ) : null}
            {r.handled_by ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">Handled by</span>
                <span className="text-fg">{r.handled_by}</span>
              </div>
            ) : null}
            {r.bp_estimate_invoice_no ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">BP Estimate Invoice</span>
                <span className="font-mono text-fg">{r.bp_estimate_invoice_no}</span>
              </div>
            ) : null}
            {r.matched_ro_no ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">Matched RO</span>
                <span className="font-mono text-fg">{r.matched_ro_no}</span>
              </div>
            ) : r.pending_ro_no ? (
              <div className="flex justify-between">
                <span className="text-fg-faint">RO entered (pending)</span>
                <span className="font-mono text-fg">{r.pending_ro_no}</span>
              </div>
            ) : null}
            <div className="flex justify-between">
              <span className="text-fg-faint">Last contacted</span>
              <span className="text-fg">{fmt(r.last_contacted_at)}</span>
            </div>
          </div>
        ) : null}

        <div className="mt-4 border-t border-border-subtle pt-3">
          <span className={eyebrow}>History</span>
          <div className="mt-2">
            <ActivityHistory referralId={r.id} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Shared referral-list table — same columns, same photo lightbox, used by
 * the main "All referrals" section, the KPI pop-up, and the branch hero's
 * needs-attention panels. Rows are clickable (2026-12-21, at the user's
 * request) — opens the same read-only detail/history view a branch already
 * gets, for BP HO/HQ viewers who previously had no way to drill into a case
 * from this table. */
export function ReferralTable({
  rows,
  onPhotoClick,
  allBranchCodes,
}: {
  rows: BpmQueueReferral[];
  onPhotoClick: (id: number) => void;
  allBranchCodes: string[];
}) {
  const [selected, setSelected] = useState<BpmQueueReferral | null>(null);
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
      {selected ? <ReferralDetailModal referral={selected} onClose={() => setSelected(null)} /> : null}
      <table className="min-w-full">
        <thead>
          <tr className="border-b border-border bg-surface-2">
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Submitted</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Employee</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Department</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Branch</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Reg No</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Status</th>
            <th className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Estimate</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Payment</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Matched RO</th>
            <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Photo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border text-xs">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={10} className="px-2 py-8 text-center text-sm text-fg-muted">
                Nothing here.
              </td>
            </tr>
          ) : (
            rows.map((r) => {
              const status = classify(r);
              return (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="cursor-pointer transition-colors hover:bg-surface-2/50"
                >
                  <td className="whitespace-nowrap px-2 py-1.5 text-fg-muted">{fmt(r.submitted_at)}</td>
                  <td className="px-2 py-1.5">
                    <div className="font-medium text-fg">{r.referring_employee_name ?? "—"}</div>
                    <div className="text-[11px] text-fg-faint">
                      {r.referring_employee_id ? `ID: ${r.referring_employee_id}` : null}
                      {r.referring_employee_branch ? ` · ${r.referring_employee_branch}` : ""}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-fg-muted">{r.referring_employee_dept ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-fg-muted" onClick={(e) => e.stopPropagation()}>
                    {r.assigned_branch ? (
                      <>
                        {branchName(r.assigned_branch)} ({r.assigned_branch})
                        {r.transferred_from ? <div className="text-[11px] text-fg-faint">from {branchName(r.transferred_from)}</div> : null}
                        {!r.closed_at && !r.bp_estimate_invoice_no && !r.pending_ro_no && !r.ro_matched_at ? (
                          <div className="mt-0.5">
                            <HoTransferControl referralId={r.id} currentBranch={r.assigned_branch} branchCodes={allBranchCodes} />
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <AssignBranchForm referralId={r.id} branchCodes={allBranchCodes} />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <div className="font-mono text-xs text-fg">{r.vehicle_reg_no ?? "—"}</div>
                    {r.vehicle_model ? <div className="text-[11px] text-fg-faint">{r.vehicle_model}</div> : null}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <StatusBadge status={status} />
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg">
                    {r.estimate_amount != null ? inr(Number(r.estimate_amount)) : "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-fg-muted">
                    {r.payment_type === "CP" ? "Customer paid" : r.payment_type === "IP" ? "Insurance paid" : "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs text-fg">
                    {r.matched_ro_no ?? (r.pending_ro_no ? <span className="text-fg-faint">{r.pending_ro_no} (pending)</span> : "—")}
                  </td>
                  <td className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
                    {r.vehicle_image_url ? (
                      <button
                        type="button"
                        onClick={() => onPhotoClick(r.id)}
                        className="group relative h-10 w-14 overflow-hidden rounded border border-border hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        aria-label="View vehicle photo"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/bp-referrals/photo/${r.id}`}
                          alt="Vehicle"
                          loading="lazy"
                          className="h-full w-full object-cover transition-opacity group-hover:opacity-80"
                        />
                      </button>
                    ) : (
                      <span className="flex h-10 w-14 items-center justify-center rounded border border-border bg-surface-2 text-[10px] text-fg-faint">
                        No photo
                      </span>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Filters local to a KPI pop-up — independent of any page-level filters. */
export function SlideOverFilters({
  fromDate,
  toDate,
  branchFilter,
  setFromDate,
  setToDate,
  setBranchFilter,
  branchCodes,
}: {
  fromDate: string;
  toDate: string;
  branchFilter: string;
  setFromDate: (v: string) => void;
  setToDate: (v: string) => void;
  setBranchFilter: (v: string) => void;
  branchCodes: string[];
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <span className={eyebrow}>From</span>
        <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={`${control} px-2`} />
      </div>
      <div className="flex flex-col gap-1">
        <span className={eyebrow}>To</span>
        <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={`${control} px-2`} />
      </div>
      <div className="flex flex-col gap-1">
        <span className={eyebrow}>Branch</span>
        <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className={`${control} px-2`}>
          <option value="">All branches</option>
          {branchCodes.map((b) => (
            <option key={b} value={b}>
              {branchName(b)} ({b})
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Centered pop-up for a clicked KPI card — fixed backdrop, centered
 * rounded-xl box, own close button, sized wide enough to hold a full table.
 * `showBranchFilter` hides the branch dropdown for a single-branch view
 * (the branch hero section) where it would only ever have one option. */
export function KpiModal({
  title,
  rows,
  branchCodes,
  onClose,
  onPhotoClick,
  showBranchFilter = true,
}: {
  title: string;
  rows: BpmQueueReferral[];
  branchCodes: string[];
  onClose: () => void;
  onPhotoClick: (id: number) => void;
  showBranchFilter?: boolean;
}) {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  // Paginated the same way the main page's own "All referrals" table already
  // is (2026-11-30, at the user's request) — this pop-up used to render
  // every matching row in one long unpaginated scroll.
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 50;

  const filtered = useMemo(() => {
    const result = rows.filter((r) => {
      if (branchFilter && r.assigned_branch !== branchFilter) return false;
      if (fromDate && r.submitted_at) {
        const day = (r.submitted_at instanceof Date ? r.submitted_at.toISOString() : String(r.submitted_at)).slice(0, 10);
        if (day < fromDate) return false;
      }
      if (toDate && r.submitted_at) {
        const day = (r.submitted_at instanceof Date ? r.submitted_at.toISOString() : String(r.submitted_at)).slice(0, 10);
        if (day > toDate) return false;
      }
      return true;
    });
    // The Follow-up KPI mixes overdue and not-yet-overdue validated
    // referrals together — overdue ones come first. Within each group, sort
    // by Submitted date (desc) so the visible date column reads in order,
    // same as every other referral list in the app.
    if (title === "Follow-up") {
      result.sort((a, b) => {
        const aOverdue = classify(a) === "followup_overdue" ? 0 : 1;
        const bOverdue = classify(b) === "followup_overdue" ? 0 : 1;
        if (aOverdue !== bOverdue) return aOverdue - bOverdue;
        return hoursSince(b.submitted_at) - hoursSince(a.submitted_at);
      });
    }
    return result;
  }, [rows, fromDate, toDate, branchFilter, title]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount - 1);
  const paged = filtered.slice(clampedPage * PAGE_SIZE, (clampedPage + 1) * PAGE_SIZE);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-5xl flex-col rounded-xl border border-border bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-fg">{title}</h2>
            <p className="text-xs text-fg-muted">
              {filtered.length} of {rows.length} referral{rows.length === 1 ? "" : "s"}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-fg-faint hover:bg-surface-2">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <path d="M4 4l12 12M16 4L4 16" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {showBranchFilter ? (
            <div className="mb-4">
              <SlideOverFilters
                fromDate={fromDate}
                toDate={toDate}
                branchFilter={branchFilter}
                setFromDate={(v) => { setFromDate(v); setPage(0); }}
                setToDate={(v) => { setToDate(v); setPage(0); }}
                setBranchFilter={(v) => { setBranchFilter(v); setPage(0); }}
                branchCodes={branchCodes}
              />
            </div>
          ) : (
            <div className="mb-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1">
                  <span className={eyebrow}>From</span>
                  <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(0); }} className={`${control} px-2`} />
                </div>
                <div className="flex flex-col gap-1">
                  <span className={eyebrow}>To</span>
                  <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(0); }} className={`${control} px-2`} />
                </div>
              </div>
            </div>
          )}
          <ReferralTable rows={paged} onPhotoClick={onPhotoClick} allBranchCodes={branchCodes} />
          {pageCount > 1 ? (
            <div className="mt-2 flex items-center justify-end gap-2 text-xs text-fg-muted">
              <button
                type="button"
                disabled={clampedPage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-md border border-border-strong px-2 py-1 font-medium text-fg hover:bg-surface-2 disabled:opacity-40"
              >
                Prev
              </button>
              <span>Page {clampedPage + 1} of {pageCount}</span>
              <button
                type="button"
                disabled={clampedPage >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                className="rounded-md border border-border-strong px-2 py-1 font-medium text-fg hover:bg-surface-2 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
