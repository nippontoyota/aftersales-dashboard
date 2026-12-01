"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { control, eyebrow } from "@/lib/ui";
import { branchName } from "@/lib/branch-names";
import type { BranchRollupRow, InactiveReferralRow, PayoutHistoryRow, PayoutLedgerRow } from "@/lib/inactive-referrals/store";
import { classify, DetailModal, fmt, fmtDate, StatusBadge, type Stage } from "./referrals-queue-client";
import { AssignBranchForm, MarkPaidButton, RescanButton } from "./hq-controls";

function inr(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}

function iconBase(children: React.ReactNode) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-[18px] w-[18px]" aria-hidden="true">
      {children}
    </svg>
  );
}
const TotalIcon = () => iconBase(<><rect x="3" y="3" width="6" height="6" rx="1" /><rect x="11" y="3" width="6" height="6" rx="1" /><rect x="3" y="11" width="6" height="6" rx="1" /><rect x="11" y="11" width="6" height="6" rx="1" /></>);
const PhoneIcon = () => iconBase(<path d="M5 3h3l1.5 4-2 1.5a9 9 0 0 0 4 4l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A14 14 0 0 1 3.5 4.6 1.5 1.5 0 0 1 5 3z" strokeLinecap="round" strokeLinejoin="round" />);
const PhoneOffIcon = () => iconBase(<><path d="M5 3h3l1.5 4-2 1.5a9 9 0 0 0 4 4l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A14 14 0 0 1 3.5 4.6 1.5 1.5 0 0 1 5 3z" strokeLinecap="round" strokeLinejoin="round" /><path d="M3 3l14 14" strokeLinecap="round" /></>);
const CheckIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7 10l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" /></>);
const CalendarIcon = () => iconBase(<><rect x="3.5" y="4.5" width="13" height="12" rx="1.5" /><path d="M3.5 8.5h13M7 3v3M13 3v3" strokeLinecap="round" /></>);
const AlarmIcon = () => iconBase(<><circle cx="10" cy="11" r="6.5" /><path d="M10 8v3l2 1.5" strokeLinecap="round" strokeLinejoin="round" /><path d="M6 4.5 4 6.5M14 4.5l2 2" strokeLinecap="round" /></>);
const WrenchIcon = () => iconBase(<path d="M13.5 4a3.5 3.5 0 0 0-4.6 3.9L4 12.8V16h3.2l4.9-4.9a3.5 3.5 0 0 0 3.9-4.6l-2.3 2.3-1.8-.6-.6-1.8L13.5 4z" strokeLinecap="round" strokeLinejoin="round" />);
const XCircleIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7.5 7.5l5 5M12.5 7.5l-5 5" strokeLinecap="round" /></>);
const DashCircleIcon = () => iconBase(<><circle cx="10" cy="10" r="7" /><path d="M7 10h6" strokeLinecap="round" /></>);
const CalendarQuestionIcon = () => iconBase(<><rect x="3.5" y="4.5" width="13" height="12" rx="1.5" /><path d="M3.5 8.5h13M7 3v3M13 3v3" strokeLinecap="round" /><path d="M9 11.5a1 1 0 0 1 1-1c.6 0 1.2.4 1.2 1 0 .6-1.2.7-1.2 1.6" strokeLinecap="round" /><circle cx="10" cy="15" r="0.4" fill="currentColor" stroke="none" /></>);
const EyeIcon = () => iconBase(<><path d="M2.5 10S5.5 5 10 5s7.5 5 7.5 5-3 5-7.5 5-7.5-5-7.5-5z" strokeLinecap="round" strokeLinejoin="round" /><circle cx="10" cy="10" r="2" /></>);
const WalletIcon = () => iconBase(<><rect x="3" y="5.5" width="14" height="10" rx="1.5" /><path d="M3 8.5h14" /><circle cx="14" cy="11.5" r="1" fill="currentColor" stroke="none" /></>);
const BranchIcon = () => iconBase(<><path d="M5 3v6a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 12v5" strokeLinecap="round" /><circle cx="5" cy="3" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="10" cy="17" r="1.4" /></>);
const ListIcon = () => iconBase(<><path d="M7 5h10M7 10h10M7 15h10" strokeLinecap="round" /><circle cx="3.5" cy="5" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.5" cy="10" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.5" cy="15" r="0.9" fill="currentColor" stroke="none" /></>);
const ChevronRightIcon = () => iconBase(<path d="M7.5 4.5L13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />);

type AccentColor = "neutral" | "accent" | "info" | "warn" | "bad" | "good";
const ACCENT: Record<AccentColor, { edge: string; chip: string }> = {
  neutral: { edge: "bg-fg-faint", chip: "bg-surface-2 text-fg-muted" },
  accent: { edge: "bg-accent", chip: "bg-accent-soft text-accent-text" },
  info: { edge: "bg-info-solid", chip: "bg-info-soft text-info" },
  warn: { edge: "bg-warn-solid", chip: "bg-warn-soft text-warn-text" },
  bad: { edge: "bg-bad-solid", chip: "bg-bad-soft text-bad" },
  good: { edge: "bg-good-solid", chip: "bg-good-soft text-good-text" },
};

function KpiCard({ icon, color, label, value, onClick }: { icon: React.ReactNode; color: AccentColor; label: string; value: number; onClick: () => void }) {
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
    </button>
  );
}

