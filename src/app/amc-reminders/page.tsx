import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { adminIdentityLabel, listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { formatCeDate, indiaDate } from "@/lib/ce/rules";
import { loadAmcDealerReminders, type AmcDealerReminderRow } from "@/lib/amc/store";
import { amcUrgencyBucket, type AmcUrgencyBucket } from "@/lib/amc/rules";

function isUrgencyBucket(value: string | undefined): value is AmcUrgencyBucket {
  return value === "at_risk" || value === "overdue" || value === "upcoming";
}

function DownloadIcon() {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5" aria-hidden="true"><path d="M8 2v8m0 0 3-3m-3 3-3-3M2.5 11.5V13a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function UrgencyBadge({ overdueCount, pastExpiryCount, upcomingCount }: { overdueCount: number; pastExpiryCount: number; upcomingCount: number }) {
  const bucket = amcUrgencyBucket({ pastExpiryCount, overdueCount });
  if (bucket === "at_risk") return <span className="rounded-full bg-bad-soft px-2 py-1 text-[10px] font-semibold text-bad">At risk of lapsing</span>;
  if (bucket === "overdue") return <span className="rounded-full bg-warn-soft px-2 py-1 text-[10px] font-semibold text-warn">Overdue ×{overdueCount}</span>;
  return <span className="rounded-full bg-info-soft px-2 py-1 text-[10px] font-semibold text-info">Upcoming ×{upcomingCount}</span>;
}

function RemindersTable({ rows, backHref, emptyMessage }: { rows: AmcDealerReminderRow[]; backHref: string; emptyMessage: string }) {
  if (rows.length === 0) {
    return <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center text-sm text-fg-subtle">{emptyMessage}</div>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
      <table className="w-full min-w-[900px] text-left text-xs">
        <thead className="bg-surface-2 text-[10px] uppercase tracking-wide text-fg-faint"><tr>
          {["Customer", "Contact", "VIN", "Model", "AMC Sale ID", "Expires", "Status"].map((label) => (
            <th key={label} className="px-3 py-2.5 font-semibold">{label}</th>
          ))}
        </tr></thead>
        <tbody className="divide-y divide-border-subtle">
          {rows.map((row) => (
            <tr key={row.contractId} className="hover:bg-surface-2/60">
              <td className="px-3 py-3 font-medium text-fg">
                <Link href={`/ce/amc/${row.contractId}?from=${encodeURIComponent(backHref)}`} className="hover:text-accent-text hover:underline">
                  {row.customerName || "Unnamed customer"}
                </Link>
              </td>
              <td className="px-3 py-3 text-fg-muted">{row.contactNumber || "—"}</td>
              <td className="px-3 py-3 font-mono text-[11px] text-fg-muted">{row.vin}</td>
              <td className="px-3 py-3 text-fg-muted">{row.model || "—"}</td>
              <td className="px-3 py-3 font-mono text-[11px] text-fg-muted">{row.amcSaleId}</td>
              <td className="whitespace-nowrap px-3 py-3 text-fg-muted">{formatCeDate(row.expiryDate)}</td>
              <td className="px-3 py-3"><UrgencyBadge overdueCount={row.overdueCount} pastExpiryCount={row.pastExpiryCount} upcomingCount={row.upcomingCount} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CARD_STYLE: Record<AmcUrgencyBucket, { label: string; border: string; bg: string; text: string; ring: string }> = {
  at_risk: { label: "At risk of lapsing", border: "border-bad-soft", bg: "bg-bad-soft", text: "text-bad", ring: "ring-bad" },
  overdue: { label: "Overdue", border: "border-warn-soft", bg: "bg-warn-soft", text: "text-warn", ring: "ring-warn" },
  upcoming: { label: "Upcoming", border: "border-info-soft", bg: "bg-info-soft", text: "text-info", ring: "ring-info" },
};

/** Each card links to itself with ?status=<bucket> set, except the
 * currently-active one, which links back with status cleared — click to
 * filter the table below, click again to see everything. Counts always
 * reflect the full, unfiltered row set so switching cards never changes
 * what the other two numbers say. */
function Summary({ rows, selected, statusHref }: { rows: AmcDealerReminderRow[]; selected: AmcUrgencyBucket | null; statusHref: (status?: AmcUrgencyBucket) => string }) {
  const counts: Record<AmcUrgencyBucket, number> = { at_risk: 0, overdue: 0, upcoming: 0 };
  for (const row of rows) counts[amcUrgencyBucket(row)] += 1;
  return (
    <div className="grid grid-cols-3 gap-3">
      {(Object.keys(CARD_STYLE) as AmcUrgencyBucket[]).map((bucket) => {
        const style = CARD_STYLE[bucket];
        const active = selected === bucket;
        return (
          <Link
            key={bucket}
            href={statusHref(active ? undefined : bucket)}
            aria-current={active ? "page" : undefined}
            className={`block rounded-lg border p-4 text-left transition hover:brightness-95 ${style.border} ${style.bg} ${active ? `ring-2 ring-offset-2 ring-offset-canvas ${style.ring}` : ""}`}
          >
            <p className={`text-[10px] font-semibold uppercase tracking-wide ${style.text}`}>{style.label}</p>
            <p className={`mt-1 text-2xl font-semibold ${style.text}`}>{counts[bucket]}</p>
          </Link>
        );
      })}
    </div>
  );
}

const Intro = () => (
  <div className="mb-4">
    <h1 className="text-xl font-semibold tracking-tight text-fg">AMC Reminders</h1>
    <p className="mt-1 text-sm text-fg-subtle">
      Customers with an active Annual Maintenance Contract who haven&apos;t availed a prepaid PM service yet. &quot;At risk of lapsing&quot; means the service is due later than when the contract expires at the customer&apos;s current usage rate — call them before the AMC runs out. Our Customer Engagement team also sees this list and will call independently; this is a reminder for the branch to do the same.
    </p>
  </div>
);

const NOTHING_DUE_MESSAGE = "No customers currently have a prepaid service due. Nothing to remind right now.";
const NO_MATCH_MESSAGE = "No customers in this category right now.";

function DownloadLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-border-strong px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <DownloadIcon /> Download Excel
    </a>
  );
}

export default async function AmcRemindersPage({ searchParams }: { searchParams: Promise<{ dealer?: string; status?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role !== "branch" && admin.role !== "hq") redirect("/dashboard");

  const today = indiaDate();
  const nav = await loadNavState(admin);
  const { status } = await searchParams;
  const selectedStatus = isUrgencyBucket(status) ? status : null;

  if (admin.role === "branch") {
    const { rows } = await loadAmcDealerReminders(admin.branch, today);
    const filteredRows = selectedStatus ? rows.filter((row) => amcUrgencyBucket(row) === selectedStatus) : rows;
    const statusHref = (next?: AmcUrgencyBucket) => `/amc-reminders${next ? `?status=${next}` : ""}`;
    const exportHref = `/api/amc-reminders/export${selectedStatus ? `?status=${selectedStatus}` : ""}`;
    return (
      <AppShell
        current="amc-reminders"
        showDashboardLink={admin.canViewDashboard}
        isBranch={true}
        companyTabs={nav.companyTabs}
        canUpload={nav.canUpload}
        slimNav={nav.slimNav}
        queriesBadge={nav.queriesBadge}
        cancellationsBadge={nav.cancellationsBadge}
        dashboardLabel={nav.dashboardLabel}
        identity={adminIdentityLabel(admin)}
      >
        <div className="mx-auto w-full max-w-[1100px] p-6">
          <Intro />
          <div className="mb-4"><Summary rows={rows} selected={selectedStatus} statusHref={statusHref} /></div>
          <div className="mb-3 flex items-center justify-end"><DownloadLink href={exportHref} /></div>
          <RemindersTable rows={filteredRows} backHref={statusHref(selectedStatus ?? undefined)} emptyMessage={selectedStatus ? NO_MATCH_MESSAGE : NOTHING_DUE_MESSAGE} />
        </div>
      </AppShell>
    );
  }

  const branchCodes = await listBranchCodes();
  const { dealer } = await searchParams;
  const selectedDealer = dealer && branchCodes.includes(dealer) ? dealer : null;
  const rows = selectedDealer ? (await loadAmcDealerReminders(selectedDealer, today)).rows : [];
  const filteredRows = selectedStatus ? rows.filter((row) => amcUrgencyBucket(row) === selectedStatus) : rows;
  const statusHref = (next?: AmcUrgencyBucket) => {
    const params = new URLSearchParams();
    if (selectedDealer) params.set("dealer", selectedDealer);
    if (next) params.set("status", next);
    return `/amc-reminders${params.size ? `?${params}` : ""}`;
  };
  const exportHref = selectedDealer ? `/api/amc-reminders/export?dealer=${selectedDealer}${selectedStatus ? `&status=${selectedStatus}` : ""}` : "";

  return (
    <AppShell
      current="amc-reminders"
      showDashboardLink={admin.canViewDashboard}
      isHq={true}
      companyTabs={nav.companyTabs}
      canUpload={nav.canUpload}
      slimNav={nav.slimNav}
      queriesBadge={nav.queriesBadge}
      cancellationsBadge={nav.cancellationsBadge}
      dashboardLabel={nav.dashboardLabel}
      identity={adminIdentityLabel(admin)}
    >
      <div className="mx-auto w-full max-w-[1100px] p-6">
        <Intro />
        <div className="mb-4 flex flex-wrap gap-1.5">
          {branchCodes.map((code) => (
            <Link
              key={code}
              href={`/amc-reminders?dealer=${code}${selectedStatus ? `&status=${selectedStatus}` : ""}`}
              aria-current={selectedDealer === code ? "page" : undefined}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${selectedDealer === code ? "border-accent bg-accent-soft text-accent-text" : "border-border-strong text-fg-muted hover:bg-surface-2"}`}
            >
              {code}
            </Link>
          ))}
        </div>
        {selectedDealer ? (
          <>
            <div className="mb-4"><Summary rows={rows} selected={selectedStatus} statusHref={statusHref} /></div>
            <div className="mb-3 flex items-center justify-end"><DownloadLink href={exportHref} /></div>
            <RemindersTable rows={filteredRows} backHref={statusHref(selectedStatus ?? undefined)} emptyMessage={selectedStatus ? NO_MATCH_MESSAGE : NOTHING_DUE_MESSAGE} />
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center text-sm text-fg-subtle">Pick a dealer above to see its AMC reminders.</div>
        )}
      </div>
    </AppShell>
  );
}
