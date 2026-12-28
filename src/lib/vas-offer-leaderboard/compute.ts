import { pool } from "../db";

/**
 * "Santa's Jackpot" staff-incentive leaderboard — ₹500/treatment for Ceramic
 * Coating and Gloss Body Coating, 2026-12-05 through 2026-12-31. Ranks
 * Service Advisors company-wide by how many of these two treatments they've
 * sold, so branch staff get a sense of competition.
 *
 * Ceramic Coating job codes (vas-price-list.ts): 99TGSA06 (base), 99TGSA07
 * (+1 booster), 99TGSA02 (+2 boosters), 99TGSA03 (Lexus). Deliberately
 * excludes 99TGSA2E/99TGSA2F ("Ceramic Panel Front Door") — a different
 * repair item, not this treatment. Gloss Body Coating: 99TGSA04 only.
 *
 * Labour Sales rows carry no SA name of their own — Close Service Advisor
 * Name comes from joining to Service Info (service_info/service_info_bp) by
 * RO, same normalized-RO join (dashes stripped, uppercased) already used in
 * close-sa-analytics/compute.ts and raw-upload-rows/store.ts's
 * loadRoCloseSaPairs. Rows with no SA match are excluded outright, never
 * shown as a placeholder row.
 */

const CERAMIC_CODES = ["99TGSA06", "99TGSA07", "99TGSA02", "99TGSA03"];
const GLOSS_CODES = ["99TGSA04"];

export const OFFER_START_DATE = "2026-12-05";
export const OFFER_END_DATE = "2026-12-31";

export type OfferLeaderboardRow = {
  rank: number;
  saName: string;
  branch: string;
  ceramicCount: number;
  glossCount: number;
  totalCount: number;
};

function normalizeRo(value: string): string {
  return value.trim().replace(/-/g, "").toUpperCase();
}

function normalizeSaName(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Two-phase instead of one big join: the offer's job codes/date window make
 * the labour side tiny (a handful of rows company-wide so far), but
 * service_info/service_info_bp together are ~1M rows with no index on a
 * normalized (dash-stripped) Job Order No — a single unscoped join across
 * all branches' full history timed out in testing (>60s). The existing
 * raw_upload_rows_service_info_joborder_idx index is (branch, raw "Job
 * Order No") and partial on report_type='service_info', so phase 2 looks up
 * the small RO list directly (exact string match, already-undashed on both
 * sides — service_info's own Job Order No values are stored undashed)
 * instead of normalizing inside the query. The two report types are queried
 * separately on purpose: `report_type in (...)` can't use that partial index
 * and took 20s+. The lateral join matters too — a flat `= any(ros)` across
 * all branches makes the planner drop the index and time out (2026-12-28).
 */
export async function getOfferLeaderboard(): Promise<OfferLeaderboardRow[]> {
  const { rows: labourRows } = await pool.query<{ branch: string; ro: string; job_code: string }>(
    `select branch, row_data->>'Job No.' as ro, row_data->>'Job Code' as job_code
     from raw_upload_rows
     where report_type = 'labour_sales'
       and date >= $1 and date <= $2
       and row_data->>'Job Code' = any($3::text[])`,
    [OFFER_START_DATE, OFFER_END_DATE, [...CERAMIC_CODES, ...GLOSS_CODES]],
  );
  if (labourRows.length === 0) return [];

  const rosByBranch = new Map<string, Set<string>>();
  for (const row of labourRows) {
    const ro = normalizeRo(row.ro);
    if (!ro) continue;
    if (!rosByBranch.has(row.branch)) rosByBranch.set(row.branch, new Set());
    rosByBranch.get(row.branch)!.add(ro);
  }

  const saByBranchRo = new Map<string, string>(); // `${branch}|${ro}` -> normalized SA name, latest upload wins
  const addMatches = (rows: { branch: string; ro: string; sa_name: string }[]) => {
    for (const row of rows) {
      const saName = normalizeSaName(row.sa_name);
      if (saName) saByBranchRo.set(`${row.branch}|${row.ro}`, saName);
    }
  };

  const keys = [...rosByBranch].flatMap(([branch, roSet]) => [...roSet].map((ro) => ({ branch, ro })));
  const serviceInfo = await pool.query<{ branch: string; ro: string; sa_name: string }>(
    `select k.branch, k.ro, s.sa_name
     from unnest($1::text[], $2::text[]) as k(branch, ro)
     cross join lateral (
       select r.row_data->>'Close Service Advisor Name' as sa_name, r.date, r.id
       from raw_upload_rows r
       where r.report_type = 'service_info' and r.branch = k.branch and r.row_data->>'Job Order No' = k.ro
     ) s
     order by s.date, s.id`,
    [keys.map((k) => k.branch), keys.map((k) => k.ro)],
  );
  addMatches(serviceInfo.rows);

  // Body & Paint ROs — no Job Order No index, but few enough rows per branch
  // to scan, and only for the ROs General Service didn't already resolve.
  const unresolved = keys.filter((k) => !saByBranchRo.has(`${k.branch}|${k.ro}`));
  if (unresolved.length > 0) {
    const serviceInfoBp = await pool.query<{ branch: string; ro: string; sa_name: string }>(
      `select branch, row_data->>'Job Order No' as ro, row_data->>'Close Service Advisor Name' as sa_name
       from raw_upload_rows
       where report_type = 'service_info_bp'
         and branch = any($1::text[])
         and row_data->>'Job Order No' = any($2::text[])
       order by date, id`,
      [[...new Set(unresolved.map((k) => k.branch))], unresolved.map((k) => k.ro)],
    );
    addMatches(serviceInfoBp.rows);
  }

  const counts = new Map<string, { saName: string; branch: string; ceramicCount: number; glossCount: number }>();
  for (const row of labourRows) {
    const ro = normalizeRo(row.ro);
    const saName = saByBranchRo.get(`${row.branch}|${ro}`);
    if (!saName) continue;
    const key = `${row.branch}|${saName}`;
    const entry = counts.get(key) ?? { saName, branch: row.branch, ceramicCount: 0, glossCount: 0 };
    if (CERAMIC_CODES.includes(row.job_code)) entry.ceramicCount++;
    else if (GLOSS_CODES.includes(row.job_code)) entry.glossCount++;
    counts.set(key, entry);
  }

  return [...counts.values()]
    .map((c) => ({ ...c, totalCount: c.ceramicCount + c.glossCount }))
    .sort((a, b) => b.totalCount - a.totalCount || a.saName.localeCompare(b.saName) || a.branch.localeCompare(b.branch))
    .map((c, i) => ({ rank: i + 1, ...c }));
}

/** Latest labour-sales date on file within the offer window — how current
 * the leaderboard is, since it only moves when a branch's report is uploaded. */
export async function getOfferDataThrough(): Promise<string | null> {
  const { rows } = await pool.query<{ through: string | null }>(
    `select max(date)::text as through from raw_upload_rows
     where report_type = 'labour_sales' and date >= $1 and date <= $2`,
    [OFFER_START_DATE, OFFER_END_DATE],
  );
  return rows[0]?.through ?? null;
}
