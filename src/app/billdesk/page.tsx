import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { adminIdentityLabel } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { loadBillDeskBills, loadBillDeskBranches } from "@/lib/billdesk/store";
import { REGIONS } from "@/lib/regions";
import { BillDeskBillsClient } from "./billdesk-bills-client";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** BillDesk Bills — read-only view of bill-level data synced in from
 * BillDesk (a separate app; see scripts/sync-billdesk-bills.mjs), for
 * same-day bill detail ahead of the CTDMS/BA Tool pipeline, which lags a day
 * or more (2026-12-15, at the user's request). Access mirrors /bills exactly:
 * branch admins see only their own branch, regional managers their region,
 * HQ/HQ viewer everything; VP, CEO, Accounts, and KL Cluster are sent to
 * their own existing views, same as /bills does. Roles with no stake in
 * BillDesk data (bp_ho, ce_head, ce_agent, automation) are denied rather
 * than guessed into a scope. */
export default async function BillDeskPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; from?: string; to?: string }>;
}) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role === "vp_service") redirect("/vp");
  if (admin.role === "ceo") redirect("/ceo");
  if (admin.role === "accounts") redirect("/accounts");
  if (admin.role === "kl_cluster") redirect("/kl-branches");
  if (admin.role === "bp_ho" || admin.role === "ce_head" || admin.role === "ce_agent" || admin.role === "automation") {
    redirect("/dashboard");
  }

  const nav = await loadNavState(admin);
  const identity = adminIdentityLabel(admin);

  // Branches the viewer is allowed to see/filter down to — their own branch
  // (no filter needed, scope is already singular), their own region, or
  // every branch BillDesk currently has data for (HQ / HQ viewer).
  const allBranches = await loadBillDeskBranches();
  const scopeBranches: readonly string[] | undefined =
    admin.role === "branch" || admin.role === "bp_manager" ? [admin.branch] : admin.role === "regional" ? REGIONS[admin.region] : undefined;
  const branchOptions: string[] =
    admin.role === "branch" || admin.role === "bp_manager" ? [] : scopeBranches ? allBranches.filter((b) => scopeBranches.includes(b)) : allBranches;

  const params = await searchParams;
  const branchFilter = admin.role !== "branch" && admin.role !== "bp_manager" && params.branch && branchOptions.includes(params.branch) ? params.branch : undefined;
  const fromDate = params.from && DATE_RE.test(params.from) ? params.from : undefined;
  const toDate = params.to && DATE_RE.test(params.to) ? params.to : undefined;

  const effectiveBranches: readonly string[] | undefined = branchFilter ? [branchFilter] : scopeBranches;

  const bills = await loadBillDeskBills({ branches: effectiveBranches, fromDate, toDate });

  const scopeLabel =
    admin.role === "branch" || admin.role === "bp_manager" ? admin.branch : admin.role === "regional" ? `the ${admin.region} region` : null;

  return (
    <AppShell
      current="billdesk"
      showDashboardLink={admin.canViewDashboard}
      isHq={admin.role === "hq"}
      isBpHo={false}
      companyTabs={nav.companyTabs}
      canUpload={nav.canUpload}
      slimNav={nav.slimNav}
      isRegional={admin.role === "regional"}
      isBranch={admin.role === "branch" || admin.role === "bp_manager"}
      isBpManager={admin.role === "bp_manager"}
      centralNav={admin.role === "regional" && admin.region === "Central"}
      regionalRmNav={admin.role === "regional" && admin.region !== "Central"}
      queriesBadge={nav.queriesBadge}
      cancellationsBadge={nav.cancellationsBadge}
      dashboardLabel={nav.dashboardLabel}
      identity={identity}
    >
      <div className="mx-auto w-full max-w-[1300px] p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-fg">BillDesk Bills</h1>
            <p className="mt-1 text-[13px] text-fg-subtle">
              {branchFilter
                ? `Bills synced from BillDesk for ${branchFilter}.`
                : scopeLabel
                  ? `Bills synced from BillDesk for ${scopeLabel}.`
                  : "Bills synced from BillDesk across all branches with data so far."}{" "}
              Same-day bill detail, ahead of the CTDMS/BA Tool pipeline.
            </p>
          </div>
        </div>

        {bills.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-border-strong bg-surface p-6 text-sm text-fg-subtle">
            {branchFilter || fromDate || toDate ? "No BillDesk bills match this filter." : "No BillDesk bills have been synced yet."}
          </div>
        ) : (
          <BillDeskBillsClient
            bills={bills}
            showBranchColumn={admin.role !== "branch" && admin.role !== "bp_manager" && !branchFilter}
            branchOptions={branchOptions}
            selectedBranch={branchFilter}
            fromDate={fromDate}
            toDate={toDate}
          />
        )}
      </div>
    </AppShell>
  );
}
