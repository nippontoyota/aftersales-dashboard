import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { CE_STATUSES, formatCeDate, indiaDate, type CeStatus } from "@/lib/ce/rules";
import { loadAmcLeadPage, type AmcUrgencyFilter } from "@/lib/amc/store";
import { REGIONS } from "@/lib/regions";
import { CeShell } from "../ce-shell";
import { FilterBar, MultiSelectFilter } from "../filter-bar";
import { ContactLink } from "../contact-link";
import { SelectAllCheckbox } from "../select-all-checkbox";
import { assignAmcLeadsEvenlyAction } from "./actions";
import { AmcBulkUpdateForm } from "./bulk-update-form";

// "MRS follow-up already scheduled" never applies here — same reasoning as
// Conquest's own status list (an AMC lead was never on an MRS list).
const AMC_STATUSES: CeStatus[] = CE_STATUSES.filter((s) => s !== "MRS follow-up already scheduled");
const URGENCY_OPTIONS: { value: AmcUrgencyFilter; label: string }[] = [
  { value: "past_expiry", label: "At risk of lapsing" },
  { value: "overdue", label: "Overdue" },
  { value: "upcoming", label: "Upcoming" },
];

type Params = { q?: string | string[]; status?: string | string[]; urgency?: string | string[]; dealer?: string | string[]; page?: string | string[]; assigned?: string | string[]; assignError?: string | string[] };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const many = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []).slice(0, 100);

function href(params: Record<string, string | string[] | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => search.append(key, item));
    else if (value) search.set(key, value);
  }
  return `/ce/amc${search.size ? `?${search}` : ""}`;
}

function searchString(params: Record<string, string | string[] | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => search.append(key, item));
    else if (value) search.set(key, value);
  }
  return search.size ? `?${search}` : "";
}

function DownloadIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5" aria-hidden="true"><path d="M8 2v8m0 0 3-3m-3 3-3-3M2.5 11.5V13a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

/** Wraps the lead rows in the "Assign evenly" bulk-assign form for a CE
 * head, same pattern as Conquest/MRS's own AssignableRows. */
function AssignableRows({ canAssign, returnTo, children }: { canAssign: boolean; returnTo: string; children: React.ReactNode }) {
  if (!canAssign) return <>{children}</>;
  return (
    <form action={assignAmcLeadsEvenlyAction}>
      <input type="hidden" name="returnTo" value={returnTo} />
      {children}
      <button type="submit" className="mt-3 inline-flex h-9 items-center rounded-md border border-border-strong bg-surface px-4 text-xs font-medium text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        Assign evenly to your team
      </button>
    </form>
  );
}

function UrgencyBadge({ overdueCount, pastExpiryCount, upcomingCount }: { overdueCount: number; pastExpiryCount: number; upcomingCount: number }) {
  if (pastExpiryCount > 0) return <span className="rounded-full bg-bad-soft px-2 py-1 text-[10px] font-semibold text-bad">At risk of lapsing</span>;
  if (overdueCount > 0) return <span className="rounded-full bg-warn-soft px-2 py-1 text-[10px] font-semibold text-warn">Overdue ×{overdueCount}</span>;
  return <span className="rounded-full bg-info-soft px-2 py-1 text-[10px] font-semibold text-info">Upcoming ×{upcomingCount}</span>;
}

