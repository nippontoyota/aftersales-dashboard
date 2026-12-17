// Reconciles AMC pending milestones against our own service-visit records
// (2026-12-07, at the user's request): the AMC export's own pending/
// completed flag only reflects whether TKM's AMC coupon was marked
// redeemed, not whether the vehicle actually came in. A vehicle can already
// have visited at a mileage past a milestone's KM target without that ever
// being marked in TKM's system (paid separately, logged differently, etc.)
// — in which case there's nothing to remind the customer about for that
// milestone. reconciled_at (set alongside status -> 'completed') tags a
// milestone WE flipped this way, so the UI can tell it apart from one TKM
// itself marked done.
//
// Two tiers, cheapest first:
//
// 1. RECONCILE_AMC_MILESTONES_FAST_SQL — ce_leads.n_mileage is the same
//    "latest known mileage" figure the due-date projection (amcMilestoneDue
//    Date) already relies on, and in the overwhelming majority of real
//    cases it's already the vehicle's highest mileage on record (odometers
//    don't go backward). Joining against it costs nothing beyond what the
//    feature already does elsewhere — no new table scan. Checked against
//    the full history scan below on 2026-12-07: catches 67,722 of 68,892
//    (98.3%) of what the full scan finds, in well under a second.
//
// 2. RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL — catches the remaining
//    ~1.7%: a vehicle whose latest known visit (ce_leads only keeps a
//    rolling N/N1/N2 window) undercounts an older, higher-mileage visit
//    that's since aged out of that window. Needs an actual scan of Service
//    Info history, joined FROM amc_contracts' own ~37k distinct VINs rather
//    than aggregating all ~1M service_info/service_info_bp rows company-
//    wide first (most of which aren't even an AMC vehicle — an earlier cut
//    of this query did that and took minutes instead of ~30s). Confirmed via
//    EXPLAIN ANALYZE (2026-12-07) that Postgres's own cost-based planner,
//    even after ANALYZE, still prefers one sequential pass over ~37k random
//    index probes here — the remaining cost is genuine disk I/O over a
//    multi-million-row table, not a missing index. Worth running at AMC
//    import time (every ~2 weeks) for completeness, not on every page load
//    — see scripts/import-amc.mjs and scripts/reconcile-amc-service-history.mjs.
//
// No "server-only" import here deliberately, same reasoning as parse.ts/
// rules.ts — both the live store (src/lib/amc/store.ts, for an on-demand
// admin re-check) and the plain-Node import/reconcile scripts share this
// query text.
export const RECONCILE_AMC_MILESTONES_FAST_SQL = `
  update amc_pm_milestones m
  set status = 'completed', reconciled_at = now()
  from amc_contracts c
  join ce_leads l on l.vin = c.vin
  where m.amc_contract_id = c.id
    and m.status = 'pending'
    and l.n_mileage is not null
    and m.milestone_km <= l.n_mileage
  returning m.id
`;

// Same idea as the fast tier above, against the per-visit Service Info log
// (2026-12-17, at the user's request) instead of ce_leads: a branch-logged
// "came in" or "went elsewhere" visit at or past a milestone's km is just
// as much evidence the service happened as a DMS-seen mileage is, so it
// should flip the milestone the same way — otherwise a branch's own entry
// would correct the due-date projection (via mergeAmcMileage) while
// leaving that milestone stuck on "pending/overdue", contradicting what
// the branch just recorded. Run alongside the other two tiers — see
// scripts/import-amc.mjs and scripts/reconcile-amc-service-history.mjs.
export const RECONCILE_AMC_MILESTONES_FROM_VISIT_LOG_SQL = `
  update amc_pm_milestones m
  set status = 'completed', reconciled_at = now()
  from amc_contracts c
  join amc_service_visits v on v.amc_contract_id = c.id
  where m.amc_contract_id = c.id
    and m.status = 'pending'
    and v.mileage_km is not null
    and m.milestone_km <= v.mileage_km
  returning m.id
`;

export const RECONCILE_AMC_MILESTONES_FULL_HISTORY_SQL = `
  with amc_vins as (
    select distinct vin from amc_contracts
  ),
  visits as (
    select av.vin,
           replace(coalesce(nullif(r.row_data->>'Mileage Out', ''), nullif(r.row_data->>'Mileage In', '')), ',', '') as mileage_clean
    from amc_vins av
    join raw_upload_rows r
      on r.report_type in ('service_info', 'service_info_bp')
     and upper(trim(r.row_data->>'Vin no')) = av.vin
  ),
  visit_max as (
    -- Mileage Out/In isn't always a clean number (seen "N" in the wild,
    -- presumably a truncated "N/A") — only cast values that are plain
    -- digits, same defensive stance as extractServiceInfoVisits' own
    -- Number.isFinite guard.
    select vin, max(mileage_clean::numeric) as max_mileage
    from visits
    where mileage_clean ~ '^[0-9]+$'
    group by vin
  )
  update amc_pm_milestones m
  set status = 'completed', reconciled_at = now()
  from amc_contracts c
  join visit_max v on v.vin = c.vin
  where m.amc_contract_id = c.id
    and m.status = 'pending'
    and v.max_mileage is not null
    and m.milestone_km <= v.max_mileage
  returning m.id
`;
