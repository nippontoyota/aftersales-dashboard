"use client";

import { useActionState } from "react";
import { formatCeDate, formatCeDateTime, indiaDate } from "@/lib/ce/rules";
import { recordAmcManualMileageAction, type AmcManualMileageState } from "../actions";

const initial: AmcManualMileageState = { error: null, success: false };

/** The manual "serviced elsewhere" mileage correction (2026-12-10, at the
 * user's request) — its own small form with its own Save button,
 * independent of the call-log UpdateForm above it, so either can be filled
 * in without the other. Lets CE/branch record a vehicle's actual
 * last-serviced km/date when that service happened at another dealer and
 * so never reached our own DMS, correcting the PM due-date projection
 * (see mergeAmcMileage in src/lib/amc/rules.ts) without pretending a call
 * was made. */
export function ManualMileageForm({
  contractId,
  manualMileage,
  manualMileageDate,
  manualMileageNote,
  manualMileageRecordedBy,
  manualMileageRecordedAt,
}: {
  contractId: string;
  manualMileage: number | null;
  manualMileageDate: string | null;
  manualMileageNote: string | null;
  manualMileageRecordedBy: string | null;
  manualMileageRecordedAt: string | null;
}) {
  const action = recordAmcManualMileageAction.bind(null, contractId);
  const [state, formAction, pending] = useActionState(action, initial);

  return (
    <form action={formAction} className="mt-4 space-y-3 border-t border-border-subtle pt-4">
      <div>
        <span className="text-xs font-medium text-fg-muted">Serviced elsewhere? Correct the mileage on file</span>
        <p className="mt-0.5 text-[11px] text-fg-faint">If the customer mentions a service done at another dealer, record it here so the due-date projection uses it.</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="block text-[11px] font-medium text-fg-muted">Mileage at that service (km)</span>
          <input
            type="number"
            name="mileage"
            required
            min={0}
            step={1}
            defaultValue={manualMileage ?? undefined}
            className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
        <label>
          <span className="block text-[11px] font-medium text-fg-muted">Service date</span>
          <input
            type="date"
            name="serviceDate"
            required
            max={indiaDate()}
            defaultValue={manualMileageDate ?? undefined}
            className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
      </div>

      <label>
        <span className="block text-[11px] font-medium text-fg-muted">Where (optional)</span>
        <input
          type="text"
          name="note"
          maxLength={500}
          placeholder="e.g. Toyota Kochi"
          defaultValue={manualMileageNote ?? undefined}
          className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </label>

      {state.error ? <p role="alert" className="text-xs text-bad">{state.error}</p> : null}
      {state.success ? <p role="status" className="text-xs text-good">Mileage correction saved.</p> : null}

      <button disabled={pending} className="h-8 w-full rounded-md border border-border-strong bg-surface text-xs font-medium text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60">
        {pending ? "Saving…" : "Save correction"}
      </button>

      {manualMileageRecordedBy && manualMileageRecordedAt ? (
        <p className="text-[10px] text-fg-faint">Last corrected by {manualMileageRecordedBy} on {formatCeDateTime(manualMileageRecordedAt)}{manualMileageDate ? ` — serviced ${formatCeDate(manualMileageDate)}` : ""}.</p>
      ) : null}
    </form>
  );
}