export default async function CeAmcPage({ searchParams }: { searchParams: Promise<Params> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "hq" && admin.role !== "regional") redirect("/");
  const canAssign = admin.role === "ce_head";
  const canEditCalls = admin.role === "ce_head" || admin.role === "ce_agent";
  const showAssignedTo = admin.role === "ce_head" || admin.role === "hq";
  const assignedTo = admin.role === "ce_agent" ? admin.username : undefined;
  // Read-only, scoped to their own region's dealers (2026-12-17, at the
  // user's request) — same dealer_code = any(...) filter loadAmcLeadPage
  // already supports for the "Allocated dealer" picker, just forced here
  // rather than left to the query string, so a regional account can't
  // widen it by hand.
  const regionDealers: readonly string[] | null = admin.role === "regional" ? REGIONS[admin.region] : null;

  const raw = await searchParams;
  const query = one(raw.q)?.trim().slice(0, 100) || undefined;
  const requestedDealers = many(raw.dealer);
  const dealers = regionDealers ? (requestedDealers.length ? requestedDealers.filter((d) => regionDealers.includes(d)) : [...regionDealers]) : requestedDealers;
  const statuses = many(raw.status).filter((item): item is CeStatus => AMC_STATUSES.includes(item as CeStatus));
  const urgency = many(raw.urgency).filter((item): item is AmcUrgencyFilter => URGENCY_OPTIONS.some((o) => o.value === item));
  const page = Math.max(1, Number.parseInt(one(raw.page) ?? "1", 10) || 1);
  const assignedCount = Number.parseInt(one(raw.assigned) ?? "", 10);
  const assignError = one(raw.assignError);
  const today = indiaDate();
  const data = await loadAmcLeadPage({ today, query, statuses, urgency, dealers, assignedTo, page });
  const shared = { q: query, status: statuses, urgency, dealer: dealers };
  const hasFilters = Boolean(query || statuses.length || urgency.length || dealers.length);
  const backTo = href({ ...shared, page: data.page > 1 ? String(data.page) : undefined });
  const leadHref = (id: string) => `/ce/amc/${id}?from=${encodeURIComponent(backTo)}`;

  return (
    <CeShell admin={admin} current="amc">
      <main className="mx-auto w-full max-w-[1500px] p-4 sm:p-6">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-faint">Customer Engagement</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-fg">AMC due services</h1>
          <p className="mt-1 text-sm text-fg-subtle">
            Active Annual Maintenance Contracts with at least one prepaid PM service not yet availed. Due dates are projected from each vehicle&apos;s own usage rate against its contract&apos;s KM schedule — &quot;at risk of lapsing&quot; means the contract will likely expire before the customer reaches that service at their current pace.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <Link href={href({ ...shared, urgency: [], page: undefined })} aria-current={urgency.length === 0 ? "page" : undefined} className={`rounded-full border px-3 py-1.5 text-xs font-medium ${urgency.length === 0 ? "border-accent bg-accent-soft text-accent-text" : "border-border-strong text-fg-muted hover:bg-surface-2"}`}>
            All <span className="tabular-nums text-fg-faint">({data.total.toLocaleString("en-IN")})</span>
          </Link>
          {URGENCY_OPTIONS.map((option) => (
            <Link
              key={option.value}
              href={href({ ...shared, urgency: urgency.includes(option.value) ? urgency.filter((u) => u !== option.value) : [...urgency, option.value], page: undefined })}
              aria-current={urgency.includes(option.value) ? "page" : undefined}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${urgency.includes(option.value) ? "border-accent bg-accent-soft text-accent-text" : "border-border-strong text-fg-muted hover:bg-surface-2"}`}
            >
              {option.label} <span className="tabular-nums text-fg-faint">({data.urgencyCounts[option.value].toLocaleString("en-IN")})</span>
            </Link>
          ))}
        </div>

        <FilterBar clearHref="/ce/amc" active={hasFilters}>
          <label className="min-w-[220px] flex-1 self-start">
            <span className="sr-only">Search customer name, VIN, AMC Sale ID, or contact</span>
            <input name="q" defaultValue={query} placeholder="Search name, VIN, AMC Sale ID, or contact" className="h-9 w-full rounded-md border border-border-strong bg-surface px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
          </label>
          <MultiSelectFilter label="Allocated dealer" allLabel="All dealers" name="dealer" selected={dealers} options={data.dealers.map((dealer) => ({ value: dealer, label: dealer }))} />
          <MultiSelectFilter label="Workflow" allLabel="All workflows" name="status" selected={statuses} options={AMC_STATUSES.map((item) => ({ value: item, label: item }))} />
        </FilterBar>

        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="text-xs text-fg-faint">{data.total.toLocaleString("en-IN")} lead{data.total === 1 ? "" : "s"}</div>
          <div className="flex items-center gap-2">
            {canEditCalls ? <AmcBulkUpdateForm /> : null}
            <a
              href={`/api/ce/amc-export${searchString(shared)}`}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-border-strong px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <DownloadIcon /> Download Excel
            </a>
          </div>
        </div>

        {Number.isFinite(assignedCount) ? (
          <div className="mt-3 rounded-md border border-good-soft bg-good-soft px-3 py-2 text-xs font-medium text-good">Assigned {assignedCount} lead{assignedCount === 1 ? "" : "s"} evenly across your team.</div>
        ) : assignError ? (
          <div className="mt-3 rounded-md border border-bad-soft bg-bad-soft px-3 py-2 text-xs font-medium text-bad">{assignError}</div>
        ) : null}

        {data.rows.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center text-sm text-fg-subtle">No leads match these filters.</div>
        ) : (
          <AssignableRows canAssign={canAssign} returnTo={backTo}>
            <div className="mt-3 hidden overflow-x-auto rounded-lg border border-border bg-surface shadow-card md:block">
              <table className="w-full min-w-[1100px] text-left text-xs">
                <thead className="bg-surface-2 text-[10px] uppercase tracking-wide text-fg-faint"><tr>
                  {canAssign ? <th className="px-3 py-2.5 font-semibold"><SelectAllCheckbox name="contractId" className="h-3.5 w-3.5 accent-[var(--color-accent)]" /></th> : null}
                  {["Customer", "Contact", "VIN", "Model", "Dealer", "Expiry", "Urgency", "Workflow", ...(showAssignedTo ? ["Assigned to"] : []), "Action"].map((label) => (
                    <th key={label} className="px-3 py-2.5 font-semibold">{label}</th>
                  ))}
                </tr></thead>
                <tbody className="divide-y divide-border-subtle">
                  {data.rows.map((lead) => (
                    <tr key={lead.contractId} className="hover:bg-surface-2/60">
                      {canAssign ? <td className="px-3 py-3"><input type="checkbox" name="contractId" value={lead.contractId} className="h-3.5 w-3.5 accent-[var(--color-accent)]" /></td> : null}
                      <td className="px-3 py-3 font-medium"><Link href={leadHref(lead.contractId)} className="text-accent-text underline decoration-transparent underline-offset-2 hover:decoration-current focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{lead.customerName || "Unnamed customer"}</Link></td>
                      <td className="px-3 py-3 text-fg-muted"><ContactLink value={lead.contactNumber} /></td>
                      <td className="px-3 py-3 font-mono text-[11px] text-fg-muted">{lead.vin}</td>
                      <td className="px-3 py-3 text-fg-muted">{lead.model || "—"}</td>
                      <td className="px-3 py-3 text-fg-muted">{lead.dealerCode}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-fg-muted">{formatCeDate(lead.expiryDate)}</td>
                      <td className="px-3 py-3"><UrgencyBadge overdueCount={lead.overdueCount} pastExpiryCount={lead.pastExpiryCount} upcomingCount={lead.upcomingCount} /></td>
                      <td className="whitespace-nowrap px-3 py-3 text-fg-muted">{lead.status}</td>
                      {showAssignedTo ? <td className="whitespace-nowrap px-3 py-3 text-fg-muted">{lead.assignedTo ?? "—"}</td> : null}
                      <td className="px-3 py-3"><Link href={leadHref(lead.contractId)} className="inline-flex h-8 items-center whitespace-nowrap rounded-md border border-border-strong px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Open lead</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-3 space-y-2 md:hidden">
              {canAssign ? <label className="flex items-center gap-2 text-xs font-medium text-fg-muted"><SelectAllCheckbox name="contractId" className="h-3.5 w-3.5 accent-[var(--color-accent)]" /> Select all</label> : null}
              {data.rows.map((lead) => (
                <article key={lead.contractId} className="rounded-lg border border-border bg-surface p-4 shadow-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2">
                      {canAssign ? <input type="checkbox" name="contractId" value={lead.contractId} className="mt-1 h-3.5 w-3.5 accent-[var(--color-accent)]" /> : null}
                      <div><Link href={leadHref(lead.contractId)} className="font-medium text-fg hover:text-accent-text focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{lead.customerName || "Unnamed customer"}</Link><div className="mt-0.5 break-all font-mono text-[11px] text-fg-faint">{lead.vin}</div></div>
                    </div>
                    <UrgencyBadge overdueCount={lead.overdueCount} pastExpiryCount={lead.pastExpiryCount} upcomingCount={lead.upcomingCount} />
                  </div>
                  <div className="mt-2 text-xs text-fg-muted"><ContactLink value={lead.contactNumber} />{lead.model ? <span> · {lead.model}</span> : null}</div>
                  <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-3 text-xs text-fg-muted"><span>{lead.dealerCode} · {lead.status} · expires {formatCeDate(lead.expiryDate)}{showAssignedTo ? ` · ${lead.assignedTo ?? "unassigned"}` : ""}</span><Link href={leadHref(lead.contractId)} className="font-medium text-accent-text">Open lead →</Link></div>
                </article>
              ))}
            </div>
          </AssignableRows>
        )}

        {data.pageCount > 1 ? (
          <nav className="mt-5 flex items-center justify-between" aria-label="AMC lead pages">
            {data.page > 1 ? <Link href={href({ ...shared, page: String(data.page - 1) })} className="rounded-md border border-border px-3 py-1.5 text-sm text-fg-muted hover:bg-surface-2">Previous</Link> : <span />}
            <span className="text-xs text-fg-faint">Page {data.page} of {data.pageCount}</span>
            {data.page < data.pageCount ? <Link href={href({ ...shared, page: String(data.page + 1) })} className="rounded-md border border-border px-3 py-1.5 text-sm text-fg-muted hover:bg-surface-2">Next</Link> : <span />}
          </nav>
        ) : null}
      </main>
    </CeShell>
  );
}