function monthLabel(month: string): string {
  if (month === "all") return "All time";
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

/** Last 12 months plus "All time" — mirrors bp-referrals' own MonthPicker
 * exactly (see bp-ho-analytics-client.tsx). */
function monthOptions(selected: string): { value: string; label: string }[] {
  const opts: { value: string; label: string }[] = [{ value: "all", label: "All time" }];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    opts.push({ value, label: monthLabel(value) });
  }
  if (!opts.some((o) => o.value === selected)) opts.push({ value: selected, label: monthLabel(selected) });
  return opts;
}

function MonthPicker({ month }: { month: string }) {
  const router = useRouter();
  const opts = useMemo(() => monthOptions(month), [month]);
  return (
    <select value={month} onChange={(e) => router.push(`/referrals?month=${e.target.value}`)} className={`${control} px-2`}>
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const ALL_REFERRALS_PAGE_SIZE = 50;

export function ReferralsHqDashboard({
  referrals,
  liveReferrals,
  payoutLedger,
  payoutHistory,
  branchRollup,
  branchCodes,
  canAdmin = true,
  month,
}: {
  referrals: InactiveReferralRow[];
  /** Unscoped by month — Needs attention (no-show/not-verified/unassigned)
   * always reads from this instead of `referrals`, mirroring bp-referrals'
   * own liveReferrals convention. Falls back to `referrals` if omitted. */
  liveReferrals?: InactiveReferralRow[];
  payoutLedger: PayoutLedgerRow[];
  /** Settled payout records — omitted for a regional manager's own scoped
   * view, same gate as canAdmin. */
  payoutHistory?: PayoutHistoryRow[];
  branchRollup: BranchRollupRow[];
  /** Every branch code — for the Assign-branch form and the list's branch
   * filter. Company-wide for HQ; just the viewer's own region for a
   * regional manager. */
  branchCodes: string[];
  /** Hides the "Re-check pending RO entries" button, the Payout ledger's
   * "Mark paid" action, and Payment history — all company-wide write/admin
   * actions HQ gets but a regional manager's own scoped view doesn't.
   * Defaults to true (HQ). */
  canAdmin?: boolean;
  /** "YYYY-MM" or "all" — which month `referrals`/`branchRollup` are scoped
   * to (set server-side in page.tsx from ?month=). */
  month: string;
}) {
  const [activeStage, setActiveStage] = useState<Stage | null>(null);
  const [selected, setSelected] = useState<InactiveReferralRow | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [page, setPage] = useState(0);

  const classified = useMemo(() => referrals.map((r) => ({ r, stage: classify(r) })), [referrals]);
  const counts = useMemo(() => {
    const c: Record<Stage, number> = {
      to_call: 0, not_connected: 0, connected: 0, appointment_set: 0, pending_verification: 0, no_show: 0,
      visited_awaiting_ro: 0, ro_entered: 0, not_verified: 0, verified: 0,
      not_genuine: 0, not_interested: 0, lost: 0, self_arrived: 0,
    };
    for (const { stage } of classified) c[stage]++;
    return c;
  }, [classified]);
  const totalOwed = useMemo(() => payoutLedger.reduce((sum, r) => sum + r.amountOwed, 0), [payoutLedger]);

  const classifiedLive = useMemo(() => (liveReferrals ?? referrals).map((r) => ({ r, stage: classify(r) })), [liveReferrals, referrals]);
  const noShow = useMemo(() => classifiedLive.filter((c) => c.stage === "no_show").map((c) => c.r), [classifiedLive]);
  const notVerified = useMemo(() => classifiedLive.filter((c) => c.stage === "not_verified").map((c) => c.r), [classifiedLive]);
  const unassigned = useMemo(() => (liveReferrals ?? referrals).filter((r) => !r.assignedBranch), [liveReferrals, referrals]);

  const stageFiltered = activeStage ? referrals.filter((r) => classify(r) === activeStage) : referrals;
  const filtered = useMemo(() => {
    return stageFiltered.filter((r) => {
      if (branchFilter && r.assignedBranch !== branchFilter) return false;
      if (fromDate) {
        const day = (r.submittedAt instanceof Date ? r.submittedAt.toISOString() : String(r.submittedAt ?? "")).slice(0, 10);
        if (day < fromDate) return false;
      }
      if (toDate) {
        const day = (r.submittedAt instanceof Date ? r.submittedAt.toISOString() : String(r.submittedAt ?? "")).slice(0, 10);
        if (day > toDate) return false;
      }
      return true;
    });
  }, [stageFiltered, fromDate, toDate, branchFilter]);
  const hasFilters = fromDate || toDate || branchFilter;

  const pageCount = Math.max(1, Math.ceil(filtered.length / ALL_REFERRALS_PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount - 1);
  const paged = filtered.slice(clampedPage * ALL_REFERRALS_PAGE_SIZE, (clampedPage + 1) * ALL_REFERRALS_PAGE_SIZE);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {selected ? (
        <DetailModal referral={selected} ownBranch="" readOnly={true} branchCodes={branchCodes} onClose={() => setSelected(null)} />
      ) : null}

      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-fg">3C Referrals</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Company-wide inactive-customer re-engagement — {monthLabel(month)} — {referrals.length} referral{referrals.length === 1 ? "" : "s"}.
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <span className={eyebrow}>Month</span>
          <MonthPicker month={month} />
        </div>
      </div>

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-11">
        <KpiCard icon={<TotalIcon />} color="neutral" label="Total" value={referrals.length} onClick={() => setActiveStage(null)} />
        <KpiCard icon={<PhoneIcon />} color="accent" label="To call" value={counts.to_call} onClick={() => setActiveStage("to_call")} />
        <KpiCard icon={<PhoneOffIcon />} color="warn" label="Not connected" value={counts.not_connected} onClick={() => setActiveStage("not_connected")} />
        <KpiCard icon={<CheckIcon />} color="accent" label="Connected" value={counts.connected} onClick={() => setActiveStage("connected")} />
        <KpiCard icon={<CalendarIcon />} color="info" label="Appointment set" value={counts.appointment_set} onClick={() => setActiveStage("appointment_set")} />
        <KpiCard icon={<CalendarQuestionIcon />} color="warn" label="Appointment passed" value={counts.pending_verification} onClick={() => setActiveStage("pending_verification")} />
        <KpiCard icon={<AlarmIcon />} color="bad" label="No show" value={counts.no_show} onClick={() => setActiveStage("no_show")} />
        <KpiCard icon={<EyeIcon />} color="accent" label="Visited — RO pending" value={counts.visited_awaiting_ro} onClick={() => setActiveStage("visited_awaiting_ro")} />
        <KpiCard icon={<WrenchIcon />} color="accent" label="RO entered" value={counts.ro_entered} onClick={() => setActiveStage("ro_entered")} />
        <KpiCard icon={<XCircleIcon />} color="bad" label="Not verified" value={counts.not_verified} onClick={() => setActiveStage("not_verified")} />
        <KpiCard icon={<CheckIcon />} color="good" label="Verified" value={counts.verified} onClick={() => setActiveStage("verified")} />
        <KpiCard icon={<DashCircleIcon />} color="bad" label="Not genuine" value={counts.not_genuine} onClick={() => setActiveStage("not_genuine")} />
        <KpiCard icon={<DashCircleIcon />} color="neutral" label="Not interested" value={counts.not_interested} onClick={() => setActiveStage("not_interested")} />
        <KpiCard icon={<XCircleIcon />} color="bad" label="Lost" value={counts.lost} onClick={() => setActiveStage("lost")} />
        <KpiCard icon={<DashCircleIcon />} color="bad" label="Self arrived" value={counts.self_arrived} onClick={() => setActiveStage("self_arrived")} />
      </div>

      {/* Needs attention — live, not month-scoped, same convention as
       * bp-referrals' own overdue/dropped boxes. */}
      <div className="mb-8 grid gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-bad/30 bg-surface shadow-sm">
          <div className="flex items-center gap-2 border-b border-bad/20 bg-bad-soft/40 px-4 py-2.5">
            <AlarmIcon />
            <h2 className="text-sm font-bold text-bad">No show — follow up</h2>
            <span className="ml-auto text-xs font-semibold text-bad">{noShow.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-border">
            {noShow.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-fg-muted">Nothing here.</p>
            ) : (
              noShow.map((r) => (
                <div key={r.id} className="px-4 py-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-fg">{r.customerName}</span>
                    <span className="font-mono text-xs text-fg-faint">{r.vehicleRegNo}</span>
                  </div>
                  <div className="text-xs text-fg-faint">
                    {r.assignedBranch ? `${branchName(r.assignedBranch)} (${r.assignedBranch})` : "Unassigned"}
                    {r.appointmentDate ? ` · appointment was ${fmtDate(r.appointmentDate)}` : ""}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-bad/30 bg-surface shadow-sm">
          <div className="flex items-center gap-2 border-b border-bad/20 bg-bad-soft/40 px-4 py-2.5">
            <XCircleIcon />
            <h2 className="text-sm font-bold text-bad">Not verified</h2>
            <span className="ml-auto text-xs font-semibold text-bad">{notVerified.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-border">
            {notVerified.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-fg-muted">Nothing here.</p>
            ) : (
              notVerified.map((r) => (
                <div key={r.id} className="px-4 py-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-fg">{r.customerName}</span>
                    <span className="font-mono text-xs text-fg-faint">{r.pendingRoNo ?? "—"}</span>
                  </div>
                  <div className="text-xs text-fg-faint">{r.assignedBranch ? `${branchName(r.assignedBranch)} (${r.assignedBranch})` : "Unassigned"}</div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-bad/30 bg-surface shadow-sm">
          <div className="flex items-center gap-2 border-b border-bad/20 bg-bad-soft/40 px-4 py-2.5">
            <XCircleIcon />
            <h2 className="text-sm font-bold text-bad">Unassigned</h2>
            <span className="ml-auto text-xs font-semibold text-bad">{unassigned.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-border">
            {unassigned.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-fg-muted">Nothing unassigned.</p>
            ) : (
              unassigned.map((r) => (
                <div key={r.id} className="px-4 py-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-fg">{r.referringEmployeeName ?? "—"}</span>
                    <span className="font-mono text-xs text-fg-faint">{r.vehicleRegNo}</span>
                  </div>
                  <div className="mt-1 text-xs text-fg-faint">{r.referringEmployeeBranch || "—"}</div>
                  <div className="mt-1">
                    <AssignBranchForm referralId={r.id} branchCodes={branchCodes} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Payout ledger */}
      <div className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-fg">
            <WalletIcon /> Payout ledger <span className="text-xs font-normal text-fg-faint">(all-time balance, not month-scoped)</span>
          </h2>
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-fg">Total owed: {inr(totalOwed)}</span>
            <a href="/api/inactive-referrals/payout-export" className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover">
              Export CSV
            </a>
            {canAdmin ? <RescanButton /> : null}
          </div>
        </div>
        <div className="max-h-96 overflow-auto rounded-xl border border-border bg-surface shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-surface-2">
              <tr className="border-b border-border">
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Employee</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Branch</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Validated (₹50)</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Verified (₹200)</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Owed</th>
                {canAdmin ? <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">&nbsp;</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {payoutLedger.length === 0 ? (
                <tr>
                  <td colSpan={canAdmin ? 6 : 5} className="px-3 py-6 text-center text-sm text-fg-muted">
                    Nothing outstanding.
                  </td>
                </tr>
              ) : (
                payoutLedger.map((row, i) => (
                  <tr key={`${row.employeeId}-${i}`}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-fg">{row.employeeName ?? "—"}</div>
                      {row.employeeId ? <div className="text-xs text-fg-faint">ID: {row.employeeId}</div> : null}
                    </td>
                    <td className="px-3 py-2 text-fg-muted">{row.employeeBranch || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{row.validatedCount}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{row.completedCount}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-fg">{inr(row.amountOwed)}</td>
                    {canAdmin ? (
                      <td className="px-3 py-2 text-right">
                        <MarkPaidButton employeeId={row.employeeId} employeeName={row.employeeName} employeeBranch={row.employeeBranch} amount={row.amountOwed} />
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment history — HQ only, same gate as "Mark paid" itself. */}
      {canAdmin ? (
        <div className="mb-8">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-fg">
            <WalletIcon /> Payment history <span className="text-xs font-normal text-fg-faint">(all-time)</span>
          </h2>
          <div className="max-h-72 overflow-auto rounded-xl border border-border bg-surface shadow-sm">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-surface-2">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Employee</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Branch</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Amount</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Paid</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(payoutHistory ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-sm text-fg-muted">
                      No payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  (payoutHistory ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-fg">{row.employeeName || "—"}</div>
                        {row.employeeId ? <div className="text-xs text-fg-faint">ID: {row.employeeId}</div> : null}
                      </td>
                      <td className="px-3 py-2 text-fg-muted">{row.employeeBranch || "—"}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-fg">{inr(row.amount)}</td>
                      <td className="px-3 py-2 text-fg-muted">{fmt(row.paidAt)}</td>
                      <td className="px-3 py-2 text-fg-muted">{row.paidBy || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Branch breakdown */}
      <div className="mb-8">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-fg">
          <BranchIcon /> Branch breakdown
        </h2>
        <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2">
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Branch</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Region</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Total</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Validated</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Verified</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Not genuine</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Not interested</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Lost</th>
                <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {branchRollup.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-sm text-fg-muted">
                    No referrals yet.
                  </td>
                </tr>
              ) : (
                branchRollup.map((row) => (
                  <tr key={row.branch}>
                    <td className="px-3 py-2 font-medium text-fg">{branchName(row.branch)} ({row.branch})</td>
                    <td className="px-3 py-2 text-fg-muted">{row.region ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{row.total}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{row.validated}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{row.completed}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{row.notGenuine}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{row.notInterested}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{row.lost}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{row.pending}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Full referral list */}
      <div>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-fg">
          <ListIcon /> All referrals{activeStage ? ` — ${activeStage.replace(/_/g, " ")}` : ""}
        </h2>

        <div className="mb-4 flex flex-wrap items-end gap-3">
          {activeStage ? (
            <button type="button" onClick={() => setActiveStage(null)} className="h-8 rounded-md px-3 text-sm text-accent hover:underline">
              Clear stage filter
            </button>
          ) : null}
          <div className="flex flex-col gap-1">
            <span className={eyebrow}>From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(0); }}
              className={`${control} px-2`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className={eyebrow}>To</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); setPage(0); }}
              className={`${control} px-2`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className={eyebrow}>Branch</span>
            <select
              value={branchFilter}
              onChange={(e) => { setBranchFilter(e.target.value); setPage(0); }}
              className={`${control} px-2`}
            >
              <option value="">All branches</option>
              {branchCodes.map((b) => (
                <option key={b} value={b}>
                  {branchName(b)} ({b})
                </option>
              ))}
            </select>
          </div>
          {hasFilters ? (
            <button
              type="button"
              onClick={() => { setFromDate(""); setToDate(""); setBranchFilter(""); setPage(0); }}
              className="h-8 rounded-md px-3 text-sm text-fg-muted hover:bg-surface-2"
            >
              Clear
            </button>
          ) : null}
          <span className="ml-auto text-sm text-fg-muted">
            {filtered.length} {filtered.length === 1 ? "referral" : "referrals"}
            {hasFilters ? " (filtered)" : ""}
          </span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2">
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Submitted</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Customer</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Branch</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Reg No</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Status</th>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-fg-subtle">Appointment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-sm text-fg-muted">
                    Nothing here.
                  </td>
                </tr>
              ) : (
                paged.map((r) => (
                  <tr key={r.id} className="cursor-pointer transition-colors hover:bg-surface-2/50" onClick={() => setSelected(r)}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-fg-muted">{fmt(r.submittedAt)}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-fg">{r.customerName}</div>
                      <div className="text-[11px] text-fg-faint">{r.referringEmployeeName ?? r.referringEmployeeId}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-fg-muted" onClick={(e) => { if (!r.assignedBranch) e.stopPropagation(); }}>
                      {r.assignedBranch ? `${branchName(r.assignedBranch)} (${r.assignedBranch})` : <AssignBranchForm referralId={r.id} branchCodes={branchCodes} />}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-fg">{r.vehicleRegNo}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <StatusBadge stage={classify(r)} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-fg-muted">{r.appointmentDate ? fmtDate(r.appointmentDate) : "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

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
  );
}
