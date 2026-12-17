import pg from "pg";
import "./load-env.mjs";
import { RECONCILE_AMC_MILESTONES_FAST_SQL, RECONCILE_AMC_MILESTONES_FROM_VISIT_LOG_SQL, RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL } from "../src/lib/amc/reconcile.ts";

const apply = process.argv.includes("--apply");
const fastOnly = process.argv.includes("--fast-only");

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query("begin");
  const fast = await client.query(RECONCILE_AMC_MILESTONES_FAST_SQL);
  const fullHistory = fastOnly ? { rowCount: null } : await client.query(RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL);
  const visitLog = await client.query(RECONCILE_AMC_MILESTONES_FROM_VISIT_LOG_SQL);
  if (apply) await client.query("commit");
  else await client.query("rollback");
  console.log(`Reconciliation: ${apply ? "applied" : "dry run"}`);
  console.log({ reconciledViaLatestMileage: fast.rowCount, reconciledViaFullHistory: fullHistory.rowCount, reconciledViaVisitLog: visitLog.rowCount });
  if (!apply) console.log("Re-run with --apply to commit. Pass --fast-only to skip the ~30s full-history scan.");
} catch (error) {
  await client.query("rollback").catch(() => {});
  throw error;
} finally {
  await client.end();
}
