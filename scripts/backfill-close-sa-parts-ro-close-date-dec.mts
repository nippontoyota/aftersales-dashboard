// One-off backfill (2026-12-11, at the user's request): re-recomputes
// close_sa_analytics_daily for every branch/date with a December 2026
// Service Info (GS or BP) upload, under the newly-extended RO-close-date
// scope for Engine Flush/Injector Cleaner/Synthetic Oil/Brake Cleaning/DIY/
// External Sales — previously scoped to the day the part was billed, now
// scoped to the day the RO closed, same as tyre/battery/Parts ₹ already
// were (see close-sa-analytics/compute.ts's partSaleRowsForClosedRos doc
// comment). Every other metric is recomputed identically either way, so
// this is a safe full re-run of December, not a selective patch — mirrors
// scripts/backfill-close-sa-tyre-battery-ro-close-date.mts.
//
// Usage: npx tsx scripts/backfill-close-sa-parts-ro-close-date-dec.mts [fromDate]
// fromDate defaults to 2026-12-01.
import "./load-env.mjs";
import { recomputeCloseSaAnalyticsForDates } from "../src/lib/close-sa-analytics/recompute";
import { pool } from "../src/lib/db";

const FROM_DATE = process.argv[2] ?? "2026-12-01";

process.on("uncaughtException", (err) => {
  console.error("Uncaught exception (continuing):", err);
});
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection (continuing):", err);
});

async function main() {
  console.log(`Backfilling Close SA Analytics (RO-close-date parts) for Service Info dates >= ${FROM_DATE}...`);

  const { rows } = await pool.query<{ branch: string; date: string }>(
    `select branch, date::text as date from (
       select distinct branch, date from raw_upload_rows
       where report_type in ('service_info', 'service_info_bp') and date >= $1
     ) x order by branch, date`,
    [FROM_DATE]
  );

  const byBranch = new Map<string, string[]>();
  for (const r of rows) {
    if (!byBranch.has(r.branch)) byBranch.set(r.branch, []);
    byBranch.get(r.branch)!.push(r.date);
  }
  console.log(`${byBranch.size} branches, ${rows.length} branch/date combos total.`);

  for (const [branch, dates] of byBranch) {
    const t0 = Date.now();
    await recomputeCloseSaAnalyticsForDates(branch, dates);
    console.log(`${branch}: recomputed ${dates.length} dates in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }

  console.log("Done.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
