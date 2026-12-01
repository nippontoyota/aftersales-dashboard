import "./load-env.mjs";
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true, ca: process.env.DATABASE_CA_CERT },
});

await pool.query(`
  -- 3C/BP Referrals feature-parity, phase 2 (2026-12-01, at the user's
  -- request): branch transfer, a "Lost"/"Self arrived" close-out, and a
  -- wider per-action activity log, mirroring bp_referral_transfers/
  -- bp_referral_activity. See src/lib/inactive-referrals/store.ts.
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
  -- bp_referral_activity.activity_type — call_status (not_connected/
  -- connected) stays as the coarse bucket its own check constraint already
  -- allows; activity_type is what actually distinguishes an appointment set
  -- from a reschedule from an RO entry, etc. Null on every row logged before
  -- this migration; the UI falls back to call_status's own label for those.
  alter table inactive_referral_calls add column if not exists activity_type text;
  alter table inactive_referral_calls drop constraint if exists inactive_referral_calls_activity_type_check;
  alter table inactive_referral_calls add constraint inactive_referral_calls_activity_type_check
    check (activity_type is null or activity_type in (
      'not_connected', 'connected', 'appointment_set', 'rescheduled', 'ro_entered',
      'already_visited', 'lost', 'self_arrived', 'details_filled', 'reg_no_corrected', 'transferred'
    ));
`);

console.log("3C Referrals phase 2 schema (transfers, lost/self_arrived, activity_type) applied.");
await pool.end();
