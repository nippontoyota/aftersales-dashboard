"use client";

import { useRouter } from "next/navigation";

type BillDeskDocumentType = "service" | "accessories" | "amc" | "body_paint" | "parts_counter_sale" | "unknown";
type BillDeskParseStatus = "ok" | "needs_review";

type BillDeskBillRow = {
  billdeskBillId: string;
  branchCode: string | null;
  jobCardReference: string | null;
  invoiceReference: string | null;
  invoiceDate: string | null;
  customerName: string | null;
  vehicleNo: string | null;
  documentType: BillDeskDocumentType;
  labourAmount: number | null;
  partsAmount: number | null;
  totalAmount: number | null;
  parseStatus: BillDeskParseStatus;
  parseNotes: string | null;
};

const DOCUMENT_TYPE_LABEL: Record<BillDeskDocumentType, string> = {
  service: "Service",
  accessories: "Accessories",
  amc: "AMC",
  body_paint: "Body & Paint",
  parts_counter_sale: "Parts Counter Sale",
  unknown: "Unknown",
};

function rs(n: number | null): string {
  if (n === null) return "—";
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function BillDeskBillsClient({
  bills,
  showBranchColumn = false,
  branchOptions = [],
  selectedBranch,
  fromDate,
  toDate,
}: {
  bills: BillDeskBillRow[];
  /** Shown whenever the viewer's scope spans more than one branch (regional
   * managers, HQ) — dropped for a branch admin's own single-branch view, and
   * also once a branch filter narrows the view to one branch. */
  showBranchColumn?: boolean;
  /** Branches the viewer is allowed to filter down to — empty for a branch
   * admin (their scope is already a single branch), so no filter is shown. */
  branchOptions?: string[];
  /** The currently-applied `?branch=` filter, if any. */
  selectedBranch?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const router = useRouter();

  function navigate(next: { branch?: string; from?: string; to?: string }) {
    const params = new URLSearchParams();
    const branch = next.branch !== undefined ? next.branch : selectedBranch;
    const from = next.from !== undefined ? next.from : fromDate;
    const to = next.to !== undefined ? next.to : toDate;
    if (branch) params.set("branch", branch);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    router.push(qs ? `/billdesk?${qs}` : "/billdesk", { scroll: false });
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {branchOptions.length > 0 ? (
          <>
            <label htmlFor="billdesk-branch-select" className="text-sm font-medium text-fg-muted">
              Branch
            </label>
            <select
              id="billdesk-branch-select"
              value={selectedBranch ?? "All"}
              onChange={(e) => navigate({ branch: e.target.value === "All" ? undefined : e.target.value })}
              className="h-9 rounded-md border border-border-strong bg-surface px-3 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="All">All branches</option>
              {branchOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </>
        ) : null}

        <label htmlFor="billdesk-from-date" className="text-sm font-medium text-fg-muted">
          From
        </label>
        <input
          id="billdesk-from-date"
          type="date"
          value={fromDate ?? ""}
          onChange={(e) => navigate({ from: e.target.value || undefined })}
          className="h-9 rounded-md border border-border-strong bg-surface px-3 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
        />

        <label htmlFor="billdesk-to-date" className="text-sm font-medium text-fg-muted">
          To
        </label>
        <input
          id="billdesk-to-date"
          type="date"
          value={toDate ?? ""}
          onChange={(e) => navigate({ to: e.target.value || undefined })}
          className="h-9 rounded-md border border-border-strong bg-surface px-3 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
        />

        {(fromDate || toDate) && (
          <button
            onClick={() => navigate({ from: undefined, to: undefined })}
            className="text-sm text-accent-text hover:underline"
          >
            Clear dates
          </button>
        )}
      </div>

      <div className="rounded-lg border border-border bg-surface overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border-subtle text-left text-fg-subtle">
              {showBranchColumn && <th className="px-3 py-2 font-medium">Branch</th>}
              <th className="px-3 py-2 font-medium">Invoice Date</th>
              <th className="px-3 py-2 font-medium">Invoice No.</th>
              <th className="px-3 py-2 font-medium">Job Card</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium text-right">Labour</th>
              <th className="px-3 py-2 font-medium text-right">Parts</th>
              <th className="px-3 py-2 font-medium text-right">Total</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr
                key={b.billdeskBillId}
                className={`border-b border-border-subtle last:border-0 ${b.parseStatus === "needs_review" ? "bg-warn-soft" : ""}`}
              >
                {showBranchColumn && <td className="px-3 py-2 text-fg">{b.branchCode ?? "—"}</td>}
                <td className="px-3 py-2 text-fg">{formatDate(b.invoiceDate)}</td>
                <td className="px-3 py-2 text-fg">{b.invoiceReference ?? "—"}</td>
                <td className="px-3 py-2 text-fg">{b.jobCardReference ?? "—"}</td>
                <td className="px-3 py-2 text-fg">{DOCUMENT_TYPE_LABEL[b.documentType]}</td>
                <td className="px-3 py-2 text-right text-fg">{rs(b.labourAmount)}</td>
                <td className="px-3 py-2 text-right text-fg">{rs(b.partsAmount)}</td>
                <td className="px-3 py-2 text-right text-fg">{rs(b.totalAmount)}</td>
                <td className="px-3 py-2">
                  {b.parseStatus === "needs_review" ? (
                    <span className="inline-flex items-center rounded-full border border-warn/40 bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
                      Needs review
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-border-strong px-2 py-0.5 text-[11px] font-medium text-fg-subtle">
                      Ok
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-fg-subtle max-w-[320px] whitespace-normal">{b.parseNotes ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
