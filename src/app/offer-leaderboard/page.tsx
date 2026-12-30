import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { DashboardPageSkeleton } from "@/components/dashboard-page-skeleton";
import { OfferLeaderboardTable } from "@/components/offer-leaderboard-table";
import { adminIdentityLabel, listBranchCodes } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { getOfferDataThrough, getOfferLeaderboard } from "@/lib/vas-offer-leaderboard/compute";
import { LiveRefresh } from "./live-refresh";

/** Santa's Jackpot leaderboard as a page of its own (2026-12-28) — branches
 * land on their own branch and can switch to any other; HQ-side accounts
 * and regional managers land on all branches. */
export default async function OfferLeaderboardPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const isBranch = admin.role === "branch" || admin.role === "bp_manager";
  if (!isBranch && admin.role !== "regional" && admin.role !== "hq" && admin.role !== "hq_viewer" && admin.role !== "bp_ho") redirect("/");

  const nav = await loadNavState(admin);
  return (
    <AppShell
      current="offer-leaderboard"
      showDashboardLink={admin.canViewDashboard}
      isHq={admin.role === "hq"}
      isBpHo={admin.role === "bp_ho"}
      isBranch={isBranch}
      isBpManager={admin.role === "bp_manager"}
      isRegional={admin.role === "regional"}
      centralNav={admin.role === "regional" && admin.region === "Central"}
      regionalRmNav={admin.role === "regional" && admin.region !== "Central"}
      identity={adminIdentityLabel(admin)}
      {...nav}
    >
      <Suspense fallback={<DashboardPageSkeleton />}>
        <Leaderboard viewerBranch={isBranch ? admin.branch : null} />
      </Suspense>
    </AppShell>
  );
}

async function Leaderboard({ viewerBranch }: { viewerBranch: string | null }) {
  const [rows, branches, dataThrough] = await Promise.all([getOfferLeaderboard(), listBranchCodes(), getOfferDataThrough()]);
  const checkedAt = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <header className="mb-5 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-fg">Santa&apos;s Jackpot leaderboard</h1>
          <p className="mt-1 text-[13px] text-fg-subtle">Ceramic Coating + Gloss Body Coating, ₹500 per treatment, 5–31 Dec 2026.</p>
        </div>
        <LiveRefresh checkedAt={checkedAt} />
      </header>
      <OfferLeaderboardTable rows={rows} branches={branches} viewerBranch={viewerBranch} dataThrough={dataThrough} showDownload />
    </div>
  );
}
