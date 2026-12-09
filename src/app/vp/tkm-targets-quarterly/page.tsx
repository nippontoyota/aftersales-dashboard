import { Suspense } from "react";
import { DashboardPageSkeleton } from "@/components/dashboard-page-skeleton";
import { adminIdentityLabel } from "@/lib/admin-store";
import { loadVpData } from "@/lib/vp-data";
import { countAwaitingVp, listVpQueryThreadsForVp } from "@/lib/vp-flags/store";
import { FlagComposer } from "../flag-composer";
import { loadVpTkmQuarterly, quarterMonthsFor } from "../vp-tkm-quarterly";
import { VpTkmQuarterlyTable } from "../vp-tkm-quarterly-table";
import { requireVpAccess } from "../vp-guard";
import { VpHeader } from "../vp-header";
import { VpQueriesPopup } from "../vp-queries-popup";
import { VpShell } from "../vp-shell";
import { DraftWarning } from "@/components/draft-warning";

export default async function VpTkmTargetsQuarterlyPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; flag?: string; fmetric?: string; fvalue?: string }>;
}) {
  const admin = await requireVpAccess();

  return (
    <VpShell identity={adminIdentityLabel(admin)} current="tkm-targets-quarterly">
      <Suspense fallback={<DashboardPageSkeleton heroCards={0} />}>
        <TkmTargetsQuarterlyPage searchParams={searchParams} vpUsername={admin.username} />
      </Suspense>
    </VpShell>
  );
}

async function TkmTargetsQuarterlyPage({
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

  const basePath = "/vp/tkm-targets-quarterly";

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        <VpHeader eyebrow="Nippon Group · Service" title="TKM Targets — Quarterly" flagHref={`${basePath}?flag=1`} />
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
        <VpHeader eyebrow="Nippon Group · Service" title="TKM Targets — Quarterly" dates={data.dates} date={data.date} basePath={basePath} flagHref={`${basePath}?date=${data.date}&flag=1`} />
        <div className="mt-6 rounded-xl border border-dashed border-border-strong bg-surface p-8 text-sm text-fg-subtle">
          No BA Tool report on file for {data.date}.
        </div>
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    );
  }

  const flagBase = `${basePath}?date=${data.date}`;
  const tkmQuarterMonths = quarterMonthsFor(data.date);
  const tkmQuarterlyScopes = await loadVpTkmQuarterly(data.date, data.report);

  return (
    <div className="mx-auto max-w-[1440px] px-6 py-8">
      {!data.isPublished && (
        <DraftWarning uploadedBranches={data.uploadedBranchCount} totalBranches={data.totalBranchCount} missingBranches={data.missingBranches} holiday={data.holiday} />
      )}
      <VpHeader
        eyebrow="Nippon Group · Service"
        title="TKM Targets — Quarterly"
        subtitle="BPU, Offtake, Parts Retail, PM+OC — Group and every region, this quarter."
        dates={data.dates}
        date={data.date}
        basePath={basePath}
        flagHref={`${flagBase}&flag=1`}
        showPrint
      />

      <div className="mt-5">
        <VpTkmQuarterlyTable scopes={tkmQuarterlyScopes} months={tkmQuarterMonths} />
      </div>

      <FlagComposer page="overview" date={data.date} />
      <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
    </div>
  );
}
