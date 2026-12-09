import { Suspense } from "react";
import { DashboardPageSkeleton } from "@/components/dashboard-page-skeleton";
import { adminIdentityLabel } from "@/lib/admin-store";
import { loadVpData } from "@/lib/vp-data";
import { loadVpLabourItems } from "@/lib/vp-service-items";
import { countAwaitingVp, listVpQueryThreadsForVp } from "@/lib/vp-flags/store";
import { FlagComposer } from "../flag-composer";
import { VpCompareProvider } from "../vp-compare";
import { buildCompareData } from "../vp-compare-data";
import { VpTkmMonthlyTable } from "../vp-tkm-monthly-table";
import { requireVpAccess } from "../vp-guard";
import { VpHeader } from "../vp-header";
import { VpQueriesPopup } from "../vp-queries-popup";
import { VpShell } from "../vp-shell";
import { DraftWarning } from "@/components/draft-warning";

export default async function VpTkmTargetsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; flag?: string; fmetric?: string; fvalue?: string }>;
}) {
  const admin = await requireVpAccess();

  return (
    <VpShell identity={adminIdentityLabel(admin)} current="tkm-targets">
      <Suspense fallback={<DashboardPageSkeleton heroCards={0} />}>
        <TkmTargetsPage searchParams={searchParams} vpUsername={admin.username} />
      </Suspense>
    </VpShell>
  );
}

async function TkmTargetsPage({
  searchParams,
  vpUsername,
}: {
  searchParams: Promise<{ date?: string; flag?: string; fmetric?: string; fvalue?: string }>;
  vpUsername: string;
}) {
  const params = await searchParams;
  const [data, queryThreads, unreadCount] = await Promise.all([
    loadVpData(params.date),
    listVpQueryThreadsForVp(vpUsername),
    countAwaitingVp(vpUsername),
  ]);

  const basePath = "/vp/tkm-targets";

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        <VpHeader eyebrow="Nippon Group · Service" title="TKM Targets — This month" flagHref={`${basePath}?flag=1`} />
        <div className="mt-6 rounded-xl border border-dashed border-border-strong bg-surface p-8 text-sm text-fg-subtle">
          No BA Tool reports have been uploaded yet.
        </div>
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    );
  }
  if (!data.report || !data.group) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        <VpHeader eyebrow="Nippon Group · Service" title="TKM Targets — This month" dates={data.dates} date={data.date} basePath={basePath} flagHref={`${basePath}?date=${data.date}&flag=1`} />
        <div className="mt-6 rounded-xl border border-dashed border-border-strong bg-surface p-8 text-sm text-fg-subtle">
          No BA Tool report on file for {data.date}.
        </div>
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    );
  }

  const flagBase = `${basePath}?date=${data.date}`;
  const labourItems = await loadVpLabourItems(data.date);
  const compareData = buildCompareData(data.report.branches, data.incentiveSlabTargetsByBranch, labourItems);

  return (
    <VpCompareProvider data={compareData}>
      <div className="mx-auto max-w-[1440px] px-6 py-8">
        {!data.isPublished && (
          <DraftWarning uploadedBranches={data.uploadedBranchCount} totalBranches={data.totalBranchCount} missingBranches={data.missingBranches} holiday={data.holiday} />
        )}
        <VpHeader
          eyebrow="Nippon Group · Service"
          title="TKM Targets — This month"
          subtitle="Achieved / target and % for the month so far, per branch."
          dates={data.dates}
          date={data.date}
          basePath={basePath}
          flagHref={`${flagBase}&flag=1`}
          showPrint
        />

        <div className="mt-5">
          <VpTkmMonthlyTable branches={data.report.branches} defaultOpen />
        </div>

        <FlagComposer page="overview" date={data.date} />
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    </VpCompareProvider>
  );
}
