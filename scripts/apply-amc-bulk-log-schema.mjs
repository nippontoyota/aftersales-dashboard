import pg from "pg";
import "./load-env.mjs";

// ce_amc_bulk_apply_log: mirrors ce_conquest_bulk_apply_log, amc_sale_id in
// place of lead_id/vin — the AMC "download, call offline, reupload" bulk
// upload's own per-row apply log (2026-12-10, at the user's request).
const ddl = `
create table if not exists ce_amc_bulk_apply_log (
  id          bigserial    primary key,
  uploaded_by text         not null references admins(username),
  file_name   text,
  row_number  integer      not null,
  amc_sale_id text         not null,
  success     boolean      not null,
  message     text         not null,
  created_at  timestamptz  not null default now()
);
create index if not exists ce_amc_bulk_apply_log_run_idx on ce_amc_bulk_apply_log (uploaded_by, created_at desc);
`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(ddl);
  console.log("ce_amc_bulk_apply_log applied.");
} finally {
  await client.end();
}
