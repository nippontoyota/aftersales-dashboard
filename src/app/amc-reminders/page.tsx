import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { adminIdentityLabel, listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { formatCeDate, indiaDate } from "@/lib/ce/rules";
import { loadAmcDealerReminders, type AmcDealerReminderRow } from "@/lib/amc/store";

function UrgencyBadge({ overdueCount, pastExpiryCount, upcomingCount }: { overdueCount: number; pastExpiryCount: number; upcomingCount: number }) {
  if (pastExpiryCount > 0) return <span className="rounded-full bg-bad-soft px-2 py-1 text-[10px] font-semibold text-bad">At risk of lapsing</span>;
  if (overdueCount > 0) return <span className="rounded-full bg-warn-soft px-2 py-1 text-[10px] font-semibold text-warn">Overdue ×{overdueCount}</span>;
  return <span className="rounded-full bg-info-soft px-2 py-1 text-[10px] font-semibold text-info">Upcoming ×{upcomingCount}</span>;
}

function RemindersTable({ rows, backHref }: { rows: AmcDealerReminderRow[]; backHref: string }) {
  if (rows.length === 0) {
    return <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center text-sm text-fg-subtle">No customers currently have a prepaid service due. Nothing to remind right now.</div>;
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

function Summary({ rows }: { rows: AmcDealerReminderRow[] }) {
  const atRisk = rows.filter((r) => r.pastExpiryCount > 0).length;
  const overdue = rows.filter((r) => r.pastExpiryCount === 0 && r.overdueCount > 0).length;
  const upcoming = rows.length - atRisk - overdue;
  return (
    <div className="grid grid-cols-3 gap-3">
      <div className="rounded-lg border border-bad-soft bg-bad-soft p-4"><p className="text-[10px] font-semibold uppercase tracking-wide text-bad">At risk of lapsing</p><p className="mt-1 text-2xl font-semibold text-bad">{atRisk}</p></div>
      <div className="rounded-lg border border-warn-soft bg-warn-soft p-4"><p className="text-[10px] font-semibold uppercase tracking-wide text-warn">Overdue</p><p className="mt-1 text-2xl font-semibold text-warn">{overdue}</p></div>
      <div className="rounded-lg border border-info-soft bg-info-soft p-4"><p className="text-[10px] font-semibold uppercase tracking-wide text-info">Upcoming</p><p className="mt-1 text-2xl font-semibold text-info">{upcoming}</p></div>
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

export default async function AmcRemindersPage({ searchParams }: { searchParams: Promise<{ dealer?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role !== "branch" && admin.role !== "hq") redirect("/dashboard");

  const today = indiaDate();
  const nav = await loadNavState(admin);

  if (admin.role === "branch") {
    const { rows } = await loadAmcDealerReminders(admin.branch, today);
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
          <div className="mb-4"><Summary rows={rows} /></div>
          <RemindersTable rows={rows} backHref="/amc-reminders" />
        </div>
      </AppShell>
    );
  }

  const branchCodes = await listBranchCodes();
  const { dealer } = await searchParams;
  const selected = dealer && branchCodes.includes(dealer) ? dealer : null;
  const rows = selected ? (await loadAmcDealerReminders(selected, today)).rows : [];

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
              href={`/amc-reminders?dealer=${code}`}
              aria-current={selected === code ? "page" : undefined}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${selected === code ? "border-accent bg-accent-soft text-accent-text" : "border-border-strong text-fg-muted hover:bg-surface-2"}`}
            >
              {code}
            </Link>
          ))}
        </div>
        {selected ? (
          <>
            <div className="mb-4"><Summary rows={rows} /></div>
            <RemindersTable rows={rows} backHref={`/amc-reminders?dealer=${selected}`} />
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center text-sm text-fg-subtle">Pick a dealer above to see its AMC reminders.</div>
        )}
      </div>
    </AppShell>
  );
}
