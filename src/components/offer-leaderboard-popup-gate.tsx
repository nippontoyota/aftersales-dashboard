"use client";

import { useEffect, useState } from "react";
import { getOfferLeaderboardAction, type OfferLeaderboardResult } from "@/app/dashboard/offer-leaderboard-actions";

/**
 * "Santa's Jackpot" staff-incentive popup (₹500/treatment, Ceramic Coating +
 * Gloss Body Coating, 2026-12-05 through 2026-12-31) — branch accounts only,
 * shown once per calendar day, same localStorage-gating idiom as
 * HolidayMergePopupGate. Shows the campaign banner plus a company-wide
 * leaderboard of Service Advisors by treatments sold, so branch staff get a
 * sense of competition. Mounted unconditionally in AppShell; harmless no-op
 * for every non-branch role since getOfferLeaderboardAction returns
 * show: false for them.
 */
export function OfferLeaderboardPopupGate() {
  const [result, setResult] = useState<OfferLeaderboardResult | null>(null);

  useEffect(() => {
    getOfferLeaderboardAction()
      .then((res) => {
        if (!res.show) return;
        const today = new Date().toISOString().slice(0, 10);
        const key = `offer_leaderboard_seen:${today}`;
        let seen: string | null = null;
        try {
          seen = localStorage.getItem(key);
        } catch {
          // Private window / blocked storage — show it rather than crash.
        }
        if (seen === "1") return;
        setResult(res);
        try {
          localStorage.setItem(key, "1");
        } catch {
          // ignore — see above
        }
      })
      .catch(() => {
        // Network hiccup — say nothing rather than block the page on it.
      });
  }, []);

  if (!result) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- static promo asset, no optimization needed for a one-off campaign banner */}
        <img src="/promotions/dec2026-ceramic-gloss-incentive.jpg" alt="Earn Awesome Incentive — Santa's Jackpot: ₹500 per Ceramic Coating or Gloss Body Coating treatment, offer valid till 31st Dec '26" className="w-full shrink-0" />

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <h2 className="text-sm font-semibold text-fg">Who&apos;s leading right now</h2>
          <p className="mt-0.5 text-xs text-fg-muted">Ceramic Coating + Gloss Body Coating conversions, company-wide, since 5 Dec.</p>

          {result.rows.length === 0 ? (
            <p className="mt-3 text-sm text-fg-muted">No conversions recorded yet — be the first on the board.</p>
          ) : (
            <table className="mt-3 w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle text-fg-faint">
                  <th className="py-1.5 pr-2 font-medium">#</th>
                  <th className="py-1.5 pr-2 font-medium">SA</th>
                  <th className="py-1.5 pr-2 font-medium">Branch</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Ceramic</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Gloss</th>
                  <th className="py-1.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => {
                  const isViewerBranch = row.branch === result.viewerBranch;
                  return (
                    <tr
                      key={`${row.branch}-${row.saName}`}
                      className={`border-b border-border-subtle/60 ${isViewerBranch ? "bg-accent-soft font-semibold text-accent-text" : "text-fg"}`}
                    >
                      <td className="py-1.5 pr-2">{row.rank}</td>
                      <td className="py-1.5 pr-2">{row.saName}</td>
                      <td className="py-1.5 pr-2">{row.branch}</td>
                      <td className="py-1.5 pr-2 text-right">{row.ceramicCount}</td>
                      <td className="py-1.5 pr-2 text-right">{row.glossCount}</td>
                      <td className="py-1.5 text-right">{row.totalCount}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-border-subtle p-3">
          <button
            type="button"
            onClick={() => setResult(null)}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
