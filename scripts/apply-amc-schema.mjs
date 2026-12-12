import pg from "pg";
import "./load-env.mjs";

const ddl = `
create table if not exists amc_imports (
  id bigint generated always as identity primary key,
  source_file_name text not null,
  file_sha256 text not null unique,
  uploaded_by text,
  row_count int not null,
  uploaded_at timestamptz not null default now()
);

create table if not exists amc_contracts (
  id bigint generated always as identity primary key,
  amc_sale_id text not null unique,
  vin text not null,
  group_code text,
  dealer_code text not null,
  dealer_name text,
  zone text,
  customer_code text,
  customer_name text,
  model text,
  purchase_date date not null,
  expiry_date date not null,
  start_km numeric not null,
  end_km numeric not null,
  amount_paid numeric,
  amount_utilized numeric,
  source_import_id bigint not null references amc_imports(id),
  imported_at timestamptz not null default now()
);
create index if not exists amc_contracts_vin_idx on amc_contracts (vin);
create index if not exists amc_contracts_dealer_idx on amc_contracts (dealer_code);
create index if not exists amc_contracts_expiry_idx on amc_contracts (expiry_date);

create table if not exists amc_pm_milestones (
  id bigint generated always as identity primary key,
  amc_contract_id bigint not null references amc_contracts(id) on delete cascade,
  milestone_km numeric not null,
  status text not null check (status in ('pending', 'completed')),
  unique (amc_contract_id, milestone_km)
);
create index if not exists amc_pm_milestones_pending_idx on amc_pm_milestones (amc_contract_id) where status = 'pending';
alter table amc_pm_milestones add column if not exists reconciled_at timestamptz;

create table if not exists amc_lead_workflow (
  amc_contract_id bigint primary key references amc_contracts(id),
  status text not null default 'New',
  next_follow_up_date date,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  latest_call_status text check (latest_call_status in ('connected', 'not_connected')),
  latest_outcome text,
  assigned_to text references admins(username),
  last_editor text references admins(username),
  updated_at timestamptz not null default now(),
  constraint amc_lead_workflow_status_check check (status in ('New', 'Attempted', 'Connected', 'Follow-up', 'Appointment booked', 'Converted', 'Vehicle sold', 'Serviced elsewhere', 'Not interested', 'Unreachable'))
);
create index if not exists amc_lead_workflow_followup_idx on amc_lead_workflow (next_follow_up_date) where next_follow_up_date is not null;
create index if not exists amc_lead_workflow_assigned_idx on amc_lead_workflow (assigned_to);

create table if not exists amc_lead_activity (
  id bigint generated always as identity primary key,
  amc_contract_id bigint not null references amc_contracts(id),
  previous_status text not null,
  status text not null,
  next_follow_up_date date,
  note text not null,
  attempt_number smallint check (attempt_number between 1 and 5),
  call_status text check (call_status in ('connected', 'not_connected')),
  outcome text,
  author text not null references admins(username),
  created_at timestamptz not null default now()
);
create index if not exists amc_lead_activity_contract_idx on amc_lead_activity (amc_contract_id, created_at desc, id desc);
`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(ddl);
  console.log("AMC schema applied (amc_imports, amc_contracts, amc_pm_milestones).");
} finally {
  await client.end();
}
