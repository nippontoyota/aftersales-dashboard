import { Suspense } from "react";
import { DashboardPageSkeleton } from "@/components/dashboard-page-skeleton";
import { adminIdentityLabel } from "@/lib/admin-store";
import { loadVpData } from "@/lib/vp-data";
import { loadVpLabourItems } from "@/lib/vp-service-items";
import { countAwaitingVp, listVpQueryThreadsForVp } from "@/lib/vp-flags/store";
import { FlagComposer } from "./flag-composer";
import { VpCompareProvider } from "./vp-compare";
import { buildCompareData } from "./vp-compare-data";
import { requireVpAccess } from "./vp-guard";
import { RevenueStreamGrid } from "./revenue-stream-grid";
import { VpCollapsibleSection } from "./vp-collapsible-section";
import { VpExceptionsBanner } from "./vp-exceptions-banner";
import { VpHeader } from "./vp-header";
import { VpKpiCards } from "./vp-kpi-cards";
import { VpQueriesPopup } from "./vp-queries-popup";
import { VpShell } from "./vp-shell";
import { DraftWarning } from "@/components/draft-warning";

export default async function VpOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; region?: string; flag?: string; fmetric?: string; fvalue?: string }>;
}) {
  const admin = await requireVpAccess();

  return (
    <VpShell identity={adminIdentityLabel(admin)} current="overview">
      <Suspense fallback={<DashboardPageSkeleton heroCards={5} />}>
        <Overview searchParams={searchParams} vpUsername={admin.username} />
      </Suspense>
    </VpShell>
  );
}

async function Overview({
  searchParams,
  vpUsername,
}: {
  searchParams: Promise<{ date?: string; region?: string; flag?: string; fmetric?: string; fvalue?: string }>;
  vpUsername: string;
}) {
  const params = await searchParams;
  const [data, queryThreads, unreadCount] = await Promise.all([
    loadVpData(params.date),
    listVpQueryThreadsForVp(vpUsername),
    countAwaitingVp(vpUsername),
  ]);

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        <VpHeader eyebrow="Nippon Group · Service" title="Executive Overview" flagHref="/vp?flag=1" />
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
        <VpHeader eyebrow="Nippon Group · Service" title="Executive Overview" dates={data.dates} date={data.date} basePath="/vp" flagHref={`/vp?date=${data.date}&flag=1`} />
        <div className="mt-6 rounded-xl border border-dashed border-border-strong bg-surface p-8 text-sm text-fg-subtle">
          No BA Tool report on file for {data.date}.
        </div>
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    );
  }

  const flagBase = `/vp?date=${data.date}`;
  const uploadedAtLabel = new Date(data.report.uploadedAt).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

  const labourItems = await loadVpLabourItems(data.date);
  const compareData = buildCompareData(data.report.branches, data.incentiveSlabTargetsByBranch, labourItems);

  return (
    <VpCompareProvider data={compareData}>
    <div className="mx-auto max-w-[1440px] px-6 py-8">
      {!data.isPublished && (
        <DraftWarning uploadedBranches={data.uploadedBranchCount} totalBranches={data.totalBranchCount} missingBranches={data.missingBranches} holiday={data.holiday} />
      )}
      <div>
        <VpHeader
          eyebrow="Nippon Group · Service"
          title="Executive Overview"
          subtitle="Company-wide Service daily report, month-to-date."
          dates={data.dates}
          date={data.date}
          basePath="/vp"
          flagHref={`${flagBase}&flag=1`}
          showPrint
          downloadHref={`/api/hq/revenue-stream-export?date=${data.date}`}
          asOfLabel={uploadedAtLabel}
        >
          <a
            href={`/model-wise?date=${data.date}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-surface-2 print:hidden"
          >
            Model-wise
          </a>
        </VpHeader>
      </div>

      <div className="mt-5">
        <VpKpiCards group={data.scopes[0]} date={data.date} previous={data.previousScope} previousDate={data.report.previousDate} holidays={data.holidays} />
      </div>

      <VpExceptionsBanner exceptions={data.tglossExceptions} />

      <div className="mt-5">
        <VpCollapsibleSection title="Full Revenue Stream Grid" subtitle="Group, Central, South, North — every metric" defaultOpen>
          <RevenueStreamGrid scopes={data.scopes} branches={data.report.branches} date={data.date} holidays={data.holidays} />
        </VpCollapsibleSection>
      </div>

      <FlagComposer page="overview" date={data.date} />
      <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
    </div>
    </VpCompareProvider>
  );
}
