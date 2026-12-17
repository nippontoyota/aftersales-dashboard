import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import "./load-env.mjs";
import { parseAmcWorkbook } from "../src/lib/amc/parse.ts";
import { RECONCILE_AMC_MILESTONES_FAST_SQL, RECONCILE_AMC_MILESTONES_FROM_VISIT_LOG_SQL, RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL } from "../src/lib/amc/reconcile.ts";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const positional = args.filter((arg) => arg !== "--apply");
if (positional.length !== 1 || args.some((arg) => arg.startsWith("--") && arg !== "--apply")) {
  throw new Error("Usage: node scripts/import-amc.mjs <workbook.xlsx> [--apply]");
}

const sourcePath = path.resolve(positional[0]);
const buffer = readFileSync(sourcePath);
const sha256 = createHash("sha256").update(buffer).digest("hex");
const parsed = parseAmcWorkbook(buffer);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${expected}, got ${actual}.`);
}

try {
  await client.query("begin");
  // Serializes concurrent AMC imports the same way import-ce-dms.mjs does
  // for its own table — a distinct advisory-lock key, same convention.
  await client.query("select pg_advisory_xact_lock(20261205)");

  const prior = await client.query("select id, row_count, uploaded_at from amc_imports where file_sha256 = $1", [sha256]);
  if (prior.rowCount) {
    await client.query("rollback");
    console.log(`AMC import: no-op (this exact file is already recorded as import ${prior.rows[0].id}, uploaded ${prior.rows[0].uploaded_at}).`);
    process.exitCode = 0;
  } else {
    const audit = await client.query(
      `insert into amc_imports (source_file_name, file_sha256, uploaded_by, row_count) values ($1, $2, $3, $4) returning id`,
      [path.basename(sourcePath), sha256, "admin", parsed.rows.length],
    );
    const importId = audit.rows[0].id;

    // Upsert by amc_sale_id — NOT a truncate+reload. amc_contracts.id is
    // referenced by amc_lead_workflow/amc_lead_activity (CE call history);
    // a truncate would hand every contract a new surrogate id on each
    // re-import and silently orphan that history. amc_sale_id is the one
    // durable real-world key (confirmed stable even across the two
    // snapshot-duplicate rows parse.ts dedupes), so a contract already on
    // file keeps its id and its workflow row forever; only genuinely new
    // contracts get inserted. Milestones are replaced per-contract (the
    // completed/pending split can change every export) but only for
    // contracts touched by this import.
    const before = await client.query("select count(*)::int contracts from amc_contracts");

    const chunkSize = 2_000;
    const newContractIds = [];
    for (let start = 0; start < parsed.rows.length; start += chunkSize) {
      const chunk = parsed.rows.slice(start, start + chunkSize);
      const contractRows = chunk.map((row) => ({
        amc_sale_id: row.amcSaleId,
        vin: row.vin,
        group_code: row.groupCode,
        dealer_code: row.dealerCode,
        dealer_name: row.dealerName,
        zone: row.zone,
        customer_code: row.customerCode,
        customer_name: row.customerName,
        model: row.model,
        purchase_date: row.purchaseDate,
        expiry_date: row.expiryDate,
        start_km: row.startKm,
        end_km: row.endKm,
        amount_paid: row.amountPaid,
        amount_utilized: row.amountUtilized,
      }));
      const upserted = await client.query(
        `insert into amc_contracts (
           amc_sale_id, vin, group_code, dealer_code, dealer_name, zone, customer_code, customer_name,
           model, purchase_date, expiry_date, start_km, end_km, amount_paid, amount_utilized, source_import_id
         )
         select r.*, $2
         from jsonb_to_recordset($1::jsonb) as r(
           amc_sale_id text, vin text, group_code text, dealer_code text, dealer_name text, zone text,
           customer_code text, customer_name text, model text, purchase_date date, expiry_date date,
           start_km numeric, end_km numeric, amount_paid numeric, amount_utilized numeric
         )
         on conflict (amc_sale_id) do update set
           vin = excluded.vin, group_code = excluded.group_code, dealer_code = excluded.dealer_code,
           dealer_name = excluded.dealer_name, zone = excluded.zone, customer_code = excluded.customer_code,
           customer_name = excluded.customer_name, model = excluded.model, purchase_date = excluded.purchase_date,
           expiry_date = excluded.expiry_date, start_km = excluded.start_km, end_km = excluded.end_km,
           amount_paid = excluded.amount_paid, amount_utilized = excluded.amount_utilized,
           source_import_id = excluded.source_import_id
         returning id, amc_sale_id, (xmax = 0) as inserted`,
        [JSON.stringify(contractRows), importId],
      );
      const idBySaleId = new Map(upserted.rows.map((r) => [r.amc_sale_id, r.id]));
      newContractIds.push(...upserted.rows.filter((r) => r.inserted).map((r) => r.id));

      const touchedIds = upserted.rows.map((r) => r.id);
      await client.query(`delete from amc_pm_milestones where amc_contract_id = any($1::bigint[])`, [touchedIds]);

      const milestoneRows = [];
      for (const row of chunk) {
        const contractId = idBySaleId.get(row.amcSaleId);
        for (const milestone of row.milestones) {
          milestoneRows.push({ amc_contract_id: contractId, milestone_km: milestone.km, status: milestone.status });
        }
      }
      if (milestoneRows.length) {
        await client.query(
          `insert into amc_pm_milestones (amc_contract_id, milestone_km, status)
           select * from jsonb_to_recordset($1::jsonb) as r(amc_contract_id bigint, milestone_km numeric, status text)`,
          [JSON.stringify(milestoneRows)],
        );
      }
    }

    if (newContractIds.length) {
      await client.query(`insert into amc_lead_workflow (amc_contract_id) select unnest($1::bigint[]) on conflict do nothing`, [newContractIds]);
    }

    // Re-run on every import (not just for this import's touched contracts)
    // — Service Info history keeps growing independently of the AMC file,
    // so a contract untouched by this import can still have new visits on
    // file since the last reconciliation. Fast pass first (near-free,
    // catches ~98% of it), then the full-history scan (~30s, catches the
    // long tail) — see src/lib/amc/reconcile.ts.
    const reconciledFast = await client.query(RECONCILE_AMC_MILESTONES_FAST_SQL);
    const reconciledFullHistory = await client.query(RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL);
    const reconciledFromVisitLog = await client.query(RECONCILE_AMC_MILESTONES_FROM_VISIT_LOG_SQL);

    const after = await client.query(`
      select
        count(*)::int contracts,
        count(*) filter (where expiry_date >= current_date)::int active_contracts,
        (select count(*)::int from amc_pm_milestones) milestones,
        (select count(*)::int from amc_pm_milestones where status = 'pending') pending_milestones
      from amc_contracts
    `);
    const result = after.rows[0];
    assertEqual(result.contracts, parsed.rows.length, "Contract row count");

    if (apply) await client.query("commit");
    else await client.query("rollback");
    console.log(`AMC import: ${apply ? "applied" : "dry run"}`);
    console.log({
      sourceRows: parsed.sourceRowCount,
      parsedRows: parsed.rows.length,
      skippedRows: parsed.skipped.length,
      skippedSample: parsed.skipped.slice(0, 10),
      contractsBefore: before.rows[0].contracts,
      contractsAfter: result.contracts,
      activeContracts: result.active_contracts,
      milestones: result.milestones,
      pendingMilestones: result.pending_milestones,
      reconciledViaLatestMileage: reconciledFast.rowCount,
      reconciledViaFullHistory: reconciledFullHistory.rowCount,
      reconciledViaVisitLog: reconciledFromVisitLog.rowCount,
    });
    if (!apply) console.log("No changes committed. Re-run with --apply after reviewing these numbers.");
  }
} catch (error) {
  await client.query("rollback").catch(() => {});
  throw error;
} finally {
  await client.end();
}
