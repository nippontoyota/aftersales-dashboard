import pg from "pg";
import "./load-env.mjs";

// Per-visit Service Info log (2026-12-17, at the user's request) — see
// db/schema.sql's amc_service_visits comment and src/lib/amc/store.ts.
const ddl = `
create table if not exists amc_service_visits (
  id bigint generated always as identity primary key,
  amc_contract_id bigint not null references amc_contracts(id) on delete cascade,
  service_date date not null,
  mileage_km numeric check (mileage_km >= 0),
  visited text not null check (visited in ('came_in', 'went_elsewhere', 'skipped')),
  dealer_name text,
  milestone_km numeric,
  note text,
  source text not null check (source in ('branch', 'ce')),
  recorded_by text not null references admins(username),
  recorded_at timestamptz not null default now()
);
create index if not exists amc_service_visits_contract_idx on amc_service_visits (amc_contract_id, service_date desc, id desc);
`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(ddl);
  console.log("amc_service_visits table applied.");
} finally {
  await client.end();
}
