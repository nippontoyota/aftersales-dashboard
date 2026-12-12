"use client";

import { useActionState, useRef, useState } from "react";
import { control } from "@/lib/ui";
import { branchName } from "@/lib/branch-names";
import {
  assignBranchAction,
  hoTransferReferralAction,
  markPayoutPaidAction,
  payoutUploadAction,
  rescanUnmatchedReferralsAction,
  type BpHoActionState,
  type MarkPaidState,
  type PayoutUploadState,
  type RescanState,
} from "./bp-ho-actions";

const ASSIGN_INIT: BpHoActionState = { error: null, ok: false };
const HO_TRANSFER_INIT: BpHoActionState = { error: null, ok: false };

/** BP HO's own transfer control — unlike a BPM's "Transfer to another
 * branch" (bpm-queue-client.tsx's TransferControl), this isn't limited to
 * the viewer's own branch: BP HO can redirect any assigned referral to any
 * other branch, right from the main referral table. Only rendered for
 * referrals the vehicle hasn't reached yet — see transferReferralAsBpHo's
 * doc comment for why (2026-12-12, the user's explicit request). */
export function HoTransferControl({ referralId, currentBranch, branchCodes }: { referralId: number; currentBranch: string; branchCodes: string[] }) {
  const [state, action, pending] = useActionState(hoTransferReferralAction, HO_TRANSFER_INIT);
  const [open, setOpen] = useState(false);
  const options = branchCodes.filter((b) => b !== currentBranch);

  if (state.ok) return <span className="text-[11px] font-medium text-good">Transferred ✓</span>;

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-medium text-accent-text hover:underline">
        Transfer
      </button>
    );
  }

  return (
    <form action={action} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="id" value={referralId} />
      <select name="toBranch" required defaultValue="" className={`${control} h-7 px-1.5 text-xs`}>
        <option value="" disabled>
          To branch…
        </option>
        {options.map((b) => (
          <option key={b} value={b}>
            {branchName(b)} ({b})
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={pending}
        className="h-7 rounded-md bg-accent px-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-60"
      >
        {pending ? "…" : "Confirm"}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-fg-muted hover:underline">
        Cancel
      </button>
      {state.error ? <span className="w-full text-[11px] text-bad">{state.error}</span> : null}
    </form>
  );
}

/** BP HO manually resolving a referral whose free-text branch never
 * matched anything — shared by the main referral table and the KPI
 * slide-over, so an unassigned row looks and behaves the same everywhere
 * it shows up. */
export function AssignBranchForm({ referralId, branchCodes }: { referralId: number; branchCodes: string[] }) {
  const [state, action, pending] = useActionState(assignBranchAction, ASSIGN_INIT);
  return (
    <form action={action} className="flex items-center gap-1.5">
      <input type="hidden" name="id" value={referralId} />
      <select name="branch" required defaultValue="" className={`${control} h-7 px-1.5 text-xs`}>
        <option value="" disabled>
          Assign branch…
        </option>
        {branchCodes.map((b) => (
          <option key={b} value={b}>
            {branchName(b)} ({b})
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={pending}
        className="h-7 rounded-md bg-accent px-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-60"
      >
        {pending ? "…" : "Set"}
      </button>
      {state.error ? <span className="text-xs text-bad">{state.error}</span> : null}
    </form>
  );
}

const RESCAN_INIT: RescanState = { error: null, matchedCount: null };

/** The RO-match backstop button — re-checks every BPM-entered pending RO
 * number against every saved Cost & Sales Report - BP row, not just the next
 * upload (2026-10-26: repurposed from the old blind reg-no scan — see
 * ro-matcher.ts's rescanUnmatchedReferrals()). */
export function RescanButton() {
  const [state, action, pending] = useActionState(rescanUnmatchedReferralsAction, RESCAN_INIT);
  return (
    <div className="flex items-center gap-2">
      <form action={action}>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-surface-2 disabled:opacity-60"
        >
          {pending ? "Re-checking…" : "Re-check pending RO entries"}
        </button>
      </form>
      {state.matchedCount !== null ? (
        <span className="text-xs text-fg-muted">
          {state.matchedCount === 0 ? "No new matches found." : `Confirmed ${state.matchedCount} referral${state.matchedCount === 1 ? "" : "s"}.`}
        </span>
      ) : null}
      {state.error ? <span className="text-xs text-bad">{state.error}</span> : null}
    </div>
  );
}

const MARK_PAID_INIT: MarkPaidState = { error: null, ok: false };

function inr(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}

/** Settles one Payout ledger row — the write half of the "mark as paid"
 * feature (2026-11-06, at the user's request) that stops that table growing
 * forever; see markPayoutPaidAction and loadPayoutLedger's doc comment. The
 * row disappears from the ledger once this succeeds (its amountOwed nets to
 * 0 on the next load) and shows up in Payment history instead. */
export function MarkPaidButton({
  employeeId,
  employeeName,
  employeeBranch,
  amount,
}: {
  employeeId: string | null;
  employeeName: string | null;
  employeeBranch: string | null;
  amount: number;
}) {
  const [state, action, pending] = useActionState(markPayoutPaidAction, MARK_PAID_INIT);
  if (state.ok) return <span className="text-xs font-medium text-good">Paid ✓</span>;
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Mark ${inr(amount)} as paid to ${employeeName ?? "this employee"}?`)) e.preventDefault();
      }}
      className="inline-flex items-center gap-1.5"
    >
      <input type="hidden" name="employeeId" value={employeeId ?? ""} />
      <input type="hidden" name="employeeName" value={employeeName ?? ""} />
      <input type="hidden" name="employeeBranch" value={employeeBranch ?? ""} />
      <input type="hidden" name="amount" value={amount} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-border-strong px-2 py-1 text-xs font-medium text-fg-muted hover:bg-surface-2 disabled:opacity-60"
      >
        {pending ? "…" : "Mark paid"}
      </button>
      {state.error ? <span className="text-xs text-bad">{state.error}</span> : null}
    </form>
  );
}

const PAYOUT_UPLOAD_INIT: PayoutUploadState = { error: null, result: null };

/** The other half of the Payout ledger's Export/Upload round trip (2026-12-
 * 07, the user's request) — HR pays against the exported workbook, fills in
 * its "Amount Paid Now" column, and this uploads that same file back so
 * every row's payment is recorded in one go. Shows a per-row result (how
 * many matched, how many were skipped as zero, and the exact error on any
 * row that needs fixing) rather than a single pass/fail, so BP HO can
 * correct just the flagged rows and re-upload instead of starting over. */
export function PayoutUploadForm() {
  const [state, action, pending] = useActionState(payoutUploadAction, PAYOUT_UPLOAD_INIT);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <div className="flex flex-col items-end gap-1.5">
      <form
        ref={formRef}
        action={(formData) => {
          action(formData);
          formRef.current?.reset();
        }}
        className="inline-flex items-center gap-1.5"
      >
        <input
          type="file"
          name="file"
          accept=".xlsx"
          required
          className="w-44 text-xs file:mr-2 file:rounded-md file:border-0 file:bg-surface-2 file:px-2 file:py-1 file:text-xs file:font-medium file:text-fg-muted hover:file:bg-border"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-border-strong px-2 py-1 text-xs font-medium text-fg-muted hover:bg-surface-2 disabled:opacity-60"
        >
          {pending ? "Uploading…" : "Upload"}
        </button>
      </form>
      {state.error ? <span className="max-w-xs text-right text-xs text-bad">{state.error}</span> : null}
      {state.result ? (
        <div className="max-w-xs rounded-md border border-border bg-surface-2 px-2 py-1.5 text-right text-xs text-fg-muted">
          <div className="font-medium text-good">
            {state.result.matched} payment{state.result.matched === 1 ? "" : "s"} recorded ({inr(state.result.totalPaid)}), {state.result.skipped} skipped.
          </div>
          {state.result.errors.length > 0 ? (
            <ul className="mt-1 list-inside list-disc text-left text-bad">
              {state.result.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
