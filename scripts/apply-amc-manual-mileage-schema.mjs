import pg from "pg";
import "./load-env.mjs";

// Manual "serviced elsewhere" mileage correction (2026-12-10, at the
// user's request) — a single overwritable latest-value override on
// amc_lead_workflow, not a history log (confirmed with the user). Lets CE
// or a branch record a vehicle's actual last-serviced km/date when that
// service happened at another dealer and so never reached ce_leads, which
// otherwise drives the whole PM due-date projection off stale data. See
// src/lib/amc/store.ts's mergeAmcMileage.
const ddl = `
alter table amc_lead_workflow add column if not exists manual_mileage numeric;
alter table amc_lead_workflow add column if not exists manual_mileage_date date;
alter table amc_lead_workflow add column if not exists manual_mileage_note text;
alter table amc_lead_workflow add column if not exists manual_mileage_recorded_by text references admins(username);
alter table amc_lead_workflow add column if not exists manual_mileage_recorded_at timestamptz;
`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(ddl);
  console.log("amc_lead_workflow manual-mileage columns applied.");
} finally {
  await client.end();
}
