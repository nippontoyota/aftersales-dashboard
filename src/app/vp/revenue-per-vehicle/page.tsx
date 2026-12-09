import { Suspense } from "react";
import { DashboardPageSkeleton } from "@/components/dashboard-page-skeleton";
import { adminIdentityLabel } from "@/lib/admin-store";
import { achievementRatio } from "@/lib/aggregate";
import { computePace } from "@/lib/pace";
import { isBodyPaintOnly, type BranchReport } from "@/lib/report";
import { loadVpData } from "@/lib/vp-data";
import { loadVpLabourItems } from "@/lib/vp-service-items";
import { rankValues } from "@/lib/gus-per-car-trend";
import { countAwaitingVp, listVpQueryThreadsForVp } from "@/lib/vp-flags/store";
import { LABOUR_PER_RO_BANDS, PARTS_PER_RO_BANDS, TGLOSS_PER_RO_BANDS, RevenuePerVehicleTable } from "../../dashboard/revenue-per-vehicle-table";
import { FlagComposer } from "../flag-composer";
import { GusPerCarCell } from "../gus-per-car-cell";
import { softBandClassName } from "../vp-band-colors";
import { VpBranchLabel, VpCompareProvider } from "../vp-compare";
import { buildCompareData } from "../vp-compare-data";
import { requireVpAccess } from "../vp-guard";
import { VpHeader } from "../vp-header";
import { VpQueriesPopup } from "../vp-queries-popup";
import { VpShell } from "../vp-shell";
import { DraftWarning } from "@/components/draft-warning";

/** Ranks every branch with a real GUS Parts/Car or Labour/Car figure this
 * month, for the click-to-detail modal (gus-per-car-cell.tsx). Body &
 * Paint-only branches never have a GUS figure at all, so they're excluded
 * from the pool the same way they're excluded from this table's rows. */
function rankGusPerCar(branches: BranchReport[], value: (b: BranchReport) => number | null) {
  const rows = branches
    .map((b) => ({ branch: b.branch, value: value(b) }))
    .filter((r): r is { branch: string; value: number } => r.value !== null);
  return rankValues(rows);
}

export default async function VpRevenuePerVehiclePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; flag?: string; fmetric?: string; fvalue?: string }>;
}) {
  const admin = await requireVpAccess();

  return (
    <VpShell identity={adminIdentityLabel(admin)} current="revenue-per-vehicle">
      <Suspense fallback={<DashboardPageSkeleton heroCards={0} />}>
        <RevenuePerVehiclePage searchParams={searchParams} vpUsername={admin.username} />
      </Suspense>
    </VpShell>
  );
}

async function RevenuePerVehiclePage({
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

  const basePath = "/vp/revenue-per-vehicle";

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        <VpHeader eyebrow="Nippon Group · Service" title="Revenue Per Vehicle" flagHref={`${basePath}?flag=1`} />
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
        <VpHeader eyebrow="Nippon Group · Service" title="Revenue Per Vehicle" dates={data.dates} date={data.date} basePath={basePath} flagHref={`${basePath}?date=${data.date}&flag=1`} />
        <div className="mt-6 rounded-xl border border-dashed border-border-strong bg-surface p-8 text-sm text-fg-subtle">
          No BA Tool report on file for {data.date}.
        </div>
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    );
  }

  const flagBase = `${basePath}?date=${data.date}`;

  const generalBranches = data.report.branches.filter((b) => !isBodyPaintOnly(b.branch));
  const partsRank = rankGusPerCar(generalBranches, (b) => (b.gusRoMtd === null || b.gusRoMtd === 0 ? null : achievementRatio(b.gusPartsMtd, b.gusRoMtd)));
  const labourRank = rankGusPerCar(generalBranches, (b) => (b.gusRoMtd === null || b.gusRoMtd === 0 ? null : achievementRatio(b.gusLabourMtd, b.gusRoMtd)));
  const bpuPartsRank = rankGusPerCar(generalBranches, (b) => (b.bpuRoMtd === null || b.bpuRoMtd === 0 ? null : achievementRatio(b.bpuPartsMtd, b.bpuRoMtd)));
  const bpuLabourRank = rankGusPerCar(generalBranches, (b) => (b.bpuRoMtd === null || b.bpuRoMtd === 0 ? null : achievementRatio(b.bpuLabourMtd, b.bpuRoMtd)));
  const tglossRank = rankGusPerCar(generalBranches, (b) => (b.gusRoMtd === null || b.gusRoMtd === 0 ? null : achievementRatio(b.vasAchievementForTheMonth, b.gusRoMtd)));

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
          title="Revenue Per Vehicle"
          subtitle="Every branch's revenue per vehicle — Central, South and North, month-to-date."
          dates={data.dates}
          date={data.date}
          basePath={basePath}
          flagHref={`${flagBase}&flag=1`}
          showPrint
        />

        <div className="mt-5">
          <RevenuePerVehicleTable
            branches={data.report.branches}
            variant="compact"
            defaultOpen
            bpOnlyRevenueTotals
            renderBranchCell={(row) => <VpBranchLabel label={row.branch} />}
            renderGusCell={(row, metric, value, plain) => {
              if (row.branch === "All branches" || value === null) return plain();
              const rankPool =
                metric === "parts"
                  ? partsRank
                  : metric === "labour"
                    ? labourRank
                    : metric === "bpuParts"
                      ? bpuPartsRank
                      : metric === "bpuLabour"
                        ? bpuLabourRank
                        : tglossRank;
              const rank = rankPool.get(row.branch) ?? null;
              const className =
                metric === "parts"
                  ? softBandClassName(value, PARTS_PER_RO_BANDS)
                  : metric === "labour"
                    ? softBandClassName(value, LABOUR_PER_RO_BANDS)
                    : metric === "tgloss"
                      ? softBandClassName(value, TGLOSS_PER_RO_BANDS)
                      : "bg-surface-2 text-fg"; // BPU has no fixed per-RO target yet
              const tglossPace =
                metric === "tgloss"
                  ? (() => {
                      const pace = computePace(data.date, row.vasAchievementForTheMonth, row.vasBillTarget, new Set(data.holidays));
                      return { target: row.vasBillTarget, gap: pace.gap, requiredRatePerDay: pace.requiredRatePerDay };
                    })()
                  : undefined;
              return (
                <GusPerCarCell
                  branch={row.branch}
                  metric={metric}
                  value={value}
                  className={className}
                  rank={rank}
                  tglossPace={tglossPace}
                />
              );
            }}
          />
        </div>

        <FlagComposer page="overview" date={data.date} />
        <VpQueriesPopup threads={queryThreads} unreadCount={unreadCount} />
      </div>
    </VpCompareProvider>
  );
}
