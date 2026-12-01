import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { adminIdentityLabel, listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { REGIONS } from "@/lib/regions";
import {
  currentMonthKey,
  ensureAssignedBranches,
  loadAllReferrals,
  loadBranchRollup,
  loadPayoutHistory,
  loadPayoutLedger,
  loadQueueForBranch,
  loadRegionRollup,
  monthToRange,
} from "@/lib/inactive-referrals/store";
import { ReferralsQueueClient } from "./referrals-queue-client";
import { ReferralsHqDashboard } from "./referrals-hq-dashboard";

export default async function ReferralsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role !== "branch" && admin.role !== "hq" && admin.role !== "regional") redirect("/dashboard");

  await ensureAssignedBranches();

  // Which month the HQ/regional dashboard below is scoped to — mirrors
  // bp-referrals/page.tsx's own ?month= handling exactly. "all" keeps the
  // old all-time behaviour; anything else defaults to the current month.
  // Needs-attention (no-show/not-verified/unassigned) and the Payout
  // ledger/history stay unscoped regardless (see ReferralsHqDashboard's own
  // doc comments).
  const { month: monthParam } = await searchParams;
  const month = monthParam === "all" || /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam ?? "") ? monthParam! : currentMonthKey();
  const range = month === "all" ? undefined : monthToRange(month);

  if (admin.role === "hq") {
    const [referrals, liveReferrals, payoutLedger, payoutHistory, branchRollup, branchCodes, nav] = await Promise.all([
      loadAllReferrals(range),
      loadAllReferrals(),
      loadPayoutLedger(),
      loadPayoutHistory(),
      loadBranchRollup(undefined, range),
      listBranchCodes(),
      loadNavState(admin),
    ]);
    return (
      <AppShell
        current="referrals"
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
        <ReferralsHqDashboard
          referrals={referrals}
          liveReferrals={liveReferrals}
          payoutLedger={payoutLedger}
          payoutHistory={payoutHistory}
          branchRollup={branchRollup}
          branchCodes={branchCodes}
          month={month}
        />
      </AppShell>
    );
  }

  // A regional manager's own scoped, read-only view (2026-12-01, phase 3 of
  // the BP-parity work, at the user's explicit request) — same dashboard
  // component as HQ, filtered to the viewer's own region's branches, minus
  // the company-wide admin actions (canAdmin gates Re-check/Mark paid/
  // Payment history — see ReferralsHqDashboard's own doc comment).
  if (admin.role === "regional") {
    const branches = [...REGIONS[admin.region]];
    const [referrals, liveReferrals, payoutLedger, branchRollup, nav] = await Promise.all([
      loadRegionRollup(admin.region, range),
      loadRegionRollup(admin.region),
      loadPayoutLedger(branches),
      loadBranchRollup(branches, range),
      loadNavState(admin),
    ]);
    return (
      <AppShell
        current="referrals"
        showDashboardLink={admin.canViewDashboard}
        isRegional={true}
        centralNav={admin.region === "Central"}
        regionalRmNav={admin.region !== "Central"}
        companyTabs={nav.companyTabs}
        canUpload={nav.canUpload}
        slimNav={nav.slimNav}
        queriesBadge={nav.queriesBadge}
        cancellationsBadge={nav.cancellationsBadge}
        dashboardLabel={nav.dashboardLabel}
        identity={adminIdentityLabel(admin)}
      >
        <ReferralsHqDashboard
          referrals={referrals}
          liveReferrals={liveReferrals}
          payoutLedger={payoutLedger}
          branchRollup={branchRollup}
          branchCodes={branches}
          canAdmin={false}
          month={month}
        />
      </AppShell>
    );
  }

  const [nav, queue, branchCodes] = await Promise.all([loadNavState(admin), loadQueueForBranch(admin.branch), listBranchCodes()]);

  return (
    <AppShell
      current="referrals"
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
        <ReferralsQueueClient queue={queue} ownBranch={admin.branch} branchCodes={branchCodes} />
      </div>
    </AppShell>
  );
}
