"use client";

import { useActionState, useState } from "react";
import { indiaDate } from "@/lib/ce/rules";
import { recordAmcServiceVisitAction, type AmcServiceVisitState } from "../actions";

const initial: AmcServiceVisitState = { error: null, success: false };

const VISITED_OPTIONS: { value: "came_in" | "went_elsewhere" | "skipped"; label: string }[] = [
  { value: "came_in", label: "Came in to us" },
  { value: "went_elsewhere", label: "Went to another dealer" },
  { value: "skipped", label: "Confirmed — didn't go anywhere" },
];

/** The per-visit Service Info log's own form (2026-12-17, at the user's
 * request) — its own Save button, independent of the call-log UpdateForm
 * and the single-value ManualMileageForm above it (both of which it sits
 * alongside, not in place of — confirmed with the user). Lets a branch/CE
 * agent record what actually happened at a service visit — came in, went
 * elsewhere, or confirmed skipped — plus the odometer reading, so the PM
 * due-date projection and milestone reconciliation both pick it up (see
 * mergeAmcMileage and reconcile.ts in src/lib/amc). */
export function ServiceVisitForm({ contractId }: { contractId: string }) {
  const action = recordAmcServiceVisitAction.bind(null, contractId);
  const [state, formAction, pending] = useActionState(action, initial);
  const [visited, setVisited] = useState<"came_in" | "went_elsewhere" | "skipped">("came_in");

  return (
    <form action={formAction} key={state.success ? "saved" : "editing"} className="mt-4 space-y-3 border-t border-border-subtle pt-4">
      <div>
        <span className="text-xs font-medium text-fg-muted">Log a service visit</span>
        <p className="mt-0.5 text-[11px] text-fg-faint">Record what happened when the customer called or came in — this feeds both the due-date projection and the milestone schedule below.</p>
      </div>

      <label>
        <span className="block text-[11px] font-medium text-fg-muted">What happened</span>
        <select
          name="visited"
          value={visited}
          onChange={(e) => setVisited(e.target.value as typeof visited)}
          className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {VISITED_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="block text-[11px] font-medium text-fg-muted">Date</span>
          <input
            type="date"
            name="serviceDate"
            required
            max={indiaDate()}
            className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
        {visited !== "skipped" ? (
          <label>
            <span className="block text-[11px] font-medium text-fg-muted">Mileage (km)</span>
            <input
              type="number"
              name="mileageKm"
              required
              min={0}
              step={1}
              className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
        ) : null}
      </div>

      {visited === "went_elsewhere" ? (
        <label>
          <span className="block text-[11px] font-medium text-fg-muted">Where</span>
          <input
            type="text"
            name="dealerName"
            required
            maxLength={200}
            placeholder="e.g. Toyota Kochi"
            className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
      ) : null}

      {visited !== "skipped" ? (
        <label>
          <span className="block text-[11px] font-medium text-fg-muted">Which service / milestone km (optional)</span>
          <input
            type="number"
            name="milestoneKm"
            min={0}
            step={1}
            placeholder="e.g. 10000"
            className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
      ) : null}

      <label>
        <span className="block text-[11px] font-medium text-fg-muted">Note (optional)</span>
        <input
          type="text"
          name="note"
          maxLength={500}
          className="mt-1 w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </label>

      {state.error ? <p role="alert" className="text-xs text-bad">{state.error}</p> : null}
      {state.success ? <p role="status" className="text-xs text-good">Visit recorded.</p> : null}

      <button disabled={pending} className="h-8 w-full rounded-md border border-border-strong bg-surface text-xs font-medium text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60">
        {pending ? "Saving…" : "Save visit"}
      </button>
    </form>
  );
}
