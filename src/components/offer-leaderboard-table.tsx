"use client";

import { useState } from "react";
import { REGIONS, type RegionName } from "@/lib/regions";
import { control } from "@/lib/ui";
import type { OfferLeaderboardRow } from "@/lib/vas-offer-leaderboard/compute";

const ALL = "All";

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Santa's Jackpot leaderboard, shared by the once-a-day branch popup and the
 * /offer-leaderboard page. Opens on the viewer's own branch (all branches for
 * HQ); `rank` is always the company-wide position, whatever the filter. */
export function OfferLeaderboardTable({
  rows,
  branches,
  viewerBranch: accountBranch,
  dataThrough,
  showDownload = false,
}: {
  rows: OfferLeaderboardRow[];
  branches: string[];
  /** null for HQ-side viewers, who have no branch of their own. */
  viewerBranch: string | null;
  dataThrough: string | null;
  /** Excel download of whichever branch is picked — full page only. */
  showDownload?: boolean;
}) {
  // CO01C/CO01D have logins but aren't listed branches — they get All.
  const viewerBranch = accountBranch && branches.includes(accountBranch) ? accountBranch : null;
  const [branch, setBranch] = useState(viewerBranch ?? ALL);

  const shown = branch === ALL ? rows : rows.filter((row) => row.branch === branch);
  const totals = shown.reduce(
    (acc, row) => ({ ceramic: acc.ceramic + row.ceramicCount, gloss: acc.gloss + row.glossCount, total: acc.total + row.totalCount }),
    { ceramic: 0, gloss: 0, total: 0 },
  );
  const tiles = [
    { label: "Advisors", value: shown.length },
    { label: "Ceramic", value: totals.ceramic },
    { label: "Gloss", value: totals.gloss },
    { label: "Total", value: totals.total },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} className={`${control} px-2`}>
          <option value={ALL}>All branches</option>
          {(Object.keys(REGIONS) as RegionName[]).map((region) => (
            <optgroup key={region} label={region}>
              {REGIONS[region]
                .filter((code) => branches.includes(code))
                .map((code) => (
                  <option key={code} value={code}>
                    {code === viewerBranch ? `${code} (my branch)` : code}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {viewerBranch ? (
          <button
            type="button"
            onClick={() => setBranch(branch === ALL ? viewerBranch : ALL)}
            className="h-8 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {branch === ALL ? "Show my branch" : "Show all branches"}
          </button>
        ) : null}
        <span className="text-xs text-fg-subtle">
          {dataThrough ? `Labour sales uploaded up to ${formatDay(dataThrough)}` : "No labour sales uploaded yet"}
        </span>
        {showDownload && shown.length > 0 ? (
          <a
            href={`/api/offer-leaderboard/export${branch === ALL ? "" : `?branch=${branch}`}`}
            className="ml-auto inline-flex h-8 items-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Download Excel
          </a>
        ) : null}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border border-border bg-surface-2 px-3 py-2">
            <dt className="truncate text-xs text-fg-subtle">{tile.label}</dt>
            <dd className="text-xl font-semibold tabular-nums text-fg">{tile.value}</dd>
          </div>
        ))}
      </dl>

      {shown.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border-strong p-6 text-center text-sm text-fg-muted">
          {branch === ALL ? "No conversions recorded yet." : `No conversions recorded for ${branch} yet.`}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-surface-2 text-xs text-fg-subtle">
              <tr>
                <th className="px-1 py-2.5 sm:px-3 font-medium">#</th>
                <th className="px-1 py-2.5 sm:px-3 font-medium">Advisor</th>
                <th className="px-1 py-2.5 sm:px-3 font-medium">Branch</th>
                <th className="px-1 py-2.5 sm:px-3 text-right font-medium">Ceramic</th>
                <th className="px-1 py-2.5 sm:px-3 text-right font-medium">Gloss</th>
                <th className="px-1 py-2.5 sm:px-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {shown.map((row) => (
                <tr
                  key={`${row.branch}-${row.saName}`}
                  className={branch === ALL && row.branch === viewerBranch ? "bg-accent-soft font-semibold text-accent-text" : "text-fg"}
                >
                  <td className="px-1 py-2.5 sm:px-3 tabular-nums">{row.rank}</td>
                  <td className="px-1 py-2.5 sm:px-3">{row.saName}</td>
                  <td className="px-1 py-2.5 sm:px-3">{row.branch}</td>
                  <td className="px-1 py-2.5 sm:px-3 text-right tabular-nums">{row.ceramicCount}</td>
                  <td className="px-1 py-2.5 sm:px-3 text-right tabular-nums">{row.glossCount}</td>
                  <td className="px-1 py-2.5 sm:px-3 text-right font-semibold tabular-nums">{row.totalCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-fg-subtle">Rank is the company-wide position across all branches.</p>
    </div>
  );
}
