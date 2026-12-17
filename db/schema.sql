-- Aftersales Intelligence Dashboard — schema for the Supabase Postgres
-- database. Mirrors the four JSON shapes the app used under data/ 1:1 —
-- no customer/vehicle/identity-resolution tables. This app only ever
-- aggregates branch-level daily/MTD numbers, never per-customer data.
--
-- Run once against a fresh database: node db/migrate.mjs

create table if not exists admins (
  username text primary key,
  password_hash text not null,
  salt text not null,
  -- 'hq' uploads + publishes; 'branch' uploads its own reports; 'regional'
  -- is read-only, scoped to one region (see `region` below).
  role text not null,
  branch text,
  -- Set only for role='regional' — the region (North/Central/South) whose
  -- branches this account can see before HQ publishes. See dashboard-data.ts.
  region text,
  -- Dashboard visibility, independent of role: hq always has it (see
  -- getCurrentAdmin() usage in dashboard/page.tsx — computed as
  -- role='hq' OR dashboard_access), branch admins default to false and can
  -- be individually granted access via scripts/set-dashboard-access.mjs.
  -- Every branch admin can still upload regardless of this flag — it only
  -- gates the dashboard page.
  dashboard_access boolean not null default false,
  -- 'vp_service' is read-only and company-wide (no branch/region/publish
  -- gate) — the VP Service executive view at /vp. See src/app/vp/*.
  -- 'ceo' is read-only and company-wide, same shape as vp_service — its own
  -- executive view at /ceo. See src/app/ceo/*.
  -- 'accounts' is read-only and company-wide, same shape again — the
  -- finance-only executive view at /accounts. See src/app/accounts/*.
  -- 'hq_viewer' is read-only HQ — sees Dashboard, TKM Targets, Queries,
  -- Branch Performance, Reports, Cancellations; no upload/publish/write actions.
  constraint admins_role_check check (role in ('hq', 'branch', 'regional', 'vp_service', 'ceo', 'accounts', 'hq_viewer', 'bp_manager', 'bp_ho', 'ce')),
  constraint admins_role_scope_consistency check (
    (role = 'branch'     and branch is not null and region is null) or
    (role = 'hq'         and branch is null     and region is null) or
    (role = 'regional'   and branch is null     and region in ('North', 'Central', 'South')) or
    (role = 'vp_service' and branch is null     and region is null) or
    (role = 'ceo'        and branch is null     and region is null) or
    (role = 'accounts'   and branch is null     and region is null) or
    (role = 'hq_viewer'  and branch is null     and region is null) or
    (role = 'bp_manager' and branch is not null and region is null) or
    (role = 'bp_ho'      and branch is null     and region is null) or
    (role = 'ce'         and branch is null     and region is null)
  )
);
-- Upgrade an existing database:
alter table admins add column if not exists region text;
alter table admins drop constraint if exists branch_role_consistency;
-- admins_role_check/admins_role_scope_consistency used to be re-applied here
-- too (narrower than the final version further down in this file) — removed
-- 2026-10-27 since re-applying a now-superseded, narrower role list mid-
-- script breaks a full schema.sql replay once any admin has a role (e.g.
-- 'kl_cluster') the later rows don't yet know about. See the final
-- admins_role_check/admins_role_scope_consistency block for the current one.

-- VP Service → HQ query/flag threads. The VP pins a flag to whatever they
-- were looking at (page + date + optional region/branch/metric/value); HQ
-- replies in-app; the relevant regional manager sees flags touching their
-- branches. See src/lib/vp-flags/store.ts.
create table if not exists vp_flags (
  id bigint generated always as identity primary key,
  created_by text not null references admins(username),
  created_at timestamptz not null default now(),
  context_page text not null,
  context_date date,
  context_region text,
  context_branch text,
  context_metric text,
  context_value text,
  note text not null,
  status text not null default 'open',
  hq_reply text,
  replied_by text references admins(username),
  replied_at timestamptz,
  constraint vp_flags_status_check check (status in ('open', 'answered', 'closed')),
  constraint vp_flags_page_check check (context_page in ('overview', 'region', 'branch'))
);
create index if not exists vp_flags_status_idx on vp_flags (status, created_at desc);
create index if not exists vp_flags_branch_idx on vp_flags (context_branch) where context_branch is not null;

-- HQ ↔ Regional Manager (↔ Branch, since 2026-09-26) query threads —
-- bidirectional, unlike vp_flags (VP → HQ only). `direction` says who
-- asked/who it's addressed to: 'to_hq' means the regional manager for
-- `region` raised it (mirrors vp_flags' shape); 'to_region' means HQ raised
-- it, addressed to that region's manager; 'to_branch' means HQ or that
-- region's manager raised it addressed to one specific branch admin
-- (`context_branch`, required for this direction) — private to that
-- branch, never shown in the region's own list/badge (see
-- listRegionQueriesForRegion/countActionableForRegion in
-- region-queries/store.ts, which explicitly exclude it). One question +
-- one reply per thread, same open/answered/closed lifecycle as vp_flags.
-- See src/lib/region-queries/store.ts.
create table if not exists region_queries (
  id bigint generated always as identity primary key,
  created_by text not null references admins(username),
  created_at timestamptz not null default now(),
  direction text not null,
  region text not null,
  context_date date,
  context_branch text,
  note text not null,
  status text not null default 'open',
  reply text,
  replied_by text references admins(username),
  replied_at timestamptz,
  constraint region_queries_direction_check check (direction in ('to_hq', 'to_region', 'to_branch')),
  constraint region_queries_region_check check (region in ('North', 'Central', 'South')),
  constraint region_queries_status_check check (status in ('open', 'answered', 'closed')),
  constraint region_queries_to_branch_requires_branch check (direction <> 'to_branch' or context_branch is not null)
);
create index if not exists region_queries_region_idx on region_queries (region, status, created_at desc);
create index if not exists region_queries_status_idx on region_queries (status, created_at desc);

-- VP query threads (2026-09-26) — replaces vp_flags' single "always → HQ"
-- recipient with true multi-recipient: the VP picks any combination of HQ,
-- one or more regional managers, and/or one or more branch admins on one
-- question, and each recipient replies independently (their own reply lives
-- on their own row in vp_query_recipients, never shared with anyone else
-- addressed on the same thread). vp_flags is left in place rather than
-- dropped — a read-only historical record, nothing new writes to it. See
-- src/lib/vp-flags/store.ts.
create table if not exists vp_query_threads (
  id bigint generated always as identity primary key,
  created_by text not null references admins(username),
  created_at timestamptz not null default now(),
  context_page text not null,
  context_date date,
  context_region text,
  context_branch text,
  context_metric text,
  context_value text,
  note text not null,
  -- The VP's own "done with this" flag — independent of whether every
  -- recipient has replied; the VP can archive a thread the moment they have
  -- enough of an answer, same as vp_flags' old "closed" status.
  archived boolean not null default false,
  constraint vp_query_threads_page_check check (context_page in ('overview', 'region', 'branch'))
);
create index if not exists vp_query_threads_archived_idx on vp_query_threads (archived, created_at desc);

create table if not exists vp_query_recipients (
  id bigint generated always as identity primary key,
  thread_id bigint not null references vp_query_threads(id) on delete cascade,
  recipient_type text not null,
  -- Set only for recipient_type='regional'.
  recipient_region text,
  -- Set only for recipient_type='branch'.
  recipient_branch text,
  status text not null default 'open',
  reply text,
  replied_by text references admins(username),
  replied_at timestamptz,
  constraint vp_query_recipients_type_check check (recipient_type in ('hq', 'regional', 'branch')),
  constraint vp_query_recipients_region_check check (recipient_type <> 'regional' or recipient_region in ('North', 'Central', 'South')),
  constraint vp_query_recipients_branch_check check (recipient_type <> 'branch' or recipient_branch is not null),
  constraint vp_query_recipients_status_check check (status in ('open', 'answered'))
);
create index if not exists vp_query_recipients_thread_idx on vp_query_recipients (thread_id);
create index if not exists vp_query_recipients_hq_idx on vp_query_recipients (recipient_type, status) where recipient_type = 'hq';
create index if not exists vp_query_recipients_region_idx on vp_query_recipients (recipient_region, status) where recipient_type = 'regional';
create index if not exists vp_query_recipients_branch_idx on vp_query_recipients (recipient_branch, status) where recipient_type = 'branch';

-- One-time backfill from vp_flags, guarded so re-running db/migrate.mjs
-- never duplicates it: every existing vp_flags row becomes one thread with
-- a single 'hq' recipient (the only recipient the old model ever had),
-- carrying over its reply/status/closed state exactly.
insert into vp_query_threads (id, created_by, created_at, context_page, context_date, context_region, context_branch, context_metric, context_value, note, archived)
overriding system value
select id, created_by, created_at, context_page, context_date, context_region, context_branch, context_metric, context_value, note, (status = 'closed')
from vp_flags
where not exists (select 1 from vp_query_threads)
  and exists (select 1 from vp_flags);

select setval(pg_get_serial_sequence('vp_query_threads', 'id'), coalesce((select max(id) from vp_query_threads), 1))
where exists (select 1 from vp_query_threads);

insert into vp_query_recipients (thread_id, recipient_type, status, reply, replied_by, replied_at)
select id, 'hq', case when status = 'open' then 'open' else 'answered' end, hq_reply, replied_by, replied_at
from vp_flags
where not exists (select 1 from vp_query_recipients)
  and exists (select 1 from vp_flags);

-- One row per branch per date — mirrors data/uploads/{date}.json's `branches` array.
create table if not exists ba_tool_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  pm numeric,
  pm_target numeric,
  bpus numeric,
  bpus_target numeric,
  spr_internal numeric,
  spr_internal_target numeric,
  spo_dealer numeric,
  spo_dealer_target numeric,
  spo_tgloss numeric,
  spo_tgloss_target numeric,
  cpus numeric,
  gus numeric,
  tyre_actual numeric,
  tyre_target numeric,
  battery_actuals numeric,
  battery_target numeric,
  service_penetration numeric,
  primary key (date, branch)
);

-- SPR External (External Sales, see report.ts) was added after this table
-- already existed in production — plain `create table if not exists` above
-- won't retrofit a new column onto it, hence the explicit alter.
alter table ba_tool_snapshots add column if not exists spr_external numeric;

-- Service Gentan I — a BA Tool column that went unmapped (and so silently
-- dropped from every upload, though the raw file itself was archived in
-- raw_upload_rows) until 2026-09-19, when it was added to the TKM Targets
-- hero card. Backfilled for already-uploaded dates from that raw archive —
-- see db/backfill-service-gentan-i.mjs.
alter table ba_tool_snapshots add column if not exists service_gentan_i numeric;

-- Service Revenue / Service Units — also raw BA Tool columns, added
-- 2026-09-19 right after service_gentan_i above, once it turned out the
-- company/region-level Service Gentan I hero figure needs to be Service
-- Revenue ÷ Service Units computed from these two sums, not an average of
-- each branch's own already-divided Service Gentan I (that average weights
-- every branch equally regardless of volume, which is wrong). Backfilled
-- from the raw archive — see db/backfill-service-revenue-units.mjs.
alter table ba_tool_snapshots add column if not exists service_revenue numeric;
alter table ba_tool_snapshots add column if not exists service_units numeric;

-- Mirrors data/service-info/{date}/{branch}.json.
create table if not exists service_info_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  wheel_balancing integer not null,
  wheel_alignment integer not null,
  -- Distinct repair orders with a brake-skimming line that day (per-RO, not
  -- per-line — see service-info/parse.ts; changed from per-line 2026-09-07).
  brake_skimming integer not null,
  -- Front-evaporator T-Gloss treatment rows only (rear + "Front and Rear"
  -- excluded 2026-09-07 — see service-info/parse.ts).
  evaporator_cleaning integer not null,
  primary key (date, branch)
);

-- Mirrors data/part-sale/{date}/{branch}.json.
create table if not exists part_sale_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  engine_flush numeric not null,
  injector_cleaner numeric not null,
  -- Litres: sum of the oil SKUs' Sale Qty ÷ 10 (the DMS records these in
  -- tenths of a litre — confirmed with the user 2026-09-04; parse.ts used
  -- ÷100 until then, and every pre-existing row was corrected in place with
  -- `synthetic_oil_ltrs = synthetic_oil_ltrs * 10`).
  synthetic_oil_ltrs numeric not null,
  brake_cleaning_spray numeric not null,
  primary key (date, branch)
);

-- External Sales (AA-bill/PartNo-prefix filter, see part-sale/parse.ts) was
-- added after this table already existed in production — plain `create
-- table if not exists` above won't retrofit a new column onto it, hence the
-- explicit alter. Safe to re-run.
alter table part_sale_snapshots add column if not exists external_sales numeric not null default 0;

-- SSRV089 Cost & Sales Report comes as two distinct exports per branch per
-- day (General Service jobs vs Body & Paint jobs) — confirmed with the user
-- to be stored as separate rows, not merged. Only the 'general' variant
-- feeds GUS Parts/Labour MTD (see report.ts); 'body_paint' is stored for
-- completeness but unused by that formula today.
create table if not exists ssrv089_snapshots (
  date date not null,
  branch text not null,
  variant text not null check (variant in ('general', 'body_paint')),
  uploaded_at timestamptz not null,
  source_file_name text not null,
  accessories_part_sale numeric not null,
  accessories_labour_sale numeric not null,
  primary key (date, branch, variant)
);

-- Grey-brand (non-Toyota) Part/Labour Sale from SSRV089 GS exports, summed
-- across every row regardless of Close SA Name (unlike the Accessories
-- columns above). Added after ssrv089_snapshots already existed in
-- production, hence the explicit alter. scom205's GUS Sp/Lab Rev MTD
-- excludes Grey-brand transactions entirely (confirmed 2026-10-01 against a
-- real TI01A file — see ssrv089/parse.ts and ssrv089-bp/parse.ts), so this
-- is added into GUS Parts/Labour MTD in report.ts, currently gated to
-- GREY_REVENUE_BRANCHES (TI01A only for now).
alter table ssrv089_snapshots add column if not exists grey_part_sale numeric not null default 0;
alter table ssrv089_snapshots add column if not exists grey_labour_sale numeric not null default 0;

-- Cost and Sales Report - BP is otherwise never parsed (see
-- raw_report_uploads below), but Grey-brand revenue needs capturing
-- somewhere — scom205's BPU Sp/Lab Rev MTD excludes it entirely, same as
-- the GS case above (confirmed 2026-10-01, see ssrv089-bp/parse.ts). Pnt Mat
-- Sale (paint material) counts toward "Parts" here alongside the literal
-- Part Sale column, per the user's explicit call: a Grey BP job's money
-- sits almost entirely in Pnt Mat Sale, not Part Sale. Added into BPU
-- Parts/Labour MTD in report.ts, gated to GREY_REVENUE_BRANCHES (TI01A only
-- for now).
create table if not exists ssrv089_bp_grey_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  grey_parts_sale numeric not null default 0,
  grey_labour_sale numeric not null default 0,
  primary key (date, branch)
);

-- scom205 Monthly KPI Report — values are already MTD-cumulative in the
-- source file, so unlike every other snapshot table this one has nothing
-- to accumulate across days; a given date's row is just that day's read.
create table if not exists scom205_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  gus_sp_rev_mtd numeric not null,
  gus_lab_rev_mtd numeric not null,
  bpu_sp_rev_mtd numeric not null,
  bpu_lab_rev_mtd numeric not null,
  primary key (date, branch)
);

-- Idempotent add-column for tables that pre-date a given field —
-- `create table if not exists` above only handles brand-new databases.
alter table admins add column if not exists dashboard_access boolean not null default false;

-- Accessories department staff, branch-wise — used to identify which
-- SSRV089 rows are Accessories sales (see ssrv089/parse.ts, matched
-- against "Close SA Name"). Originally hardcoded from "2Accessories
-- SO.xlsx" (confirmed with the user, 2026-08-27); moved here so HQ can add
-- or remove a name through the app at /data as staff turns over, without a
-- code change. `unique` lets a re-run seed insert use `on conflict do
-- nothing` safely.
create table if not exists accessories_staff (
  id serial primary key,
  branch text not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (branch, name)
);
create index if not exists accessories_staff_branch_idx on accessories_staff (branch);

-- DIY (PartNo starting "D-DIY") — an informational breakdown added after
-- part_sale_snapshots already existed in production, hence the explicit
-- alter rather than a column in the create table above. These rows also
-- legitimately count toward external_sales (confirmed with the user
-- 2026-08-31: DIY isn't carved out of that total, just shown separately
-- alongside it).
alter table part_sale_snapshots add column if not exists diy_count numeric not null default 0;
alter table part_sale_snapshots add column if not exists diy_revenue numeric not null default 0;

-- VAS revenue (T-Gloss/Lexus treatments matched against the price list in
-- src/lib/vas-price-list.ts, by Job Code + Series + branch city tier) — an
-- informational-turned-tracked figure added after service_info_snapshots
-- already existed in production, hence the explicit alter. Confirmed with
-- the user 2026-08-31.
alter table service_info_snapshots add column if not exists vas_revenue numeric not null default 0;

-- scom205 sheet 3 ("Service Parts Sales & Stock"): Stock Month row's TGP
-- (Rs.) value, and the Service Rate (S/R) table's Total row's S/R Lines (%)
-- — added after scom205_snapshots already existed in production, for the
-- Branch Performance page (see src/lib/scom205/parse.ts). Nullable: older
-- rows were saved before this sheet was parsed, and a given upload's sheet 3
-- can fail to match the expected layout.
alter table scom205_snapshots add column if not exists stock_month_tgp numeric;
alter table scom205_snapshots add column if not exists sr_lines_total_pct numeric;

-- A date is "published" once HQ has reviewed the day's compiled dashboard
-- and explicitly released it — only then can branch admins see the full
-- company-wide dashboard for that date (2026-08-31, at the user's request:
-- branch admins get the whole dashboard back, "just like HQ," but gated
-- behind this per-day HQ approval; HQ itself is never gated by this table).
-- Presence of a row = published; absence = not yet published.
create table if not exists dashboard_publish_log (
  date date primary key,
  published_at timestamptz not null,
  published_by text not null
);

-- Service Information Report - BP and Cost and Sales Report - BP
-- (2026-09-01, at the user's request): two more required daily uploads per
-- branch, alongside the four that already feed real dashboard figures.
-- The file itself is always kept here, raw, so the upload can be tracked
-- and locked exactly like the other four (see raw-report-uploads/store.ts),
-- and re-read later if a real use for the data emerges. One table covers
-- both report types (report_type distinguishes them) since they're
-- identical in every way that matters here: one file per branch per date,
-- HQ can correct via Upload Sheet like anything else.
--
-- Cost and Sales Report - BP is still never parsed (BP jobs don't carry an
-- Accessories deduction the way GS ones do). Service Info - BP *is* now
-- also parsed on top of being kept here — see service_info_bp_snapshots
-- below (2026-09-11, at the user's request).
create table if not exists raw_report_uploads (
  date date not null,
  branch text not null,
  report_type text not null check (report_type in ('service_info_bp', 'ssrv089_bp')),
  uploaded_at timestamptz not null,
  source_file_name text not null,
  file_data bytea not null,
  primary key (date, branch, report_type)
);

-- Service Info Report - BP, parsed with the exact same rules as the GS
-- table above (service-info/parse.ts) — Wheel Balancing / Wheel Alignment /
-- Brake Skimming / VAS Revenue only. Evaporator Cleaning is deliberately
-- NOT tracked here: the user asked for GS+BP on the other four, but
-- Evaporator Cleaning stays GS-only. Added onto the existing GS totals at
-- read time (see loadCombinedServiceInfoSnapshots* in service-info/store.ts)
-- rather than merged into service_info_snapshots itself, so GS-only figures
-- stay queryable and the upload-lock / pending-uploads checks (which must
-- stay GS-only) are untouched. 2026-09-11, at the user's request — rare in
-- practice (a BP job order doesn't usually carry these job codes), backfilled
-- for the rest of the month once added.
create table if not exists service_info_bp_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  wheel_balancing integer not null,
  wheel_alignment integer not null,
  brake_skimming integer not null,
  vas_revenue numeric not null,
  primary key (date, branch)
);

-- Every row of every uploaded file, verbatim (2026-09-01, at the user's
-- request: "all the fields and rows in excel need to be saved in supabase,
-- otherwise later if i need to pull something, it will be difficult") — the
-- parsed snapshot tables above only ever kept the final computed totals, so
-- a rule change (like the accessories-staff VAS exclusion added the same
-- day) can never be applied retroactively without the original file back in
-- hand. This is that missing piece: one row per source-file row, every
-- column preserved as JSON (not just the columns a parser currently reads),
-- so a later question — a new formula, a correction, an audit — can be
-- answered by querying this table instead of hunting down the original
-- file again. Covers service_info/ssrv089/part_sale/scom205 (one branch's
-- own upload) and ba_tool (one HQ upload spanning every branch — `branch`
-- comes from that row's own branch column, not the uploader).
create table if not exists raw_upload_rows (
  id bigserial primary key,
  report_type text not null check (report_type in ('service_info', 'ssrv089', 'part_sale', 'scom205', 'ba_tool')),
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  row_index integer not null,
  row_data jsonb not null
);
create index if not exists raw_upload_rows_lookup_idx on raw_upload_rows (report_type, date, branch);
create index if not exists raw_upload_rows_data_gin_idx on raw_upload_rows using gin (row_data);

-- PDF bill uploads (2026-09-02, at the user's request): any logged-in user
-- can upload a Toyota or generic PDF tax invoice; the app auto-extracts the
-- total taxable value and invoice number, stores the PDF in Supabase
-- Storage, and shows monthly aggregated totals on the dashboard. Unlike the
-- snapshot tables (one row per branch per date), each bill is its own row
-- keyed by invoice_number; duplicate detection is by that unique constraint.
create table if not exists bill_uploads (
  id              bigserial    primary key,
  invoice_number  text         not null,
  branch          text         not null,
  taxable_value   numeric      not null,
  file_data       bytea        not null,
  source_file_name text        not null,
  uploaded_at     timestamptz  not null,
  uploaded_by     text         not null,
  extraction_method text       not null check (extraction_method in ('auto', 'manual'))
);
create unique index if not exists uq_bill_uploads_branch_invoice
  on bill_uploads (branch, invoice_number);
create index if not exists idx_bill_uploads_branch_uploaded
  on bill_uploads (branch, uploaded_at);
-- Migrate from storage_path to file_data if upgrading an existing database:
alter table bill_uploads add column if not exists file_data bytea;
alter table bill_uploads drop column if exists storage_path;

-- Scrap vs used-oil revenue classification (2026-09-02, at the user's
-- request). Each bill's taxable value ("without tax") is counted as either
-- scrap revenue or used oil revenue, chosen on the upload form, and folded
-- into Total Revenue Stream MTD. Nullable: a bill with no category counts
-- toward neither line until classified.
alter table bill_uploads add column if not exists category text
  check (category in ('scrap', 'used_oil'));
create index if not exists idx_bill_uploads_category_uploaded
  on bill_uploads (category, uploaded_at);

-- Bill revenue is attributed to the invoice's own date, not the upload time
-- (2026-09-04, at the user's request) — so historical invoices backfill into
-- the right months and a bill always counts in the month it was raised.
-- Extracted from the PDF; the upload form requires a manual date when
-- extraction fails. Nullable only for rows saved before this existed —
-- queries coalesce to the upload day for those.
alter table bill_uploads add column if not exists invoice_date date;
create index if not exists idx_bill_uploads_category_invoice_date
  on bill_uploads (category, invoice_date);
create index if not exists idx_bill_uploads_branch_invoice_date
  on bill_uploads (branch, invoice_date);

-- Tax Invoice Cancellation Report (2026-09-07, at the user's request) — the
-- per-branch PDF export from the DMS listing cancelled tax invoices, with
-- the reason and the RO each belonged to. Each BRANCH uploads its own,
-- whenever a cancellation comes in — the report can be run for a single
-- day, a date range, or a whole month (HQ can also upload — the branch is
-- taken from the report header). One row per cancelled invoice, keyed by
-- its DocNo. This is a CONTROL / AUDIT feed only — it never touches any
-- revenue figure. scom205 (the Total Revenue source) already excludes
-- cancelled invoices as of its own run time (confirmed with the user), so
-- the value is (a) reconciliation — catching a cancellation that landed
-- after a closed month's last scom205 pull and is therefore still in that
-- frozen figure — and (b) a branch data-quality metric (how many invoices
-- got cancelled, why, how much). See src/lib/cancellation/.
--
-- Upload semantics: each upload UPSERTs the rows it carries, keyed by DocNo,
-- and removes nothing — a cancellation is terminal (it never un-cancels),
-- so a partial-range upload accumulates and a re-upload just refreshes.
-- `month` is each row's own cancel-date month. invoice_cancellation_files
-- keeps every uploaded PDF per (branch, month) — a branch uploading
-- incrementally through the month gets one file per round, not just the
-- latest (see the alter table below; fixed 2026-09-23 after a branch's
-- earlier upload silently vanished from the PDF link when a later,
-- smaller catch-up file overwrote it).
create table if not exists invoice_cancellations (
  doc_no          text        primary key,           -- the cancelled invoice number (TXA…/BSA…/INA…/ASA…)
  branch          text        not null,
  month           text        not null,              -- 'YYYY-MM' of cancel_date — the month this cancellation is grouped under
  cancel_date     date        not null,
  -- Full "Cancel Date/Time" from the report (IST), e.g. 2026-08-31 12:44+05:30.
  -- Used by the reconciliation check to compare against when the branch's
  -- scom205 was last pulled/uploaded. Null on rows saved before this column
  -- existed — the check falls back to cancel_date for those.
  cancel_at       timestamptz,
  cancel_reason   text        not null,              -- normalized: 'Data Entry Mistake' | 'Cancelled for Warranty' | 'Wrong Tax Calculation' | 'Others - Dealer' | 'Others - Customer' | 'Customer Mind Change' | other (verbatim)
  ref_doc_no      text,                              -- the RO / job order (GSJ…/BPE…) — the join key to SSRV089; null if the report omitted it
  reg_no          text,
  owner_code      text,
  owner_name      text,
  doc_customer    text,                              -- billed-to party (can differ from owner — e.g. an insurer)
  issue_date      date,
  before_tax      numeric     not null,
  tax             numeric     not null,
  after_tax       numeric     not null,
  cancelled_by    text,
  source_file_name text       not null,
  uploaded_at     timestamptz not null,
  uploaded_by     text        not null
);
create index if not exists idx_invoice_cancellations_branch_month
  on invoice_cancellations (branch, month);
create index if not exists idx_invoice_cancellations_ref_doc
  on invoice_cancellations (ref_doc_no);
-- Added after the table already existed in production.
alter table invoice_cancellations add column if not exists cancel_at timestamptz;

-- Retains the uploaded PDF bytes, one row PER UPLOAD (not per branch/month —
-- see the id primary key below), so the source is there to look at later —
-- same pattern as raw_report_uploads. Kept in its own table rather than a
-- bytea column on invoice_cancellations because that table has one row PER
-- cancelled invoice, not one per file.
create table if not exists invoice_cancellation_files (
  id               bigserial   primary key,
  branch           text        not null,
  month            text        not null,
  uploaded_at      timestamptz not null,
  uploaded_by      text        not null,
  source_file_name text        not null,
  file_data        bytea       not null
);
create index if not exists idx_invoice_cancellation_files_branch_month
  on invoice_cancellation_files (branch, month);
-- Migrated 2026-09-23 from one row per (branch, month) — keyed so the
-- latest upload silently overwrote every earlier one's file — to one row
-- per upload, keyed by its own id. Safe to re-run: drops+recreates the same
-- default-named pkey each time rather than erroring if already migrated.
alter table invoice_cancellation_files add column if not exists id bigserial;
alter table invoice_cancellation_files drop constraint if exists invoice_cancellation_files_pkey;
alter table invoice_cancellation_files add primary key (id);

-- Report holidays (2026-09-09, at the user's request). HQ flags a date as a
-- non-working day; the branch upload page then computes ONE report date for
-- everyone — the most recent day before today that is neither a Saturday nor
-- a holiday — so branches can't each file the same round under a different
-- date. See src/lib/reporting-date.ts. Saturdays are skipped by rule (they
-- work, but the data only reaches us Monday folded in with Sunday);
-- Sundays count as normal report dates.
create table if not exists report_holidays (
  date        date        primary key,
  note        text,
  created_by  text        not null,
  created_at  timestamptz not null default now()
);

-- Incentive slab targets, per branch per calendar month (2026-09-18, at the
-- user's request). Four ascending revenue thresholds (slab1 lowest, slab4
-- highest) a branch's Total Revenue Stream MTD is compared against for the
-- Incentive Slab Achievement rings on the Dashboard's hero card — see
-- src/lib/incentive-slabs/. HQ uploads/replaces the whole month's Excel file
-- at /data; each upload fully replaces that month's rows (same delete+insert
-- semantics as ba_tool_snapshots) so a corrected re-upload never leaves
-- stale branches behind. Month-scoped (not just "current") so a past
-- month's dashboard keeps showing what was actually targeted that month.
create table if not exists incentive_slab_targets (
  month             text        not null, -- 'YYYY-MM'
  branch            text        not null,
  slab1             numeric     not null,
  slab2             numeric     not null,
  slab3             numeric     not null,
  slab4             numeric     not null,
  uploaded_at       timestamptz not null,
  uploaded_by       text        not null,
  source_file_name  text        not null,
  primary key (month, branch)
);

-- Region revenue targets, per branch per calendar month (2026-09-24, at the
-- Central RM's request, to replace his personal Excel tracker). Unlike
-- incentive_slab_targets above (HQ-uploaded), these are set directly by a
-- regional manager for their own region's branches — GS/BP/Ext Sales are
-- HQ-communicated figures with no BA Tool/SCOM205 field of their own, so
-- there's nothing to upload from a file; a regional manager just types them
-- in for their branches. Month-scoped and full-row-replace-on-save (same
-- shape as incentive_slab_targets) so a past month's dashboard keeps
-- reflecting what was actually targeted that month.
create table if not exists region_revenue_targets (
  month       text        not null, -- 'YYYY-MM'
  branch      text        not null,
  gs_target   numeric     not null,
  bp_target   numeric     not null,
  ext_target  numeric     not null,
  set_by      text        not null,
  set_at      timestamptz not null default now(),
  primary key (month, branch)
);

-- Central region's own "TKM Targets" tracker (2026-09-26, replacing the
-- Central RM's separate BusinessTracker Excel for these 7 metrics) — a
-- second, complementary target table alongside region_revenue_targets
-- above, not a replacement: that one covers GS/BP/Ext Sales (the RM's own
-- higher-level figures); this one covers TKM's own official target
-- categories (BPU, Offtake, SPR Internal, PM+OC, Battery, Tyre — all six
-- already have their own target field in ba_tool_snapshots, sourced there
-- for closed months) plus SPR External, which has no BA Tool target field
-- at all and is always set here directly (its *achieved* figure still
-- comes live from Part Sale Report's external_sales, same as the rest of
-- the app — only the target has nowhere else to come from). Month-scoped,
-- full-row upsert per branch, same shape as region_revenue_targets.
create table if not exists central_metric_targets (
  month                 text        not null, -- 'YYYY-MM'
  branch                text        not null,
  bpu_target            numeric     not null,
  offtake_target        numeric     not null,
  spr_internal_target   numeric     not null,
  spr_external_target   numeric     not null,
  pm_oc_target          numeric     not null,
  battery_target        numeric     not null,
  tyre_target           numeric     not null,
  set_by                text        not null,
  set_at                timestamptz not null default now(),
  primary key (month, branch)
);

-- Which admin account performed each daily-report upload (2026-09-30) — added
-- after a duplicate SSRV089 upload for MV01A landed with no way to tell
-- whether it came from the branch's own upload portal or HQ's Upload Sheet
-- tool acting on the branch's behalf. Nullable: every row uploaded before
-- this column existed has no known uploader.
alter table raw_upload_rows add column if not exists uploaded_by text;
alter table raw_report_uploads add column if not exists uploaded_by text;
alter table ssrv089_snapshots add column if not exists uploaded_by text;
alter table scom205_snapshots add column if not exists uploaded_by text;
alter table service_info_snapshots add column if not exists uploaded_by text;
alter table service_info_bp_snapshots add column if not exists uploaded_by text;
alter table part_sale_snapshots add column if not exists uploaded_by text;

-- Batch-level content hashes for duplicate-upload detection (2026-09-30).
-- One row per (report_type, branch, date) — the same granularity that
-- saveRawUploadRows deletes and re-inserts atomically. The PRIMARY KEY
-- enforces the one-batch-per-date invariant at the schema level and makes
-- concurrent re-uploads safe (ON CONFLICT UPDATE). The hash index turns the
-- duplicate check from a ~6 s full-scan + JS loop into a single keyed lookup.
-- Covers service_info / ssrv089 / part_sale only — scom205 and ba_tool use
-- their own duplicate-detection paths. Backfilled from raw_upload_rows via
-- db/backfill-batch-hashes.mjs before code deployment.
create table if not exists raw_upload_batches (
  report_type  text        not null check (report_type in ('service_info', 'ssrv089', 'part_sale')),
  branch       text        not null,
  date         date        not null,
  content_hash text        not null,
  uploaded_at  timestamptz not null,
  primary key (report_type, branch, date)
);
create index if not exists raw_upload_batches_hash_idx
  on raw_upload_batches (report_type, branch, content_hash);

-- Login rate-limiting counters (2026-09-30). One row per HMAC-keyed account or
-- IP prefix. A single atomic upsert both records the attempt and resets an
-- expired window in one round-trip (see src/lib/login-rate-limit.ts). Rows are
-- left to decay naturally — a 1%-probability cleanup pass deletes rows older
-- than 24 hours on each login attempt. No FK to admins intentionally: a failed
-- login against a non-existent username still increments a counter so username
-- enumeration doesn't bypass the limit.
create table if not exists login_rate_limits (
  key          text        primary key,
  attempts     integer     not null default 1,
  window_start timestamptz not null default now()
);

-- Precomputed cancellation-revenue adjustments (2026-10-01). report.ts used
-- to run ssrv089/cancellation-adjustment.ts's and cancellation/
-- cross-month-replacement.ts's raw_upload_rows joins on every single
-- /dashboard, /ceo and /queries page load — fine when that table was ~170k
-- rows, but once it passed 3.7M rows concurrent page loads piled up on the
-- same expensive joins and started blowing Vercel's 300s function timeout
-- (63 timeouts across 8 users on 2026-09-30/10-01). These two tables hold
-- the same results computed once at upload time instead (see
-- src/lib/cancellation/adjustment-recompute.ts and its callers in the
-- SSRV089 and cancellation upload routes) — report.ts now does a flat keyed
-- lookup here, so read latency no longer depends on raw_upload_rows' size at
-- all. db/backfill-cancellation-adjustments.mjs populates both from scratch.
create table if not exists cancelled_accessories_adjustments (
  branch        text        not null,
  revenue_month text        not null, -- 'YYYY-MM' — the cancelled invoice's own revenue month, same key report.ts looks up by `date`'s month
  part_sale     numeric     not null,
  labour_sale   numeric     not null,
  computed_at   timestamptz not null default now(),
  primary key (branch, revenue_month)
);

create table if not exists cross_month_replacements (
  branch             text        not null,
  cancelled_doc_no   text        not null,
  ref_doc_no         text        not null,
  cancelled_month    text        not null,
  replacement_doc_no text        not null,
  replacement_month  text        not null,
  part_sale          numeric     not null,
  labour_sale        numeric     not null,
  computed_at        timestamptz not null default now(),
  primary key (branch, cancelled_doc_no, replacement_doc_no)
);
create index if not exists cross_month_replacements_month_idx
  on cross_month_replacements (replacement_month);

-- 2026-10-07: the VP's cross-month rule — the amount actually excluded from
-- the replacement's month is the ORIGINAL (cancelled) invoice's own
-- Part+Labour value, not the replacement's (see cross-month-replacement.ts's
-- doc comment). part_sale/labour_sale above stay as the REPLACEMENT's own
-- values (informational — shown in the UI alongside the adjustment).
-- original_part_sale/original_labour_sale are null when the cancelled
-- invoice's own row can't be found at all (falls back to the old
-- replacement-value behavior for that one row — see loadCrossMonthReplacementAdjustmentForMonth).
-- replacement_date is the replacement's actual row date (not just month),
-- used to cut over to the new rule only for replacements landing on/after
-- NEW_RULE_CUTOVER_DATE — see that constant's own comment.
alter table cross_month_replacements add column if not exists replacement_date date;
alter table cross_month_replacements add column if not exists original_part_sale numeric;
alter table cross_month_replacements add column if not exists original_labour_sale numeric;

-- 2026-10-10: a cancellation raised AND cancelled within the same month (the
-- "billed last month, cancelled last month, rebilled this month" case) only
-- still has its value frozen in that original month's Monthly KPI (scom205)
-- if the cancellation came in AFTER that month's own KPI pull. If it was
-- cancelled before the pull, scom205 already excluded it there — nothing is
-- double-counted, so no subtraction should be applied to the replacement's
-- month either (subtracting here would make the replacement's month wrong
-- instead). skip_adjustment marks that case: the row is still tracked/shown
-- as "adjusted" (no justification burden — a known, already-correct
-- outcome), but loadCrossMonthReplacementAdjustmentForMonth contributes
-- $0 for it. See cross-month-replacement.ts's doc comment.
alter table cross_month_replacements add column if not exists skip_adjustment boolean not null default false;

-- 2026-10-07: tracks which cross-month adjustment each branch/regional admin
-- has explicitly acknowledged (the "Got it" popup — see
-- adjustment-ack-popup-gate.tsx), independently per username so a branch and
-- its regional manager each get their own pop-up and their own "Got it".
-- Keyed to match cross_month_replacements' own natural key (minus username);
-- an adjustment with no row here for a given admin is still pending for them.
create table if not exists cancellation_adjustment_acks (
  branch             text        not null,
  cancelled_doc_no   text        not null,
  replacement_doc_no text        not null,
  username           text        not null references admins(username),
  acknowledged_at    timestamptz not null default now(),
  primary key (branch, cancelled_doc_no, replacement_doc_no, username)
);

-- 2026-10-07: a flagged (stale/after_kpi_cutoff) cancellation needs the
-- branch, then its regional manager, to say why it's still unresolved —
-- the user's explicit call, to discourage cancelling bills freely. Branch
-- fills in first; "resolved" only once the regional manager has separately
-- co-signed their own note on top of it (see justifications.ts). doc_no
-- alone is the key (not branch+doc_no) since it's already the primary key
-- on invoice_cancellations itself — branch is kept here too, denormalized,
-- purely so a query doesn't need the join to filter/display it.
create table if not exists cancellation_justifications (
  doc_no                text        primary key references invoice_cancellations(doc_no),
  branch                text        not null,
  branch_note           text,
  branch_submitted_by   text        references admins(username),
  branch_submitted_at   timestamptz,
  regional_note         text,
  regional_submitted_by text        references admins(username),
  regional_submitted_at timestamptz,
  created_at            timestamptz not null default now()
);
create index if not exists cancellation_justifications_branch_idx
  on cancellation_justifications (branch);

-- 2026-11-20: the branch's reason is now a required dropdown rather than
-- free text alone — 'ro_cancelled' (genuinely rebilled, under a NEW RO
-- entered in branch_new_ro — reconcile.ts/cross-month-replacement.ts treat
-- it as evidence of a fix once regional approves it, same as an
-- automatically-detected same-RO rebill) or 'still_not_closed' (no rebill
-- yet — stays "stale", branch_note explains why). branch_note is kept as a
-- free-text remark alongside the dropdown either way.
--
-- The regional step changed from an unconditional co-sign to an explicit
-- approve/reject call: regional_decision null means still pending review.
-- 'rejected' lets the branch edit and resubmit (submitBranchJustification
-- clears regional_* on every branch edit) rather than being a dead end.
-- Only 'approved' + branch_resolution = 'ro_cancelled' makes the RO link
-- take effect in reconcile.ts/cross-month-replacement.ts — kept behind
-- regional sign-off on purpose, so a branch can't unilaterally reclassify
-- its own cancellation as "replaced" by naming any RO.
alter table cancellation_justifications add column if not exists branch_resolution text
  check (branch_resolution in ('ro_cancelled','still_not_closed'));
alter table cancellation_justifications add column if not exists branch_new_ro text;
alter table cancellation_justifications add column if not exists regional_decision text
  check (regional_decision in ('approved','rejected'));

-- Backup-before-delete audit trail (2026-10-06), added after TI01B's
-- September SSRV089-GS (1-13) and Part Sale (1-14) snapshots + raw rows were
-- found deleted with no trace anywhere — no committed script did it, so it
-- was most likely a manual/ad-hoc delete, and there was nothing to query
-- afterward to confirm what was lost or when. See src/lib/audit/deleted-rows-log.ts's
-- logDeletedRows() — called immediately before any delete on the two paths
-- that can remove upload data (the live per-upload replace in
-- raw-upload-rows/store.ts, and scripts/reset-branch-uploads.mjs), always in
-- the same transaction as the delete so a rolled-back delete never leaves a
-- stray log entry behind. `source` identifies which of those two wrote the
-- entry. Not wired into every historical one-off scripts/fix-*.mjs (those
-- already ran; this covers paths that can run again).
create table if not exists deleted_rows_log (
  id         bigserial    primary key,
  table_name text         not null,
  source     text         not null,
  deleted_at timestamptz  not null default now(),
  row_data   jsonb        not null
);
create index if not exists deleted_rows_log_lookup_idx on deleted_rows_log (table_name, deleted_at);

-- Labour Sales Report (7th report type, 2026-10-06) — a repair-order-level
-- labour line export (Job No./RO, Job Code, Sub Total before and after
-- discount) used to check actual billed VAS revenue against the fixed
-- price-list estimate in vas-price-list.ts. Not wired into report.ts or any
-- dashboard figure yet — local/dev only until the user says to roll it out.
--
-- Unlike the other six, this one does NOT key dates off a picked upload
-- date: a real file can be a single day or a cumulative multi-day/month
-- dump (confirmed by the user — backfills especially), so the parser derives
-- each row's own date from its "Doc. Date" column and this table ends up
-- with one row per (branch, real calendar date) found in the file,
-- regardless of how many dates one upload touched. A re-upload overwrites
-- whichever dates it contains (on conflict do update) rather than being
-- rejected as a duplicate — the latest file wins for those days, since the
-- same cumulative export may legitimately be re-pulled during backfill.
create table if not exists labour_sales_snapshots (
  date date not null,
  branch text not null,
  uploaded_at timestamptz not null,
  source_file_name text not null,
  uploaded_by text,
  row_count integer not null,
  -- All labour lines that day, Toyota-genuine or VAS or anything else.
  total_labour_before numeric not null,
  total_labour_after numeric not null,
  -- Just the VAS/T-Gloss-coded lines (Job Code like '99TG%') — not yet
  -- excluding accessories-staff rows (that needs a join against that day's
  -- Service Info Report by Job Order No., done at read time, not stored
  -- here).
  vas_labour_before numeric not null,
  vas_labour_after numeric not null,
  -- Distinct Job No. count by prefix (GSJ = General Service, BPJ = Body &
  -- Paint) — informational; not used as a GUS/BPU substitute (confirmed
  -- against BA Tool's own GUS figure, the two don't reconcile cleanly).
  gs_ro_count integer not null,
  bp_ro_count integer not null,
  primary key (date, branch)
);

-- 2026-10-07: ssrv089_bp — Cost & Sales - BP's rows get stored the same way
-- the GS variant's already are (see ssrv089-bp/parse.ts, ssrv089-bp/route.ts)
-- so a cancelled BP invoice's original row can be looked up for
-- reconciliation/cross-month-adjustment the same way a GS one already is.
--
-- 2026-10-10: this used to be three separate drop+add pairs, one per report
-- type added over time — each one superseded by the next, so once real rows
-- existed for a type an EARLIER (narrower) pair in the sequence would fail
-- on re-run (not idempotent). Collapsed into the one final constraint below;
-- the end state is identical, just reachable on a fresh re-run too.
--
-- 2026-10-09: service_info_bp — Service Info Report - BP's individual rows
-- now also get stored (previously only its aggregate counts + the whole
-- file as raw bytes, see service-info-bp/store.ts and raw-report-uploads/
-- store.ts) — needed so BP's VAS/T-Gloss-coded rows can be joined against
-- Labour Sales Report by Job Order No. + Job Code, the same way GS's
-- already are (see vas-revenue-real/compute.ts). A separate report_type
-- from 'service_info' (not merged in) because saveRawUploadRows deletes
-- whatever it previously saved for the exact (report_type, date, branch)
-- it's given before inserting — sharing 'service_info' with the GS upload
-- for the same branch/date would wipe one variant's rows out from under the
-- other.
alter table raw_upload_rows drop constraint if exists raw_upload_rows_report_type_check;
alter table raw_upload_rows add constraint raw_upload_rows_report_type_check
  check (report_type in ('service_info', 'service_info_bp', 'ssrv089', 'ssrv089_bp', 'part_sale', 'scom205', 'ba_tool', 'labour_sales'));

-- Real VAS revenue (2026-10-09) — precomputed at upload time (Service Info
-- GS/BP or Labour Sales Report, whichever lands) so report.ts's hot read
-- path stays a flat keyed lookup, same reasoning as cancelled_accessories_
-- adjustments above: this needs a raw_upload_rows join (Service Info's
-- VAS-coded rows matched to Labour Sales Report by Job Order No. + Job
-- Code, accessories-staff rows excluded) that must never run on every
-- dashboard page load. One row per (branch, real calendar date) — MTD sums
-- every day's row in the month, same accumulation pattern as the other
-- per-day-summed reports.
--
-- Scoped to 2026-10-01 onwards only (see vas-revenue-real/compute.ts's
-- VAS_REAL_CUTOVER_DATE, at the user's explicit request) — report.ts falls
-- back to the old price-list-only calculation for any earlier month, and
-- this table is never populated for a date before the cutover at all.
--
-- A VAS-coded Service Info row with no matching Labour Sales Report row yet
-- (that day's Labour Sales Report hasn't been uploaded, or never will be)
-- falls back to the price-list estimate for just that one row (at the
-- user's explicit request) rather than either being dropped (which would
-- understate revenue) or holding the whole branch back on the old method
-- for the month (which would discard real data already matched on other
-- days) — fallback_rows counts how many of a day's rows took that path.
create table if not exists vas_revenue_real (
  date date not null,
  branch text not null,
  vas_revenue numeric not null,
  matched_rows integer not null,
  fallback_rows integer not null,
  excluded_rows integer not null,
  computed_at timestamptz not null default now(),
  primary key (date, branch)
);

-- 2026-10-10: found against KL01B's real data (manual VAS report comparison
-- turned up a ₹0 where their Service Info - BP snapshots had real nonzero
-- vas_revenue — their BP uploads for 4/8 Oct landed before service-info-bp/
-- route.ts started saving individual rows, so vas_revenue_real had nothing
-- to compute from and silently zeroed those days out instead of falling
-- back to the known-good aggregate). True whenever any side (GS or BP) of a
-- day's figure is that side's aggregate fallback rather than a row-by-row
-- computation. Generalized same day once a manual-report comparison across
-- all branches showed every mixed GS+BP branch understating VAS by its BP
-- portion for pre-10-09 dates: the original check looked at GS+BP combined,
-- so a branch with GS rows present never tripped the fallback at all, and
-- its BP revenue (no rows to join against) was just silently dropped — see
-- vas-revenue-real/compute.ts's usedDayAggregateFallback doc comment.
alter table vas_revenue_real add column if not exists used_day_aggregate_fallback boolean not null default false;

-- 2026-10-19: found via TR01B calling in a ₹4,351 TGLOSS discrepancy (RO
-- BPJ2601342 / invoice TXE2600459) — this module matched Service Info rows
-- to real Labour Sales Report amounts but never checked invoice_cancellations,
-- so a cancelled invoice's VAS-coded lines kept counting here even though
-- GUS Parts/Labour (ssrv089/cancellation-adjustment.ts) already nets them
-- out. See compute.ts's cancelledInvoiceDocNos param.
alter table vas_revenue_real add column if not exists cancelled_rows integer not null default 0;

-- 2026-10-14: BP (Body & Paint) Referrals — leads submitted by employees via
-- WhatsApp (parsed by an external bot, not this app) for a vehicle they
-- spotted that could use BP work. This table already exists in production,
-- created out-of-band by whoever set up the WhatsApp integration; the
-- `create table if not exists` below just documents its real shape so a
-- fresh database ends up with the same table. See src/app/bp-referrals/.
create table if not exists bp_referrals (
  id                       serial       primary key,
  referring_employee_id    varchar,
  referring_employee_name  varchar,
  referring_employee_branch varchar,
  vehicle_image_url        text,
  customer_phone           varchar,
  submitted_at             timestamp,
  vehicle_reg_no           varchar,
  location                 varchar,
  description              text
);

-- BP Manager call/validation workflow (Phase 2, 2026-10-14). A BP Manager
-- (role 'bp_manager' below) works a branch's queue: call the customer, mark
-- connected/not-connected, and — once connected — record genuine/estimate/
-- interested/CP-IP together in one go (see src/app/bp-referrals/ BPM view).
--
-- assigned_branch is deliberately separate from referring_employee_branch:
-- the employee's branch never changes (it's who gets paid — see the ₹50/₹200
-- payout logic, derived from validated_at/ro_matched_at rather than stored),
-- but assigned_branch is which BPM queue currently owns the referral, and
-- can move via the transfer workflow below (e.g. a Kalamassery employee
-- refers a vehicle whose owner actually wants Kollam to do the work — the
-- referral transfers to Kollam's BPM, but the Kalamassery employee still
-- gets paid). Backfilled to referring_employee_branch for existing rows so
-- every referral always has an owning queue.
alter table bp_referrals add column if not exists assigned_branch varchar;
update bp_referrals set assigned_branch = referring_employee_branch where assigned_branch is null;

alter table bp_referrals add column if not exists call_status text not null default 'pending';
alter table bp_referrals drop constraint if exists bp_referrals_call_status_check;
alter table bp_referrals add constraint bp_referrals_call_status_check
  check (call_status in ('pending', 'not_connected', 'connected'));

-- genuine/estimate_amount/customer_interested/payment_type are filled in
-- together once the BPM has a connected call (see the "one form" decision in
-- the build plan) — all nullable until that happens. A "not genuine" or
-- "not interested" outcome closes the referral out (closed_at/closed_reason)
-- with no follow-up, no payout, no employee message.
alter table bp_referrals add column if not exists genuine boolean;
alter table bp_referrals add column if not exists estimate_amount numeric;
alter table bp_referrals add column if not exists customer_interested boolean;
alter table bp_referrals add column if not exists payment_type text;
alter table bp_referrals drop constraint if exists bp_referrals_payment_type_check;
alter table bp_referrals add constraint bp_referrals_payment_type_check
  check (payment_type is null or payment_type in ('CP', 'IP'));

alter table bp_referrals add column if not exists closed_at timestamptz;
alter table bp_referrals add column if not exists closed_reason text;
alter table bp_referrals drop constraint if exists bp_referrals_closed_reason_check;
alter table bp_referrals add constraint bp_referrals_closed_reason_check
  check (closed_reason is null or closed_reason in ('not_genuine', 'not_interested'));

-- validated_at is set the moment a BPM marks a case genuine — the ₹50 payout
-- trigger point, and the moment the referring employee becomes eligible for
-- the "you're eligible" WhatsApp message. handled_by records which BPM
-- worked the call. last_contacted_at drives the 3-day follow-up popup (next
-- due = last_contacted_at + 3 days) for genuine+interested referrals with no
-- RO match yet.
alter table bp_referrals add column if not exists validated_at timestamptz;
alter table bp_referrals add column if not exists handled_by text references admins(username);
alter table bp_referrals add column if not exists last_contacted_at timestamptz;

-- matched_ro_no/ro_matched_at are set by the RO matcher (hooked into the BP
-- Cost & Sales Report upload path) once a BPJ-prefixed RO shows up with a
-- matching vehicle_reg_no — company-wide, not scoped to assigned_branch, so
-- a transferred referral still matches correctly wherever the car actually
-- gets serviced. This is the ₹200 payout trigger point and the "referral
-- completed" employee message trigger.
--
-- eligibility_triggered_at / completion_triggered_at are deliberately bare
-- timestamps, not a messaging queue — the actual WhatsApp send (via company
-- Doubletick) is the user's own integration to build, not this app's; these
-- just mark the exact moment each trigger fired so that integration has a
-- clean, queryable hook.
alter table bp_referrals add column if not exists matched_ro_no text;
alter table bp_referrals add column if not exists ro_matched_at timestamptz;
alter table bp_referrals add column if not exists eligibility_triggered_at timestamptz;
alter table bp_referrals add column if not exists completion_triggered_at timestamptz;

create index if not exists bp_referrals_assigned_branch_idx on bp_referrals (assigned_branch);
create index if not exists bp_referrals_vehicle_reg_no_idx on bp_referrals (vehicle_reg_no);

-- Branch transfer audit trail — every hop a referral takes between branches
-- (e.g. Kalamassery → Kollam because the customer wants Kollam to do the
-- work), who did it and when. assigned_branch above always reflects the
-- latest hop; this table is the full history, visible to BP HO. No FK on
-- referral_id's target columns beyond the id itself — a referral can be
-- transferred any number of times.
create table if not exists bp_referral_transfers (
  id              bigserial    primary key,
  referral_id     integer      not null references bp_referrals(id),
  from_branch     text         not null,
  to_branch       text         not null,
  transferred_by  text         not null references admins(username),
  transferred_at  timestamptz  not null default now()
);
create index if not exists bp_referral_transfers_referral_idx on bp_referral_transfers (referral_id);

-- New admin roles for the BP Referrals workflow (2026-10-14):
-- 'bp_manager' — scoped to one branch (like 'branch'), works that branch's
-- referral queue. The three branches with no separate BP regional manager
-- (CO01A/Central, KL01B/South, TI01A/North) additionally get a read-only
-- region-wide rollup — computed in code from REGIONS (see regions.ts), not
-- stored here, so no region column needed for this role.
-- 'bp_ho' — read-only, company-wide analytical view across all branches,
-- same shape as vp_service/ceo/accounts (no branch/region/publish gate).
-- (admins_role_check/admins_role_scope_consistency for this role list were
-- re-applied here too, duplicating the identical alter block above — removed
-- 2026-10-27 since it broke a full schema.sql replay against a database that
-- already has a 'kl_cluster' admin: re-applying this narrower, now-superseded
-- constraint mid-script rejects that row before the final widened version
-- further down ever runs. See that final block for the current constraint.)

-- Customer Engagement annual UIO dataset and append-only workflow history.
create table if not exists ce_lead_imports (
  id bigint generated always as identity primary key,
  source_file_name text not null,
  import_kind text not null default 'uio' check (import_kind in ('uio', 'dms')),
  file_sha256 text,
  uploaded_by text not null references admins(username),
  uploaded_at timestamptz not null default now(),
  row_count integer not null,
  min_report_date date not null,
  max_report_date date not null
);
alter table ce_lead_imports add column if not exists import_kind text not null default 'uio';
alter table ce_lead_imports add column if not exists file_sha256 text;
alter table ce_lead_imports drop constraint if exists ce_lead_imports_import_kind_check;
alter table ce_lead_imports add constraint ce_lead_imports_import_kind_check check (import_kind in ('uio', 'dms'));
create unique index if not exists ce_lead_imports_file_sha256_idx on ce_lead_imports (file_sha256) where file_sha256 is not null;

create table if not exists ce_leads (
  vin text primary key,
  allocated_dealer text,
  dealer_zone text,
  sale_dealer_code text,
  sales_date date not null,
  uio_year integer not null,
  sale_branch_code text,
  n_dealer_code text,
  avf numeric not null,
  n_report_date date not null,
  n_mileage numeric not null,
  n1_dealer_code text,
  n1_report_date date not null,
  n1_mileage numeric not null,
  n2_dealer_code text,
  n2_mileage numeric not null,
  n2_report_date date not null,
  customer_first_name text,
  customer_family_name text,
  contact_number text,
  vehicle_model text,
  active boolean not null default true,
  source_import_id bigint not null references ce_lead_imports(id),
  dms_import_id bigint references ce_lead_imports(id),
  imported_at timestamptz not null default now()
);
alter table ce_leads add column if not exists contact_number text;
alter table ce_leads add column if not exists vehicle_model text;
alter table ce_leads add column if not exists dms_import_id bigint references ce_lead_imports(id);
alter table ce_leads alter column avf drop not null;
alter table ce_leads alter column n1_report_date drop not null;
alter table ce_leads alter column n1_mileage drop not null;
alter table ce_leads alter column n2_mileage drop not null;
alter table ce_leads alter column n2_report_date drop not null;
create index if not exists ce_leads_active_report_idx on ce_leads (active, n_report_date desc, vin);
create index if not exists ce_leads_customer_search_idx on ce_leads (lower(customer_first_name), lower(customer_family_name));

create table if not exists ce_lead_workflow (
  vin text primary key references ce_leads(vin),
  status text not null default 'New',
  next_follow_up_date date,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  latest_call_status text check (latest_call_status in ('connected', 'not_connected')),
  latest_outcome text,
  last_editor text references admins(username),
  updated_at timestamptz not null default now(),
  constraint ce_lead_workflow_status_check check (status in ('New', 'Attempted', 'Connected', 'Follow-up', 'Appointment booked', 'Converted', 'Vehicle sold', 'Serviced elsewhere', 'Not interested', 'Unreachable', 'MRS follow-up already scheduled'))
);
alter table ce_lead_workflow add column if not exists attempt_count smallint not null default 0 check (attempt_count between 0 and 5);
alter table ce_lead_workflow add column if not exists latest_call_status text check (latest_call_status in ('connected', 'not_connected'));
alter table ce_lead_workflow add column if not exists latest_outcome text;
alter table ce_lead_workflow drop constraint if exists ce_lead_workflow_status_check;
alter table ce_lead_workflow add constraint ce_lead_workflow_status_check check (status in ('New', 'Attempted', 'Connected', 'Follow-up', 'Appointment booked', 'Converted', 'Vehicle sold', 'Serviced elsewhere', 'Not interested', 'Unreachable', 'MRS follow-up already scheduled'));
create index if not exists ce_lead_workflow_followup_idx on ce_lead_workflow (next_follow_up_date) where next_follow_up_date is not null;

create table if not exists ce_lead_activity (
  id bigint generated always as identity primary key,
  vin text not null references ce_leads(vin),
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
alter table ce_lead_activity add column if not exists attempt_number smallint check (attempt_number between 1 and 5);
alter table ce_lead_activity add column if not exists call_status text check (call_status in ('connected', 'not_connected'));
alter table ce_lead_activity add column if not exists outcome text;
create index if not exists ce_lead_activity_vin_idx on ce_lead_activity (vin, created_at desc, id desc);

-- One row per result from the MRS "download, call offline, reupload" bulk
-- apply (2026-11-06, at the user's request) — before this, apply's
-- per-row success/failure list only ever existed in the browser response,
-- so a row that failed (lead archived/reassigned between preview and
-- apply, a note over 2,000 chars, etc.) was unrecoverable the moment the
-- dialog closed. Logs every row the apply route attempted, not just
-- failures, so a whole run's outcome stays auditable later.
create table if not exists ce_mrs_bulk_apply_log (
  id          bigserial    primary key,
  uploaded_by text         not null references admins(username),
  file_name   text,
  row_number  integer      not null,
  vin         text         not null,
  success     boolean      not null,
  message     text         not null,
  created_at  timestamptz  not null default now()
);
create index if not exists ce_mrs_bulk_apply_log_run_idx on ce_mrs_bulk_apply_log (uploaded_by, created_at desc);

-- 2026-10-15: every BP referral action — a not-connected attempt, the
-- connected-call outcome, or a later follow-up — now requires the BPM to
-- give a reason/remark (the user's explicit call, for accountability).
-- Rather than overwrite a single "last remark" column and lose the history
-- of what was tried, this is an append-only log: one row per action, so the
-- full back-and-forth on a referral (multiple not-connected attempts,
-- each with its own reason) stays visible in the detail view. bp_referrals
-- itself still carries the latest status/timestamps for fast filtering —
-- this table is for the human-readable trail behind them.
create table if not exists bp_referral_activity (
  id             bigserial    primary key,
  referral_id    integer      not null references bp_referrals(id),
  activity_type  text         not null check (activity_type in ('not_connected', 'call_outcome', 'follow_up')),
  remark         text         not null,
  performed_by   text         not null references admins(username),
  performed_at   timestamptz  not null default now()
);
create index if not exists bp_referral_activity_referral_idx on bp_referral_activity (referral_id, performed_at);

-- 2026-10-17: a genuine-but-not-interested call outcome now needs its own
-- structured reason (the user's explicit call — distinct from the general
-- call-outcome remark/damage description, which stays in
-- bp_referral_activity) so BP HO can see WHY a customer declined without
-- digging through free-text history.
alter table bp_referrals add column if not exists not_interested_reason text;

-- 2026-10-20: same idea for "not connected" attempts — a structured reason
-- code (rnr/switched_off/invalid_number/busy/not_reachable/other) alongside
-- the existing free-text remark (which for the five presets just holds the
-- matching label, and for 'other' is the BPM's own mandatory text), so the
-- common cases are countable without parsing free text.
alter table bp_referral_activity add column if not exists not_connected_reason text;

-- 2026-10-22: Inactive Customer Referrals — leads submitted by employees
-- (via the same kind of external form/bot as BP referrals) naming an
-- inactive customer worth re-engaging. This table already exists in
-- production, created out-of-band alongside the webhook receiver
-- (src/app/api/webhooks/inactive-referral/route.ts); the `create table if
-- not exists` below documents its real shape. See src/lib/inactive-referrals/.
create table if not exists inactive_customer_referrals (
  id                         serial       primary key,
  referral_date              varchar,
  vehicle_reg_no             varchar      not null,
  vehicle_model              varchar      not null,
  customer_name              varchar      not null,
  customer_phone_1           varchar      not null,
  customer_phone_2           varchar,
  customer_address           text,
  referring_employee_id      varchar      not null,
  referring_employee_name    varchar,
  referring_employee_branch  varchar,
  dealer_code                varchar,
  submitted_at               timestamptz  default now()
);

-- Branch call/update workflow — a branch admin (role 'branch') works the
-- referrals resolved to their own branch: call the customer, mark
-- connected/not-connected. assigned_branch resolves referring_employee_branch
-- (falling back to dealer_code) through the same free-text-to-branch-code
-- matching already used for BP referrals (see bp-referrals/branch-match.ts)
-- — rows that don't resolve to a known branch stay unassigned and invisible
-- to any branch's queue, same convention as bp_referrals.assigned_branch.
alter table inactive_customer_referrals add column if not exists assigned_branch varchar;
alter table inactive_customer_referrals add column if not exists call_status text not null default 'pending';
alter table inactive_customer_referrals drop constraint if exists inactive_customer_referrals_call_status_check;
alter table inactive_customer_referrals add constraint inactive_customer_referrals_call_status_check
  check (call_status in ('pending', 'not_connected', 'connected'));
alter table inactive_customer_referrals add column if not exists handled_by text references admins(username);
alter table inactive_customer_referrals add column if not exists last_contacted_at timestamptz;
create index if not exists inactive_customer_referrals_assigned_branch_idx on inactive_customer_referrals (assigned_branch);

-- Append-only call log (same reasoning as bp_referral_activity — a branch
-- may try more than once before connecting, and each attempt's own remark
-- stays visible rather than being overwritten).
create table if not exists inactive_referral_calls (
  id             bigserial    primary key,
  referral_id    integer      not null references inactive_customer_referrals(id),
  call_status    text         not null check (call_status in ('not_connected', 'connected')),
  remark         text         not null,
  performed_by   text         not null references admins(username),
  performed_at   timestamptz  not null default now()
);
create index if not exists inactive_referral_calls_referral_idx on inactive_referral_calls (referral_id, performed_at);

-- 2026-10-22: Close SA Analytics — everything Service Info / Labour Sales /
-- Part Sale can attribute to whichever Service Advisor closed an RO. Cost &
-- Sales (SSRV089) deliberately left out for now (set aside by the user).
-- Precomputed at upload time (same reasoning as vas_revenue_real /
-- cancelled_accessories_adjustments above: the underlying join reads
-- raw_upload_rows across three report types and must never run live on
-- every /branches or /dashboard page load), one row per (branch, date,
-- close_sa_name) — close_sa_name is whitespace/case-normalized the same way
-- accessories-staff.ts matches names, never the raw DMS string. MTD = sum of
-- every day's row this month, same accumulation pattern as the rest of the
-- dashboard. See src/lib/close-sa-analytics/compute.ts for the join logic
-- and exactly which report contributes which column.
create table if not exists close_sa_analytics_daily (
  date date not null,
  branch text not null,
  close_sa_name text not null,
  ro_count integer not null default 0,
  -- Every distinct Vin no this SA closed an RO for that day, as a jsonb
  -- array — not just a count, so a period rollup (aggregate.ts) can union
  -- several days' arrays into a true distinct-vehicles-this-month count
  -- instead of summing daily counts, which would double-count a vehicle
  -- that came back on more than one day in the period.
  vehicle_vins jsonb not null default '[]'::jsonb,
  -- {"job desc": count} — every distinct Job Desc this SA closed that day,
  -- not just the 4 VAS-tagged ones. jsonb rather than fixed columns since
  -- the real set of descriptions is large and open-ended.
  job_desc_counts jsonb not null default '{}'::jsonb,
  wheel_balancing_count integer not null default 0,
  wheel_alignment_count integer not null default 0,
  brake_skimming_count integer not null default 0,
  evaporator_cleaning_count integer not null default 0,
  vas_bill_revenue numeric not null default 0,
  -- {"Customer": n, "Warranty": n, ...} / {"CASH": n, "CREDIT": n, ...} —
  -- same reasoning as job_desc_counts: the full value set for Job Type/Pay
  -- Type was never fully confirmed against real data, so this stays open
  -- rather than guessing at fixed columns.
  job_type_counts jsonb not null default '{}'::jsonb,
  pay_type_counts jsonb not null default '{}'::jsonb,
  amc_count integer not null default 0,
  fmsc_count integer not null default 0,
  -- em_count fixed 2026-10-23 — previously checked EM Flag = 'Y', which real
  -- data never contains (its real values are "NO"/"EM60"/"EM90"/"EM120"), so
  -- this had been silently 0 for every SA since the table was created.
  em_count integer not null default 0,
  -- EM60 only (EM90/EM120 excluded, at the user's request) + On-Time
  -- Delivery: Job Open Date/Time to Invoice Date/Time at or under 60
  -- minutes. Both added 2026-10-23 — see close-sa-analytics/compute.ts.
  em60_count integer not null default 0,
  em60_on_time_count integer not null default 0,
  appointment_count integer not null default 0,
  walkin_count integer not null default 0,
  bp_potential_count integer not null default 0,
  -- Labour Sales Report, joined to Service Info's Close SA by RO (Job No. /
  -- Job Order No, same undashed format — confirmed 100% match across 5
  -- branches, unlike Part Sale's RefDocNo join below).
  labour_revenue_before numeric not null default 0,
  labour_revenue_after numeric not null default 0,
  sold_hours numeric not null default 0,
  -- One value per RO, repeated on every one of its labour lines (confirmed
  -- against 626 real multi-line ROs) — counted once per RO here, never
  -- summed per line, or it would multiply by that RO's line count.
  over_target_total numeric not null default 0,
  -- Part Sale Report, joined by RefDocNo (dash-stripped) to the RO. Real
  -- coverage confirmed ~65-68% across 3 branches/same day — never 100%, so
  -- parts_matched_ro_count is stored alongside the revenue to show how much
  -- of this SA's parts activity is actually represented here.
  parts_revenue numeric not null default 0,
  parts_matched_ro_count integer not null default 0,
  engine_flush_count numeric not null default 0,
  injector_cleaner_count numeric not null default 0,
  synthetic_oil_ltrs numeric not null default 0,
  brake_cleaning_count numeric not null default 0,
  diy_count numeric not null default 0,
  diy_revenue numeric not null default 0,
  external_sales numeric not null default 0,
  -- 2026-10-22: PartNo prefix "T-"/"B-" in Part Sale Report, confirmed
  -- against real data as genuine tyre/battery SKUs (see compute.ts) — same
  -- RefDocNo→RO join and matched-coverage caveat as the rest of this block.
  tyre_count numeric not null default 0,
  battery_count numeric not null default 0,
  -- Body & Paint only (Service Info - BP's own FINAL_INV_AMT/EST_AMT, one
  -- value per RO repeated on every line, same pattern as Over Target above).
  bp_final_invoice_amount numeric not null default 0,
  bp_estimate_amount numeric not null default 0,
  bp_ro_count integer not null default 0,
  computed_at timestamptz not null default now(),
  primary key (date, branch, close_sa_name)
);
create index if not exists close_sa_analytics_daily_branch_date_idx on close_sa_analytics_daily (branch, date);

-- 2026-10-22: Tyre/Battery counts, added after the table above was already
-- live — create table if not exists is a no-op on an existing table, so
-- these need their own alter (the create table above already lists them
-- inline too, for a fresh database). PartNo prefix "T-"/"B-" in Part Sale
-- Report, confirmed against real data as genuine tyre/battery SKUs.
alter table close_sa_analytics_daily add column if not exists tyre_count numeric not null default 0;
alter table close_sa_analytics_daily add column if not exists battery_count numeric not null default 0;

-- MRS N-9 list: TKM's own i-CROP export of vehicles due ~9 days out, sent
-- the day the Direct Mailer goes out (DM Planned Date) and the CAC team
-- calls ~2 days later (1st CALL Planned Date). We import this daily and
-- match it against ce_leads by VIN so our own MRS calling only catches
-- leads due around the same date that this list missed, rather than
-- duplicating TKM's own DM+call pipeline. See scripts/import-n9-list.mjs
-- and src/lib/ce/n9.mjs. Never hand-edited.
create table if not exists n9_imports (
  id bigint generated always as identity primary key,
  source_file_name text not null,
  file_sha256 text,
  uploaded_by text not null references admins(username),
  uploaded_at timestamptz not null default now(),
  row_count integer not null,
  extract_date date not null
);
create unique index if not exists n9_imports_file_sha256_idx on n9_imports (file_sha256) where file_sha256 is not null;

create table if not exists n9_leads (
  id bigint generated always as identity primary key,
  vin text not null,
  extract_date date not null,
  customer_name text,
  mobile_number text,
  registration_no text,
  vehicle_model text,
  vehicle_sales_type text,
  dm_planned_date date,
  first_call_planned_date date,
  -- The actual TKM-computed due date ("N") and which rule produced it —
  -- a "... Months )" name is time-triggered, a "...km service )" name is
  -- distance-triggered; null when TKM hasn't computed one yet (new
  -- deliveries not yet due for anything beyond their first checkup).
  icrop_recommended_name text,
  icrop_recommended_date date,
  -- "2" + a reason (e.g. bad phone number) means TKM flagged this row as
  -- unreachable from its own data — still worth checking against ours.
  activity_category text,
  activity_cat2_reason text,
  source_import_id bigint not null references n9_imports(id),
  imported_at timestamptz not null default now(),
  unique (vin, extract_date)
);
create index if not exists n9_leads_vin_idx on n9_leads (vin);
create index if not exists n9_leads_icrop_date_idx on n9_leads (icrop_recommended_date);

-- 2026-10-23: close_sa_analytics_daily already existed live before this
-- change, so (same reasoning as tyre_count/battery_count's own alter
-- above) the create table's inline columns are a no-op there — these two
-- explicit alters are what actually reaches the real database.
alter table close_sa_analytics_daily add column if not exists em60_count integer not null default 0;
alter table close_sa_analytics_daily add column if not exists em60_on_time_count integer not null default 0;

-- 2026-10-23: SA Analytics round 2 (GS/BP/Accessories/PDI split + new
-- counts), at the user's request — see close-sa-analytics/compute.ts for
-- the exact match rules behind each.
alter table close_sa_analytics_daily add column if not exists mech_care_count integer not null default 0;
alter table close_sa_analytics_daily add column if not exists brake_cleaning_labour_count integer not null default 0;
-- Distinct ROs with at least one TGLOSS-priced job code ("pitched" = sold —
-- confirmed with the user: we can only measure what was actually billed,
-- never an offered-and-declined pitch).
alter table close_sa_analytics_daily add column if not exists tgloss_pitched_ro_count integer not null default 0;
-- Distinct ROs with a Periodic Maintenance job line (any KM-interval
-- service or Vcare), regardless of EM flag — the denominator for EM-to-PM %.
alter table close_sa_analytics_daily add column if not exists pm_ro_count integer not null default 0;
-- Job Open Date = Invoice Date (same calendar day), any RO — distinct from
-- EM60's 60-minute OTD, this is a same-day-or-not check across everything.
alter table close_sa_analytics_daily add column if not exists same_day_delivery_count integer not null default 0;
-- Parts/Labour/TGLOSS revenue, split out for Body & Paint ROs specifically
-- (identified by RO prefix "BPJ" — see compute.ts's isBpRo) — the existing
-- labour_revenue_after/parts_revenue/vas_bill_revenue columns stay combined
-- GS+BP, these are the BP-only slice needed for BP's own Parts/Service/
-- TGLOSS Gentani ratios.
alter table close_sa_analytics_daily add column if not exists bp_labour_revenue numeric not null default 0;
alter table close_sa_analytics_daily add column if not exists bp_parts_revenue numeric not null default 0;
alter table close_sa_analytics_daily add column if not exists bp_tgloss_revenue numeric not null default 0;
-- {"1.Grooming Repair": n, ...} — BP Rep Type's 5 real values, verbatim.
alter table close_sa_analytics_daily add column if not exists bp_repair_type_counts jsonb not null default '{}'::jsonb;
-- bp_same_day_delivery_count dropped 2026-10-23, same day it was added — at
-- the user's call: BP jobs routinely stay open for weeks (confirmed
-- elsewhere in this codebase), so "same calendar day" isn't a meaningful
-- signal for BP the way it is for GS.

-- 2026-10-24: 'kl_cluster' — a single read-only account for Biju S Pillai,
-- who oversees just KL01A + KL01B (not the whole South region, so the
-- existing 'regional' role doesn't fit). No branch/region column is used —
-- the two branches are hardcoded in code (see src/lib/kl-branches-data.ts),
-- same pattern central-region-data.ts already uses for Central's own branch
-- list. Never uploads, never sets targets — see kl-branches-guard.ts.
alter table admins drop constraint if exists admins_role_check;
alter table admins add constraint admins_role_check
  check (role in ('hq', 'branch', 'regional', 'vp_service', 'ceo', 'accounts', 'hq_viewer', 'bp_manager', 'bp_ho', 'ce', 'kl_cluster'));
alter table admins drop constraint if exists admins_role_scope_consistency;
alter table admins add constraint admins_role_scope_consistency check (
  (role = 'branch'      and branch is not null and region is null) or
  (role = 'hq'          and branch is null     and region is null) or
  (role = 'regional'    and branch is null     and region in ('North', 'Central', 'South')) or
  (role = 'vp_service'  and branch is null     and region is null) or
  (role = 'ceo'         and branch is null     and region is null) or
  (role = 'accounts'    and branch is null     and region is null) or
  (role = 'hq_viewer'   and branch is null     and region is null) or
  (role = 'bp_manager'  and branch is not null and region is null) or
  (role = 'bp_ho'       and branch is null     and region is null) or
  (role = 'ce'          and branch is null     and region is null) or
  (role = 'kl_cluster'  and branch is null     and region is null)
);

-- Unique VIN VAS (2026-10-24, at the user's request, for the Revenue Stream
-- Excel export's rows 94/95): distinct ROs with >=1 TGLOSS-priced job code
-- (VAS_PRICE_BY_JOB_CODE) billed, NOT closed by an accessories-staff SA,
-- GS + BP Service Info combined, one count per (date, branch) — same
-- precompute-at-upload-time pattern as vas_revenue_real above, so
-- report.ts's hot read path never joins raw_upload_rows itself (see the
-- 2026-10-01 Vercel-timeout fix this codebase already learned that lesson
-- from). Recomputed in full on every Service Info (GS or BP) upload
-- touching that date — see unique-vin-vas/recompute.ts.
--
-- Plain RO count, no VIN dedup — the user's explicit call (2026-10-24)
-- after comparing both approaches on real October data: this RO-wise count
-- totalled 5,720 company-wide for Oct 1-24 vs 5,699 for a same-day-VIN-
-- dedup version that had briefly been tried first; the user chose the
-- former, rare repeat-same-VIN-same-day cases included as-is. MTD ("for
-- the month") is the sum of each day's count here — same accumulation
-- pattern as every other MTD figure in this dashboard.
create table if not exists unique_vin_vas_daily (
  date date not null,
  branch text not null,
  count integer not null default 0,
  computed_at timestamptz not null default now(),
  primary key (date, branch)
);
alter table close_sa_analytics_daily drop column if exists bp_same_day_delivery_count;

-- Total Car Care Treatments (2026-10-24, at the user's request, for the
-- Revenue Stream Excel export's rows 97/98 — the template's own
-- "(w/o Mech Care)" wording was dropped from those labels the same day,
-- since this now counts every TGLOSS treatment, Mech Care included).
-- Counts every TGLOSS-priced job-code LINE billed (VAS_PRICE_BY_JOB_CODE),
-- not deduped per RO — an RO with 3 TGLOSS treatments on it counts as 3 —
-- on ROs NOT closed by an accessories-staff SA, GS + BP Service Info
-- combined, one count per (date, branch). Same precompute-at-upload-time
-- pattern as unique_vin_vas_daily/vas_revenue_real above (never a live
-- raw_upload_rows join in report.ts's hot path). Recomputed in full on
-- every Service Info (GS or BP) upload touching that date — see
-- total-car-care/recompute.ts. MTD ("for the month") is the sum of each
-- day's count here, same accumulation pattern as every other MTD figure
-- in this dashboard.
create table if not exists total_car_care_treatments_daily (
  date date not null,
  branch text not null,
  count integer not null default 0,
  computed_at timestamptz not null default now(),
  primary key (date, branch)
);

-- BP SMB Utilization % + BP OTD (2026-10-24, at the user's request): unique
-- Work Order (workOrdNo) ÷ unique RO, and handover (NINETH_SMS_SEND_DT)
-- landing in [Promise Delivery Date/Time − 24h, Promise] — see compute.ts's
-- CloseSaDailyMetrics doc comments for the exact rules.
alter table close_sa_analytics_daily add column if not exists bp_work_order_count integer not null default 0;
alter table close_sa_analytics_daily add column if not exists bp_otd_eligible_count integer not null default 0;

-- BP Referrals: BPM-entered RO number replaces the old blind vehicle-reg-no
-- scan as the ₹200 completion trigger (2026-10-26, at the user's request —
-- the BPM at the branch now types in the actual RO number against their own
-- queue entry, rather than the system guessing off vehicle reg no alone).
-- pending_ro_no is set the moment a BPM enters a number that doesn't yet
-- match anything uploaded; matched_ro_no/ro_matched_at (already existed)
-- still fire the moment that RO + a matching vehicle_reg_no actually shows
-- up in a Cost & Sales Report - BP upload — same upload-triggered matcher
-- and BP HO "re-scan" backstop as before, just keyed off pending_ro_no
-- instead of scanning every open referral by reg no. See ro-matcher.ts.
alter table bp_referrals add column if not exists pending_ro_no text;
alter table bp_referrals add column if not exists pending_ro_entered_at timestamptz;
alter table bp_referrals add column if not exists pending_ro_entered_by text references admins(username);

alter table bp_referral_activity drop constraint if exists bp_referral_activity_activity_type_check;
alter table bp_referral_activity add constraint bp_referral_activity_activity_type_check
  check (activity_type in ('not_connected', 'call_outcome', 'follow_up', 'ro_entered'));
alter table close_sa_analytics_daily add column if not exists bp_otd_on_time_count integer not null default 0;

-- BP Referrals: BPM can close out a validated (genuine + interested) referral
-- as "Lost" once the customer's taken the car elsewhere instead of bringing
-- it in (2026-10-27, at the user's request) — distinct from not_genuine/
-- not_interested since the lead itself was good and the referring employee
-- still earns the ₹50 validation payout, same precedent as not_interested.
-- lost_reason is a mandatory free-text field, same shape as
-- not_interested_reason.
alter table bp_referrals add column if not exists lost_reason text;

alter table bp_referrals drop constraint if exists bp_referrals_closed_reason_check;
alter table bp_referrals add constraint bp_referrals_closed_reason_check
  check (closed_reason is null or closed_reason in ('not_genuine', 'not_interested', 'lost'));

alter table bp_referral_activity drop constraint if exists bp_referral_activity_activity_type_check;
alter table bp_referral_activity add constraint bp_referral_activity_activity_type_check
  check (activity_type in ('not_connected', 'call_outcome', 'follow_up', 'ro_entered', 'lost'));

-- Close SA Analytics tyre/battery (2026-10-28, at the user's request): keyed
-- to the day the RO closed, not the day the part was billed — see
-- close-sa-analytics/compute.ts's partSaleRowsForTyreBattery doc comment —
-- so every recompute now looks up a branch's whole Part Sale history by
-- RefDocNo. Unindexed, a single such lookup took ~9.6s against one branch's
-- 138k Part Sale rows (confirmed 2026-10-28) — this index is what makes that
-- fast on every live Service Info upload, not just the backfill. Created
-- with `concurrently` in production to avoid locking raw_upload_rows against
-- writes; omitted here since CONCURRENTLY can't run inside a transaction
-- block, which is how this file is normally replayed.
create index if not exists raw_upload_rows_part_sale_refdoc_idx
  on raw_upload_rows (branch, (upper(replace(row_data->>'RefDocNo', '-', ''))))
  where report_type = 'part_sale';

-- CE lead "what they did when they came" (2026-11-02, at the user's
-- request): the MRS catch-list's lead detail page shows a Service
-- timeline (date/mileage/dealer per N/N1/N2 visit) but not what was
-- actually done — that detail only exists in the Service Info Report's
-- raw job lines (see src/lib/ce/service-info-history.ts). Scoped to the
-- two Service Info report types only (~905k of 3.7M raw_upload_rows
-- rows, 2026-11-02) rather than the whole table. Created with
-- `concurrently` in production, same reasoning as the part_sale index
-- above — omitted here since CONCURRENTLY can't run inside a
-- transaction block, which is how this file is normally replayed.
create index if not exists raw_upload_rows_service_info_vin_idx
  on raw_upload_rows ((upper(trim(row_data->>'Vin no'))))
  where report_type in ('service_info', 'service_info_bp');

-- Partial-duplicate overlap checks (part-sale/ssrv089/service-info
-- upload-validation.ts), 2026-11-26: each ran on every single upload,
-- scanning a branch's *entire* report-type history with no date lower
-- bound just to check a few hundred new values for overlap — confirmed in
-- pg_stat_statements as one of the slowest, most-called query shapes
-- company-wide (up to ~37s on one call), and one that gets slower every day
-- as more history piles up (see memory:
-- project_dashboard_slowness_diagnosis_nov26.md). The query itself was
-- narrowed to filter by the candidate values up front instead of pulling
-- every distinct value ever seen; these indexes are what lets that filter
-- use an index scan instead of a report-type-wide scan. Created with
-- `concurrently` in production, same reasoning as the two indexes above —
-- omitted here since CONCURRENTLY can't run inside a transaction block,
-- which is how this file is normally replayed.
create index if not exists raw_upload_rows_part_sale_billno_idx
  on raw_upload_rows (branch, (row_data->>'BillNo'))
  where report_type = 'part_sale';

create index if not exists raw_upload_rows_service_info_joborder_idx
  on raw_upload_rows (branch, (row_data->>'Job Order No'))
  where report_type = 'service_info';

create index if not exists raw_upload_rows_ssrv089_invoicedoc_idx
  on raw_upload_rows (branch, (row_data->>'Invoice Doc No.'))
  where report_type = 'ssrv089';

-- CE head/agent lead assignment (2026-11-02, at the user's request): the
-- single flat 'ce' role is split into 'ce_head' (the existing CE account —
-- full company-wide visibility, can bulk-assign MRS catch-list leads) and
-- 'ce_agent' (sees only leads assigned to them). reports_to links an agent
-- to their head; null for everyone else, including ce_head itself. The role
-- constraint keeps 'ce' in its allowed list rather than removing it — this
-- file's own history never retires a role string, only adds to it — but no
-- row should carry it after the migration UPDATE below runs.
alter table admins add column if not exists reports_to text references admins(username);
alter table admins drop constraint if exists admins_role_check;
alter table admins add constraint admins_role_check
  check (role in ('hq', 'branch', 'regional', 'vp_service', 'ceo', 'accounts', 'hq_viewer', 'bp_manager', 'bp_ho', 'ce', 'kl_cluster', 'ce_head', 'ce_agent'));
alter table admins drop constraint if exists admins_role_scope_consistency;
alter table admins add constraint admins_role_scope_consistency check (
  (role = 'branch'      and branch is not null and region is null) or
  (role = 'hq'          and branch is null     and region is null) or
  (role = 'regional'    and branch is null     and region in ('North', 'Central', 'South')) or
  (role = 'vp_service'  and branch is null     and region is null) or
  (role = 'ceo'         and branch is null     and region is null) or
  (role = 'accounts'    and branch is null     and region is null) or
  (role = 'hq_viewer'   and branch is null     and region is null) or
  (role = 'bp_manager'  and branch is not null and region is null) or
  (role = 'bp_ho'       and branch is null     and region is null) or
  (role = 'ce'          and branch is null     and region is null) or
  (role = 'kl_cluster'  and branch is null     and region is null) or
  (role = 'ce_head'     and branch is null     and region is null) or
  (role = 'ce_agent'    and branch is null     and region is null)
);
-- Idempotent: only ever touches a row still carrying the retired 'ce' role,
-- so re-running this file after the first apply is a no-op here.
update admins set role = 'ce_head' where role = 'ce';

alter table ce_lead_workflow add column if not exists assigned_to text references admins(username);

-- BP Referrals payout ledger (2026-11-06, at the user's request): a "mark as
-- paid" record so the Payout ledger table stops growing forever. One row per
-- payment run against a referring employee (not per referral — validation
-- and completion payouts for the same employee are usually settled
-- together), so loadPayoutLedger can net amountOwed = earned - sum(paid) and
-- drop anyone fully settled off the main table. employee_id/name/branch
-- mirror bp_referrals' own referring_employee_* grouping (free-text branch,
-- same as there) so a payout record matches back to its ledger row.
create table if not exists bp_referral_payouts (
  id              serial       primary key,
  employee_id     text,
  employee_name   text,
  employee_branch text,
  amount          numeric      not null,
  paid_at         timestamptz  not null default now(),
  paid_by         text         references admins(username)
);
create index if not exists bp_referral_payouts_employee_idx
  on bp_referral_payouts (employee_id, employee_name, employee_branch);
create index if not exists ce_lead_workflow_assigned_to_idx on ce_lead_workflow (assigned_to) where assigned_to is not null;

-- BP Referrals Payout ledger upload-back reconciliation (2026-12-07, the
-- user's request): HR fills in "Amount Paid Now" on the exported Payout
-- ledger workbook and uploads it back; one row per accepted upload (not per
-- employee — see payout-upload.ts's reconcilePayoutUpload), recording the
-- file's own sha256 the same way ce_lead_imports already does, so an
-- identical re-upload is caught before it double-records a payment.
create table if not exists bp_referral_payout_uploads (
  id              bigint generated always as identity primary key,
  source_file_name text        not null,
  file_sha256     text,
  uploaded_by     text         not null references admins(username),
  uploaded_at     timestamptz  not null default now(),
  matched_count   integer      not null default 0,
  skipped_count   integer      not null default 0,
  error_count     integer      not null default 0,
  total_amount    numeric      not null default 0
);
create unique index if not exists bp_referral_payout_uploads_file_sha256_idx
  on bp_referral_payout_uploads (file_sha256) where file_sha256 is not null;

-- BP Referrals follow-up pipeline (2026-11-06, at the user's request): a
-- structured "stage" per follow-up log entry (see followup-stages.ts),
-- stored the same way not_connected_reason already is — alongside the
-- free-text remark, not instead of it. follow_up_stage is nullable because
-- the login-popup's quick "spoke to them" form (bp-followup-popup-gate.tsx)
-- intentionally doesn't ask for one — only the full follow-up form in the
-- queue/detail-modal UI requires picking a stage.
alter table bp_referral_activity add column if not exists follow_up_stage text;

-- The proof that a vehicle under an INSURANCE-PAID (IP) referral has
-- physically arrived at the workshop: BP HO's own BPE-prefixed estimate/
-- invoice reference (same prefix convention already used for Body & Paint
-- RefDocNo elsewhere — see cancellations' reconcile.ts). Entering this is
-- what moves a referral out of Follow-up into the new "Vehicle received"
-- section (see classify() in bpm-queue-client.tsx / bp-ho-analytics-
-- client.tsx) — customer-paid (CP) referrals have no such paperwork step
-- and skip straight to "Repair in progress" once an RO is entered instead.
alter table bp_referrals add column if not exists bp_estimate_invoice_no text;
alter table bp_referrals add column if not exists bp_estimate_invoice_entered_at timestamptz;

-- The referring employee's own department (Service/Sales/Accessory/etc.) —
-- added directly in Supabase 2026-11-11, now sent by the WhatsApp intake
-- bot as referring_employee_dept (confirmed against a live webhook log:
-- {"referring_employee_dept": "IT", ...}). Needed for the Group Report's
-- Dept.Contribution breakdown (see group-report.ts), which had no way to
-- fill it in before this.
alter table bp_referrals add column if not exists referring_employee_dept text;

-- BP Referrals: a BPM can correct an already-chosen payment type (CP <-> IP)
-- any time before the RO is confirmed (2026-11-11, at the user's request —
-- this used to be a one-time, unchangeable pick made at call-outcome time).
-- Logged as its own activity type for the audit trail, same as every other
-- action here. See changePaymentType in store.ts.
alter table bp_referral_activity drop constraint if exists bp_referral_activity_activity_type_check;
alter table bp_referral_activity add constraint bp_referral_activity_activity_type_check
  check (activity_type in ('not_connected', 'call_outcome', 'follow_up', 'ro_entered', 'lost', 'payment_type_change'));

-- BP Referrals: the WhatsApp intake bot's webhook (see api/webhooks/bp-
-- referral/route.ts) saves vehicle_reg_no/customer_phone/vehicle_model as
-- whatever the referring employee happened to type — any of the three can
-- come through blank. A BPM can now fill in a blank one once they've got it
-- from the customer themselves (2026-11-12, at the user's request) — see
-- fillMissingReferralDetails in store.ts. Fill-only (never overwrites an
-- already-filled value) and needs no remark, so no new column, just its own
-- activity type for the History tab.
alter table bp_referral_activity drop constraint if exists bp_referral_activity_activity_type_check;
alter table bp_referral_activity add constraint bp_referral_activity_activity_type_check
  check (activity_type in ('not_connected', 'call_outcome', 'follow_up', 'ro_entered', 'lost', 'payment_type_change', 'details_filled'));

-- Conquest leads (2026-11-11, at the user's request): Toyota/Lexus owners
-- found in external RTO vehicle-registration extracts who match neither
-- ce_leads, our own Service Info/SSRV089 history, nor any N-9 list — never
-- serviced by us at all, a cold-outreach prospect list, not a reminder for
-- an existing customer. Deliberately a separate table from ce_leads rather
-- than shoehorned into it: ce_leads' schema (sales_date, n_report_date,
-- n_mileage etc., all NOT NULL) assumes a known service history to compute
-- due dates/AVF from, which these vehicles don't have — faking that data
-- to fit would corrupt MRS's due-date math and company-wide AVF stats.
-- registration_no is the one field guaranteed present across every source
-- file (some have no VIN at all); vin is filled in whenever a source had a
-- chassis number. See scripts/import-conquest-leads.mjs.
create table if not exists ce_conquest_leads (
  id bigint generated always as identity primary key,
  registration_no text not null,
  vin text,
  owner_name text,
  owner_mobile text,
  vehicle_model text,
  vehicle_maker text,
  registration_date date,
  address text,
  source_file text not null,
  active boolean not null default true,
  imported_at timestamptz not null default now()
);
create unique index if not exists ce_conquest_leads_regno_idx on ce_conquest_leads (registration_no);
create unique index if not exists ce_conquest_leads_vin_idx on ce_conquest_leads (vin) where vin is not null;
create index if not exists ce_conquest_leads_name_search_idx on ce_conquest_leads (lower(owner_name));

-- Same shape as ce_lead_workflow, minus the MRS-only "MRS follow-up already
-- scheduled" status (meaningless here — these were never on an MRS list).
create table if not exists ce_conquest_workflow (
  conquest_lead_id bigint primary key references ce_conquest_leads(id),
  status text not null default 'New',
  next_follow_up_date date,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  latest_call_status text check (latest_call_status in ('connected', 'not_connected')),
  latest_outcome text,
  assigned_to text references admins(username),
  last_editor text references admins(username),
  updated_at timestamptz not null default now(),
  constraint ce_conquest_workflow_status_check check (status in ('New', 'Attempted', 'Connected', 'Follow-up', 'Appointment booked', 'Converted', 'Vehicle sold', 'Serviced elsewhere', 'Not interested', 'Unreachable'))
);
create index if not exists ce_conquest_workflow_followup_idx on ce_conquest_workflow (next_follow_up_date) where next_follow_up_date is not null;
create index if not exists ce_conquest_workflow_assigned_idx on ce_conquest_workflow (assigned_to);

create table if not exists ce_conquest_activity (
  id bigint generated always as identity primary key,
  conquest_lead_id bigint not null references ce_conquest_leads(id),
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
create index if not exists ce_conquest_activity_lead_idx on ce_conquest_activity (conquest_lead_id, created_at desc, id desc);

-- Conquest's "download, call offline, reupload" bulk-apply log (2026-11-13,
-- at the user's request) — same shape and purpose as ce_mrs_bulk_apply_log,
-- lead_id in place of vin since not every conquest lead has one.
create table if not exists ce_conquest_bulk_apply_log (
  id          bigserial    primary key,
  uploaded_by text         not null references admins(username),
  file_name   text,
  row_number  integer      not null,
  lead_id     bigint       not null,
  success     boolean      not null,
  message     text         not null,
  created_at  timestamptz  not null default now()
);
create index if not exists ce_conquest_bulk_apply_log_run_idx on ce_conquest_bulk_apply_log (uploaded_by, created_at desc);

-- BP Referrals: a BPM can correct a mistyped vehicle reg no (2026-11-18, at
-- the user's request) — unlike the fill-only "details added" action, this
-- overwrites whatever's already on file. Logged as its own activity type
-- for the audit trail. See correctVehicleRegNo in store.ts.
alter table bp_referral_activity drop constraint if exists bp_referral_activity_activity_type_check;
alter table bp_referral_activity add constraint bp_referral_activity_activity_type_check
  check (activity_type in ('not_connected', 'call_outcome', 'follow_up', 'ro_entered', 'lost', 'payment_type_change', 'details_filled', 'reg_no_corrected'));

-- SA Analytics GS OTD (2026-11-18, at the user's request) — Invoice
-- Date/Time <= Promise Delivery Date/Time, any GS RO where both parsed.
-- Distinct from bp_otd_eligible_count/bp_otd_on_time_count (SMS-based
-- handover, early-arrival window) and em60_count/em60_on_time_count
-- (EM60-only, 60-minute target) — see close-sa-analytics/compute.ts.
alter table close_sa_analytics_daily add column if not exists gs_otd_eligible_count integer not null default 0;
alter table close_sa_analytics_daily add column if not exists gs_otd_on_time_count integer not null default 0;

-- Decouples analytics recompute (close_sa_analytics_daily, VAS revenue,
-- Unique VIN VAS, Total Car Care, cancelled-accessories adjustment,
-- cross_month_replacements) from the moment of upload (2026-11-21, at the
-- user's request): every one of those recomputes reloads a branch's full
-- relevant history, which under the daily automation's own upload burst
-- was contending for the same handful of DB connections hard enough to
-- make unrelated requests (including dashboard login) go slow. Instead of
-- recomputing inline, an upload now just marks the (branch, date) pairs it
-- touched here — one row per pair, so a re-upload or several upload types
-- for the same pair collapse to the same marker rather than piling up.
-- An HQ admin action (see pending-recomputes/process.ts) processes the
-- whole list later, in one controlled run, deleting each row as it's
-- successfully recomputed — resumable if it's ever interrupted partway.
create table if not exists pending_recomputes (
  branch text not null,
  date date not null,
  created_at timestamptz not null default now(),
  primary key (branch, date)
);

-- BP Referrals: "Self arrived" (2026-11-23, at the user's request) — the
-- customer brought the car in on their own before the BPM ever got to call,
-- so there's nothing to validate and no payout at all (not even the ₹50,
-- unlike not_genuine/not_interested/lost which can fire that far). Reached
-- straight from "To call"/"Not connected", never from Follow-up — see
-- markSelfArrived in store.ts, which never sets validated_at. Its own
-- closed_reason and its own reason column, same shape as lost_reason.
alter table bp_referrals add column if not exists self_arrived_reason text;
alter table bp_referrals drop constraint if exists bp_referrals_closed_reason_check;
alter table bp_referrals add constraint bp_referrals_closed_reason_check
  check (closed_reason is null or closed_reason in ('not_genuine', 'not_interested', 'lost', 'self_arrived'));

-- CTDMS automation's single login (2026-11-26, at the user's request): one
-- account that can upload AS any branch (branch comes from an explicit form
-- field at upload time instead of this row's own branch column — see
-- upload-branch.ts), replacing the one-dashboard-account-per-branch setup
-- that made the daily automation log in up to 18 times a day. No branch/
-- region of its own, same shape as hq/ceo/etc.
alter table admins drop constraint if exists admins_role_check;
alter table admins add constraint admins_role_check
  check (role in ('hq', 'branch', 'regional', 'vp_service', 'ceo', 'accounts', 'hq_viewer', 'bp_manager', 'bp_ho', 'ce', 'kl_cluster', 'ce_head', 'ce_agent', 'automation'));
alter table admins drop constraint if exists admins_role_scope_consistency;
alter table admins add constraint admins_role_scope_consistency check (
  (role = 'branch'      and branch is not null and region is null) or
  (role = 'hq'          and branch is null     and region is null) or
  (role = 'regional'    and branch is null     and region in ('North', 'Central', 'South')) or
  (role = 'vp_service'  and branch is null     and region is null) or
  (role = 'ceo'         and branch is null     and region is null) or
  (role = 'accounts'    and branch is null     and region is null) or
  (role = 'hq_viewer'   and branch is null     and region is null) or
  (role = 'bp_manager'  and branch is not null and region is null) or
  (role = 'bp_ho'       and branch is null     and region is null) or
  (role = 'ce'          and branch is null     and region is null) or
  (role = 'kl_cluster'  and branch is null     and region is null) or
  (role = 'ce_head'     and branch is null     and region is null) or
  (role = 'ce_agent'    and branch is null     and region is null) or
  (role = 'automation'  and branch is null     and region is null)
);

-- 3C Referrals rework (2026-11-27, at the user's request): the plain
-- "Referrals" call queue (inactive_customer_referrals) gains a detailed
-- call-outcome/appointment/RO workflow, mirroring BP Referrals' own
-- genuine/customer_interested/validated_at/pending_ro_no/matched_ro_no
-- shape. genuine alone triggers the ₹50 payout (see
-- inactive_referral_payouts below); a genuine+interested customer who
-- doesn't come in by their appointment_date becomes a "no show" — not
-- closed, just re-contacted and rescheduled (appointment_date is
-- overwritten, not versioned — see src/lib/inactive-referrals/store.ts).
-- Applied directly against the live DB via
-- scripts/add-3c-referrals-schema.mjs (schema.sql's own full replay is
-- broken against live data — see feedback_schema_sql_replay_bug memory).
alter table inactive_customer_referrals add column if not exists genuine boolean;
alter table inactive_customer_referrals add column if not exists customer_interested boolean;
alter table inactive_customer_referrals add column if not exists validated_at timestamptz;
alter table inactive_customer_referrals add column if not exists closed_at timestamptz;
alter table inactive_customer_referrals add column if not exists closed_reason text;
alter table inactive_customer_referrals drop constraint if exists inactive_customer_referrals_closed_reason_check;
alter table inactive_customer_referrals add constraint inactive_customer_referrals_closed_reason_check
  check (closed_reason is null or closed_reason in ('not_genuine', 'not_interested'));
alter table inactive_customer_referrals add column if not exists appointment_date date;
alter table inactive_customer_referrals add column if not exists pending_ro_no varchar;
alter table inactive_customer_referrals add column if not exists pending_ro_entered_at timestamptz;
alter table inactive_customer_referrals add column if not exists matched_ro_no varchar;
alter table inactive_customer_referrals add column if not exists ro_matched_at timestamptz;

-- Structured reason code for a not-connected call, same convention as
-- bp_referral_activity.not_connected_reason — alongside the free-text
-- remark column already there, not instead of it.
alter table inactive_referral_calls add column if not exists not_connected_reason text;

-- Payout ledger, mirrors bp_referral_payouts exactly: ₹50 per genuine
-- (validated_at is not null) referral, ₹200 more once its RO verifies
-- against a GS Service Info upload (ro_matched_at is not null) — see
-- loadPayoutLedger in store.ts.
create table if not exists inactive_referral_payouts (
  id              serial       primary key,
  employee_id     text,
  employee_name   text,
  employee_branch text,
  amount          numeric      not null,
  paid_at         timestamptz  not null default now(),
  paid_by         text         references admins(username)
);
create index if not exists inactive_referral_payouts_employee_idx
  on inactive_referral_payouts (employee_id, employee_name, employee_branch);

-- Verified-genuine inactive customers' contact details (the user's
-- explicit request: these numbers need to "enter our database" once
-- confirmed genuine), fed automatically the moment a referral's call
-- outcome is saved genuine=true. Standalone rather than folded into
-- ce_leads — ce_leads requires VIN + sales_date + N/N1/N2 mileage/report-
-- date fields a 3C call never produces, so it isn't a fit.
create table if not exists verified_inactive_contacts (
  id                bigserial    primary key,
  referral_id       integer      not null references inactive_customer_referrals(id),
  customer_name     varchar,
  customer_phone_1  varchar,
  customer_phone_2  varchar,
  vehicle_reg_no    varchar,
  vehicle_model     varchar,
  branch            varchar,
  created_at        timestamptz  not null default now()
);
create unique index if not exists verified_inactive_contacts_referral_idx on verified_inactive_contacts (referral_id);

-- 3C Referrals' call-outcome form split into per-branch reason fields
-- (2026-11-27, at the user's request) — mirrors bp_referrals'
-- not_interested_reason precedent: a "Not genuine" or "Not interested"
-- outcome gets its own labeled reason, instead of one generic remark
-- reused everywhere. Applied via scripts/add-3c-referrals-reason-columns.mjs.
alter table inactive_customer_referrals add column if not exists not_genuine_reason text;
alter table inactive_customer_referrals add column if not exists not_interested_reason text;

-- 3C Referrals "Already visited" quick action (2026-11-28, at the user's
-- request) — lets a branch clear a false "No show" the moment they know the
-- vehicle actually came in, without yet having the RO number to hand.
-- Applied via scripts/add-3c-referrals-visited-ack.mjs.
alter table inactive_customer_referrals add column if not exists visited_ack_at timestamptz;
alter table inactive_customer_referrals add column if not exists visited_ack_by text references admins(username);

-- 3C/BP Referrals feature-parity, phase 2 (2026-12-01, at the user's
-- request): branch transfer, a "Lost"/"Self arrived" close-out, and a wider
-- per-action activity log, mirroring bp_referral_transfers/
-- bp_referral_activity exactly. Applied directly against the live DB via
-- scripts/add-3c-referrals-phase2-schema.mjs (schema.sql's own full replay
-- is broken against live data — see feedback_schema_sql_replay_bug memory).
alter table inactive_customer_referrals add column if not exists lost_reason text;
alter table inactive_customer_referrals add column if not exists self_arrived_reason text;
alter table inactive_customer_referrals drop constraint if exists inactive_customer_referrals_closed_reason_check;
alter table inactive_customer_referrals add constraint inactive_customer_referrals_closed_reason_check
  check (closed_reason is null or closed_reason in ('not_genuine', 'not_interested', 'lost', 'self_arrived'));

create table if not exists inactive_referral_transfers (
  id              bigserial    primary key,
  referral_id     integer      not null references inactive_customer_referrals(id),
  from_branch     text         not null,
  to_branch       text         not null,
  transferred_by  text         not null references admins(username),
  transferred_at  timestamptz  not null default now()
);
create index if not exists inactive_referral_transfers_referral_idx on inactive_referral_transfers (referral_id);

-- Widens the plain "call log" into a full activity log, same shape as
-- bp_referral_activity.activity_type — call_status (not_connected/connected)
-- stays as the coarse bucket its own check constraint already allows;
-- activity_type is what actually distinguishes an appointment set from a
-- reschedule from an RO entry, etc. Null on every row logged before this
-- migration; the UI falls back to call_status's own label for those.
alter table inactive_referral_calls add column if not exists activity_type text;
alter table inactive_referral_calls drop constraint if exists inactive_referral_calls_activity_type_check;
alter table inactive_referral_calls add constraint inactive_referral_calls_activity_type_check
  check (activity_type is null or activity_type in (
    'not_connected', 'connected', 'appointment_set', 'rescheduled', 'ro_entered',
    'already_visited', 'lost', 'self_arrived', 'details_filled', 'reg_no_corrected', 'transferred'
  ));

-- AMC (Annual Maintenance Contract) due-service tracking (2026-12-05). The
-- source is a periodic full-snapshot Excel export covering every AMC ever
-- sold ("New Smiles plus ... - Live.xlsx") — not a daily transactional
-- upload, so it doesn't fit raw_upload_rows' (reportType, date, branch)
-- model. Each import truncates and reloads both tables below in one
-- transaction (see scripts/import-amc.mjs): the source file is a complete,
-- self-contained snapshot each time, so there is no prior state in these
-- tables worth diffing against or preserving across a refresh — unlike
-- ce_leads, which carries forward manually-entered call workflow that a
-- naive reload would destroy. Deliberately keeps every contract, expired
-- ones included (no "active" column) — callers filter on
-- `expiry_date >= current_date`, the single source of truth, instead of a
-- stored boolean that could go stale between imports.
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

-- One row per PM-service KM checkpoint on a contract, parsed from the
-- source file's "No. of PM Services issued/pending" comma-separated KM
-- lists (see src/lib/amc/parse.ts for why — the two columns are almost
-- always identical, since most contracts haven't had a single milestone
-- serviced yet; "pending" only ever drops values, so completed = issued
-- minus pending, computed once at import time rather than re-parsed on
-- every read).
create table if not exists amc_pm_milestones (
  id bigint generated always as identity primary key,
  amc_contract_id bigint not null references amc_contracts(id) on delete cascade,
  milestone_km numeric not null,
  status text not null check (status in ('pending', 'completed')),
  unique (amc_contract_id, milestone_km)
);
create index if not exists amc_pm_milestones_pending_idx on amc_pm_milestones (amc_contract_id) where status = 'pending';
-- Reconciliation against our own Service Info visit history (2026-12-07, at
-- the user's request): the AMC export's own pending/completed flag only
-- reflects whether TKM's AMC coupon was marked redeemed — a vehicle can
-- already have been serviced (at a recorded mileage past a milestone's KM)
-- without that ever being marked there. reconciled_at is set (alongside
-- status flipping to 'completed') only when WE infer completion this way,
-- so the UI can tell it apart from a milestone TKM itself marked done — see
-- src/lib/amc/reconcile.ts.
alter table amc_pm_milestones add column if not exists reconciled_at timestamptz;

-- CE call workflow over AMC leads — same shape as ce_conquest_workflow/
-- ce_conquest_activity, amc_contract_id in place of conquest_lead_id.
-- Deliberately NOT folded into ce_leads/ce_lead_workflow: an AMC contract's
-- due dates come from its own slab schedule (see src/lib/amc/rules.ts),
-- not ce_leads' N/N1/N2 chain, and not every AMC vehicle has a ce_leads row
-- (confirmed 2026-12-05: ~94% VIN-match rate, not 100%).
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

-- Manual "serviced elsewhere" mileage correction (2026-12-10, at the
-- user's request) — lets CE or a branch record a vehicle's actual
-- last-serviced km/date when that service happened at another dealer and
-- so never reached ce_leads, which otherwise drives the whole PM due-date
-- projection off stale/incomplete data. A single overwritable latest
-- value (confirmed with the user, not an append-only log like
-- amc_lead_activity) — merged against the ce_leads-derived figure by
-- "most recent date wins", see src/lib/amc/store.ts's mergeAmcMileage.
alter table amc_lead_workflow add column if not exists manual_mileage numeric;
alter table amc_lead_workflow add column if not exists manual_mileage_date date;
alter table amc_lead_workflow add column if not exists manual_mileage_note text;
alter table amc_lead_workflow add column if not exists manual_mileage_recorded_by text references admins(username);
alter table amc_lead_workflow add column if not exists manual_mileage_recorded_at timestamptz;

-- Per-visit Service Info log (2026-12-17, at the user's request) — an
-- append-only history of actual service visits a branch/CE agent learns
-- about, alongside (not replacing, confirmed with the user) the single-
-- value manual_mileage* correction above. Lets a branch record not just a
-- corrected mileage but what happened: came in, went to another dealer, or
-- confirmed skipped, plus which milestone/service it was for. The latest
-- row here (by service_date, ties broken by mileage_km) is merged into
-- mergeAmcMileage as a third mileage source alongside ce_leads and
-- manual_mileage — see src/lib/amc/rules.ts. mileage_km is nullable only
-- because a 'skipped' entry (confirmed the customer did NOT go anywhere)
-- has no odometer reading to log; the save action requires it for
-- 'came_in'/'went_elsewhere'.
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

-- AMC's own "download, call offline, reupload" bulk-apply log (2026-12-10,
-- at the user's request) — same shape and purpose as
-- ce_conquest_bulk_apply_log, amc_sale_id (unique, human-readable, and
-- already the reupload's own join key — see src/lib/amc/bulk-update.ts) in
-- place of lead_id/vin.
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

-- ============================================================================
-- Customer Loyalty Program — Phase 1 schema (2026-12-12, at the user's
-- request): points earned on service billing/referrals/insurance, redeemed
-- only in person by staff. A separate customer-facing portal (mobile number
-- + password auth) sits alongside this app's existing staff/admin login;
-- all `loyalty_*` tables below are new and additive, sharing this same
-- database, but with their own identity model — distinct from admins'
-- branch-code scoping and from ce_leads/amc_contracts/bp_referrals, which
-- are lead-tracking tables, not a resolved customer/vehicle identity graph.
--
-- Table naming follows this file's existing per-feature prefix convention
-- (bp_referral_, ce_, amc_, n9_) — everything here is `loyalty_`.
--
-- Phase 1 scope: schema + points engine (earning, lot-level expiry,
-- reversal/clawback) + a bare customer portal (balance + ledger) + minimal
-- admin (manual adjustment, staff-mediated redemption). Deferred to a later
-- phase: tiers' multiplier effects on crossing, staff-awarded flat
-- categories, offers, the TopServ unmatched-record review queue, and the
-- full admin dashboard. loyalty_tiers/loyalty_rewards are included now
-- because redemption (phase 1) needs a tier/cap to redeem against, even
-- though the tier *engine* (computing which tier a customer is in) and
-- offers CRUD are not.
--
-- Open question, NOT resolved by this schema: which upload source actually
-- feeds loyalty_transactions. None of this app's existing upload shapes
-- cleanly provide "invoice-level eligible amount, resolved to a customer,
-- with vehicle identity" in one place (checked 2026-12-12): service_info has
-- VIN but no customer/amount; ssrv089 has an invoice number but only
-- line-level amounts and no customer/vehicle; part_sale has CustomerName +
-- BillNo + per-line NetAmnt (closest) but no mobile number or VIN/reg;
-- scom205/ba_tool are pure branch aggregates. loyalty_transactions is kept
-- source-agnostic (source_system/external_reference) so this can be
-- resolved later without a schema change — do not assume part_sale is "the"
-- source without a separate decision.
--
-- Also NOT resolved here: seeding loyalty_dealers.branch_code. Must be
-- populated from this app's own verified distinct branch list (see
-- feedback_verify_branch_list_dont_guess) — never pattern-completed.

-- One row per physical showroom. branch_code must match this dealer
-- network's own branch coding already used throughout this app (e.g.
-- 'CO01B') — reuses the same codes, not a new scheme, so loyalty data joins
-- cleanly against everything else here.
create table if not exists loyalty_dealers (
  branch_code text primary key,
  name        text not null,
  location    text,
  status      text not null default 'active' check (status in ('active', 'inactive'))
);

-- A resolved real-world customer. Deliberately separate from ce_leads/
-- amc_contracts/bp_referrals (those are lead-tracking rows, not a durable
-- identity) — dedup/identity-resolution quality here is only as good as
-- whatever process creates these rows; this table does not itself dedup.
create table if not exists loyalty_customers (
  id                       bigserial    primary key,
  name                     text         not null,
  mobile_number            text,
  alternate_mobile_number  text,
  whatsapp_number          text,
  home_dealer_id           text         references loyalty_dealers(branch_code),
  status                   text         not null default 'active' check (status in ('active', 'inactive')),
  created_at               timestamptz  not null default now(),
  updated_at               timestamptz  not null default now()
);
create index if not exists loyalty_customers_mobile_idx on loyalty_customers (mobile_number);

create table if not exists loyalty_vehicles (
  id               bigserial    primary key,
  customer_id      bigint       not null references loyalty_customers(id),
  vin              text,
  registration_no  text,
  created_at       timestamptz  not null default now()
);
create unique index if not exists loyalty_vehicles_vin_idx on loyalty_vehicles (vin) where vin is not null;
create index if not exists loyalty_vehicles_registration_idx on loyalty_vehicles (registration_no);
create index if not exists loyalty_vehicles_customer_idx on loyalty_vehicles (customer_id);

-- Customer-portal login identity (mobile number + customer-chosen
-- password), separate from this app's `admins` table/session entirely.
-- match_status tracks signup resolution against loyalty_customers: exact
-- mobile match -> 'matched', no match -> 'new_customer' (auto-created),
-- ambiguous -> 'pending_review' (customer can still use the portal while
-- queued — see the loyalty doc's signup flow).
create table if not exists loyalty_customer_accounts (
  id             bigserial    primary key,
  customer_id    bigint       references loyalty_customers(id),
  mobile_number  text         not null,
  password_hash  text         not null,
  salt           text         not null,
  match_status   text         not null check (match_status in ('matched', 'new_customer', 'pending_review')),
  created_at     timestamptz  not null default now(),
  last_login_at  timestamptz
);
create unique index if not exists loyalty_customer_accounts_mobile_idx on loyalty_customer_accounts (mobile_number);

-- Versioned, data-driven earning rules — changing a rate or adding a
-- category is a data insert, never a code change. rule_kind='rate' uses
-- rate_divisor (floor(eligible_amount / rate_divisor), confirmed ₹100 = 1
-- point on service billing); rule_kind='flat' uses flat_points (the six
-- staff-awarded categories, deferred past phase 1 but the rule shape
-- already supports them).
create table if not exists loyalty_rules (
  id               bigserial    primary key,
  event_type       text         not null,
  department       text,
  category         text,
  rule_kind        text         not null check (rule_kind in ('rate', 'flat')),
  rate_divisor     numeric,
  flat_points      integer,
  effective_from   date         not null,
  effective_to     date,
  is_active        boolean      not null default true,
  created_at       timestamptz  not null default now(),
  constraint loyalty_rules_kind_fields_check check (
    (rule_kind = 'rate' and rate_divisor is not null and flat_points is null) or
    (rule_kind = 'flat' and flat_points is not null and rate_divisor is null)
  )
);
create index if not exists loyalty_rules_event_type_idx on loyalty_rules (event_type, effective_from desc);

-- Silver/Gold/Platinum. The tier *engine* (rolling-12-month qualification
-- evaluation) is phase 2; this table exists in phase 1 only so redemption
-- can check loyalty_rewards.eligible_tier.
create table if not exists loyalty_tiers (
  id                       bigserial  primary key,
  name                     text       not null unique,
  annual_spend_threshold   numeric    not null,
  multiplier               numeric    not null default 1,
  sort_order               integer    not null
);

-- One row per billable event (e.g. a service invoice). Idempotent on
-- (source_system, external_reference) regardless of what populates it —
-- see the open question noted at the top of this block.
create table if not exists loyalty_transactions (
  id                   bigserial    primary key,
  source_system        text         not null,
  external_reference   text         not null,
  customer_id          bigint       references loyalty_customers(id),
  vehicle_id           bigint       references loyalty_vehicles(id),
  dealer_branch_code   text         references loyalty_dealers(branch_code),
  invoice_date         date         not null,
  eligible_amount      numeric      not null,
  department           text,
  category             text,
  status               text         not null default 'resolved' check (status in ('resolved', 'pending_review')),
  created_at           timestamptz  not null default now()
);
create unique index if not exists loyalty_transactions_source_ref_idx on loyalty_transactions (source_system, external_reference);
create index if not exists loyalty_transactions_customer_idx on loyalty_transactions (customer_id, invoice_date desc);

-- One row per earning event, own issued_at/expires_at for lot-level expiry
-- (24 months from issuance, confirmed). FIFO consumption by expiry date is
-- done via atomic DB functions (see loyalty-engine migration, not this
-- schema file) so two concurrent redemptions can never double-spend a lot.
create table if not exists loyalty_points_lots (
  id                  bigserial    primary key,
  customer_id         bigint       not null references loyalty_customers(id),
  transaction_id      bigint       references loyalty_transactions(id),
  points_issued       integer      not null,
  points_remaining    integer      not null check (points_remaining >= 0),
  issued_at           timestamptz  not null default now(),
  expires_at          timestamptz  not null
);
create index if not exists loyalty_points_lots_customer_idx on loyalty_points_lots (customer_id, expires_at);

-- Append-only, the single source of truth for every point movement. A
-- customer's balance is always a derived sum over this table, never a
-- directly-decremented column anywhere.
create table if not exists loyalty_points_ledger (
  id              bigserial    primary key,
  customer_id     bigint       not null references loyalty_customers(id),
  movement_type   text         not null check (movement_type in ('earning', 'redemption', 'expiry', 'adjustment', 'reversal')),
  points          integer      not null,
  lot_id          bigint       references loyalty_points_lots(id),
  transaction_id  bigint       references loyalty_transactions(id),
  reference       text,
  reason          text,
  created_by      text         references admins(username),
  created_at      timestamptz  not null default now()
);
create index if not exists loyalty_points_ledger_customer_idx on loyalty_points_ledger (customer_id, created_at desc);

-- Redemption categories (not a product catalog). Redemption itself (100%
-- staff-mediated, 1 point = ₹1, category-capped, never exceeding the
-- customer's actual available balance) is phase 1 admin-side logic against
-- this table; CRUD/offers management UI is phase 2.
create table if not exists loyalty_rewards (
  id             bigserial    primary key,
  name           text         not null,
  description    text,
  point_cap      integer,
  eligible_tier  text         references loyalty_tiers(name),
  status         text         not null default 'active' check (status in ('active', 'inactive')),
  created_at     timestamptz  not null default now()
);

-- Every admin-consequential action: actor, action, entity, before/after,
-- reason. Append-only.
create table if not exists loyalty_audit_logs (
  id           bigserial    primary key,
  actor        text         not null references admins(username),
  action       text         not null,
  entity_type  text         not null,
  entity_id    text,
  before       jsonb,
  after        jsonb,
  reason       text,
  created_at   timestamptz  not null default now()
);
create index if not exists loyalty_audit_logs_entity_idx on loyalty_audit_logs (entity_type, entity_id);
create index if not exists loyalty_audit_logs_created_idx on loyalty_audit_logs (created_at desc);

-- Typed config store distinguishing real confirmed business decisions from
-- placeholder defaults. is_confirmed=false rows below are the loyalty doc's
-- "still open" items — surfaced as data, not silently assumed as code.
create table if not exists loyalty_system_configuration (
  key          text         primary key,
  value        jsonb        not null,
  value_type   text         not null check (value_type in ('string', 'number', 'boolean', 'json')),
  is_confirmed boolean      not null default false,
  description  text,
  updated_at   timestamptz  not null default now()
);
insert into loyalty_system_configuration (key, value, value_type, is_confirmed, description) values
  ('earn_rate_divisor', '100', 'number', true, 'Rs spent per 1 point earned on service billing (floor division)'),
  ('point_expiry_months', '24', 'number', true, 'Months from issuance until a points lot expires, lot-level'),
  ('tier_qualification_window_months', '12', 'number', true, 'Rolling months from today used for tier threshold comparison (not a fixed calendar year)'),
  ('redemption_point_value_rupees', '1', 'number', true, 'Rupees redeemed per 1 point, no minimum floor'),
  ('rounding_policy', '"floor"', 'string', false, 'Floor, never round up -- stated safe default, not independently confirmed by the business beyond "this is fine for now"'),
  ('max_redemptions_per_week', 'null', 'number', false, 'Proposed cap of 2 redemption items per week -- explicitly deferred, not enforced anywhere'),
  ('unmatched_department_fallback_strategy', '"single_hardcoded_per_branch"', 'string', false, 'Department/category defaulting for TopServ records with no department field -- a placeholder, not derived from real data'),
  ('tier_crossing_multiplier_rule', '"existing_tier_at_transaction_time"', 'string', false, 'Which tier''s multiplier applies to a tier-crossing transaction -- implemented one way, flagged as worth revisiting')
on conflict (key) do nothing;

-- New loyalty admin roles, additive to the existing admins_role_check/
-- admins_role_scope_consistency pattern. Mirrors the loyalty doc's RBAC:
-- loyalty_super_admin/loyalty_view_only are company-wide (full/read-only);
-- loyalty_sales_counter/loyalty_utrust/loyalty_insurance are narrow
-- award-only roles (server-side confined to their own fixed flat-point
-- categories once the award pages exist); loyalty_branch_operator reuses
-- this table's existing `branch` column exactly like bp_manager does, so
-- branch scoping is re-derived from the admin's own identity server-side,
-- never trusted from client input.
alter table admins drop constraint if exists admins_role_check;
alter table admins add constraint admins_role_check
  check (role in ('hq', 'branch', 'regional', 'vp_service', 'ceo', 'accounts', 'hq_viewer', 'bp_manager', 'bp_ho', 'ce', 'kl_cluster', 'ce_head', 'ce_agent', 'automation', 'loyalty_super_admin', 'loyalty_view_only', 'loyalty_sales_counter', 'loyalty_utrust', 'loyalty_insurance', 'loyalty_branch_operator'));
alter table admins drop constraint if exists admins_role_scope_consistency;
alter table admins add constraint admins_role_scope_consistency check (
  (role = 'branch'                 and branch is not null and region is null) or
  (role = 'hq'                     and branch is null     and region is null) or
  (role = 'regional'               and branch is null     and region in ('North', 'Central', 'South')) or
  (role = 'vp_service'             and branch is null     and region is null) or
  (role = 'ceo'                    and branch is null     and region is null) or
  (role = 'accounts'               and branch is null     and region is null) or
  (role = 'hq_viewer'              and branch is null     and region is null) or
  (role = 'bp_manager'             and branch is not null and region is null) or
  (role = 'bp_ho'                  and branch is null     and region is null) or
  (role = 'ce'                     and branch is null     and region is null) or
  (role = 'kl_cluster'             and branch is null     and region is null) or
  (role = 'ce_head'                and branch is null     and region is null) or
  (role = 'ce_agent'               and branch is null     and region is null) or
  (role = 'automation'             and branch is null     and region is null) or
  (role = 'loyalty_super_admin'    and branch is null     and region is null) or
  (role = 'loyalty_view_only'      and branch is null     and region is null) or
  (role = 'loyalty_sales_counter'  and branch is null     and region is null) or
  (role = 'loyalty_utrust'         and branch is null     and region is null) or
  (role = 'loyalty_insurance'      and branch is null     and region is null) or
  (role = 'loyalty_branch_operator' and branch is not null and region is null)
);

-- BillDesk bill sync (2026-12-15, at the user's request) — bill-level data
-- pulled from BillDesk, a separate live app (its own Supabase project,
-- ixbbsccnwumfplcjmtrj) where staff upload every bill PDF as it's raised.
-- This gives same-day visibility ahead of the CTDMS/BA Tool pipeline, which
-- lags a day or more (confirmed: job card GSJ26-15767 appeared in BillDesk
-- the same day it was billed, a day before it would reach raw_upload_rows).
--
-- One row per BillDesk bill, keyed by BillDesk's own bill id — the sync is a
-- manual/on-demand pull (no cron yet) that upserts only new/changed bills.
-- The PDF itself is never copied here: BillDesk retains it permanently in
-- its own Storage, so we only keep a path back to it for traceability.
--
-- branch_code is resolved on BillDesk's side via
-- uploaded_by -> profiles.branch_id -> branches.code, and is null for
-- "branchless" accounts (super_admin / legacy / test) — never defaulted to
-- a guess. job_card_reference is NOT globally unique across branches (the
-- same sequence number recurs independently per branch) and, for the
-- Accessories invoice template, is a bare numeric Repair Order number on a
-- completely separate numbering scheme from the GSJ/BPJ-prefixed service
-- and body-paint job cards — any join to raw_upload_rows must be scoped by
-- (branch_code, job_card_reference) at minimum, never job_card_reference
-- alone, and never across document_type.
--
-- labour_amount/parts_amount/total_amount come from our own PDF parse
-- (see lib/pdf/billdesk-extract.ts) of the "Charges" block (or "Parts
-- Total"/"Labour Total" for the Accessories template); total_amount_paise
-- is carried straight from BillDesk's own bills.amount_paise, unparsed, as
-- an independent cross-check against our parsed total. parse_status
-- defaults to 'needs_review' — a row only becomes 'ok' once the parser
-- actually confirms it found the expected block; nothing is ever silently
-- defaulted to 0 or guessed.
create table if not exists billdesk_bills (
  billdesk_bill_id    uuid        primary key,          -- BillDesk's bills.id; our de-dup/idempotency key
  billdesk_upload_id   uuid        not null,             -- BillDesk's uploads.id (the source PDF this bill came from)
  branch_code          text,                             -- null = branchless BillDesk account, not an error
  job_card_reference   text,                             -- raw, as BillDesk stored it; null for AMC/Smiles (no job-card field on that doc type)
  invoice_reference    text,
  invoice_date         date,
  customer_name        text,
  vehicle_no           text,                             -- BillDesk's vehicle_no_display, kept as-is (not re-normalized)
  vin                  text,
  document_type        text        not null
                        -- 'parts_counter_sale' added 2026-12-16: a wholesale
                        -- parts sale to another dealer/garage, no job card at
                        -- all — see extract.ts's classifyDocumentType.
                        check (document_type in ('service', 'accessories', 'amc', 'body_paint', 'parts_counter_sale', 'unknown')),
  labour_amount        numeric,                          -- parsed from the bill PDF; null if not parsed
  parts_amount         numeric,                          -- parsed from the bill PDF; null if not parsed
  total_amount         numeric,                          -- parsed Labour+Parts total from the PDF's own "Total"/"G.Total" line
  total_amount_paise   bigint,                            -- BillDesk's own bills.amount_paise, unparsed, for cross-checking the parse
  parse_status         text        not null default 'needs_review'
                        check (parse_status in ('ok', 'needs_review')),
  parse_notes          text,                             -- why it needed review, e.g. "no Charges block found"
  source_pdf_storage_path text     not null,              -- BillDesk's uploads.storage_path (bills bucket, ixbbsccnwumfplcjmtrj) — traceability only, PDF is not copied here
  synced_at            timestamptz not null              -- when our sync pulled/parsed this row
);
create index if not exists idx_billdesk_bills_branch_invoice_date
  on billdesk_bills (branch_code, invoice_date);
create index if not exists idx_billdesk_bills_branch_job_card
  on billdesk_bills (branch_code, job_card_reference);
create index if not exists idx_billdesk_bills_parse_status
  on billdesk_bills (parse_status);
