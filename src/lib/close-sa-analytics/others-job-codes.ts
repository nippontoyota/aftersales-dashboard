import { pool } from "../db";
import { normalizeCloseSaName, normalizeRo } from "./compute";

/**
 * CO01A-only ask (2026-12-04): a count, per GS Close SA, of two specific
 * generic/catch-all Job Codes — 47299 "OTHERS - BRAKE SHOE-DRUM" and 42099
 * "OTHERS - TIRE-WHEEL" (both confirmed against real Labour Sales/Service
 * Info data that day). Same live-query shape as repeat-jobs.ts's Same Car
 * Same Work Repeat (not part of close_sa_analytics_daily's additive daily
 * columns — cheap enough to query straight off raw_upload_rows for one
 * branch/period at a time, and needs no backfill since nothing is
 * pre-aggregated). GS (service_info) only, at the user's request — BP
 * (service_info_bp) rows are deliberately excluded.
 */
export const OTHERS_JOB_CODES: Record<string, string> = {
  "47299": "Brake Shoe-Drum",
  "42099": "Tire-Wheel",
};

export type OthersJobCodeHit = {
  branch: string;
  closeSa: string;
  ro: string;
  jobCode: string;
};

/** Every GS Service Info row at `branch` in [fromDate, toDate] whose Job Code
 * is one of OTHERS_JOB_CODES. */
export async function findOthersJobCodeHits(branch: string, fromDate: string, toDate: string): Promise<OthersJobCodeHit[]> {
  const codes = Object.keys(OTHERS_JOB_CODES);
  const { rows } = await pool.query<{ close_sa: string; ro: string; job_code: string }>(
    `select row_data->>'Close Service Advisor Name' as close_sa, row_data->>'Job Order No' as ro, row_data->>'Job Code' as job_code
       from raw_upload_rows
       where report_type = 'service_info' and branch = $1 and date >= $2 and date <= $3
         and row_data->>'Job Code' = any($4::text[])`,
    [branch, fromDate, toDate, codes]
  );
  return rows.map((r) => ({ branch, closeSa: normalizeCloseSaName(r.close_sa), ro: normalizeRo(r.ro), jobCode: r.job_code }));
}

/** Distinct ROs per (branch, Close SA, Job Code) — a repeat line on the same
 * RO counts once, same convention as brakeSkimmingCount/pmRoCount elsewhere
 * in this module. Keyed by `${branch}|${closeSaName}`, never name alone
 * (see repeat-jobs.ts's own doc comment on why). */
export function othersJobCodeCountsBySa(hits: OthersJobCodeHit[]): Map<string, Record<string, number>> {
  const roSetByKeyAndCode = new Map<string, Set<string>>(); // "branch|closeSa|jobCode" -> ROs
  for (const h of hits) {
    if (!h.closeSa || !h.ro) continue;
    const key = `${h.branch}|${h.closeSa}|${h.jobCode}`;
    if (!roSetByKeyAndCode.has(key)) roSetByKeyAndCode.set(key, new Set());
    roSetByKeyAndCode.get(key)!.add(h.ro);
  }

  const result = new Map<string, Record<string, number>>(); // "branch|closeSa" -> { jobCode: count }
  for (const [key, ros] of roSetByKeyAndCode) {
    const [branch, closeSa, jobCode] = key.split("|");
    const saKey = `${branch}|${closeSa}`;
    if (!result.has(saKey)) result.set(saKey, {});
    result.get(saKey)![jobCode] = ros.size;
  }
  return result;
}
