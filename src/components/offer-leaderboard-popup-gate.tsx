"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getOfferLeaderboardAction, type OfferLeaderboardResult } from "@/app/dashboard/offer-leaderboard-actions";
import { OfferLeaderboardTable } from "./offer-leaderboard-table";

/**
 * "Santa's Jackpot" staff-incentive popup (₹500/treatment, Ceramic Coating +
 * Gloss Body Coating, 2026-12-05 through 2026-12-31) — branch accounts only,
 * shown once per calendar day, same localStorage-gating idiom as
 * HolidayMergePopupGate. Shows the campaign banner beside the leaderboard of
 * Service Advisors by treatments sold (own branch first, any branch on
 * request); /offer-leaderboard is the same table, re-openable any time.
 * Mounted unconditionally in AppShell; harmless no-op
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

  return result ? <OfferLeaderboardDialog result={result} onClose={() => setResult(null)} /> : null;
}

export function OfferLeaderboardDialog({ result, onClose }: { result: OfferLeaderboardResult; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="offer-leaderboard-title">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
        {/* Below lg the banner and table scroll together; from lg they sit
         * side by side, so the banner never squeezes the table. */}
        <div className="min-h-0 flex-1 overflow-y-auto lg:flex lg:overflow-hidden">
          <div className="flex shrink-0 justify-center bg-surface-2 lg:w-[38%] lg:items-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- static promo asset, no optimization needed for a one-off campaign banner */}
            <img
              src="/promotions/dec2026-ceramic-gloss-incentive.jpg"
              alt="Earn Awesome Incentive — Santa's Jackpot: ₹500 per Ceramic Coating or Gloss Body Coating treatment, offer valid till 31st Dec '26"
              className="max-h-[38vh] w-auto max-w-full object-contain lg:max-h-full"
            />
          </div>
          <div className="min-w-0 flex-1 p-4 sm:p-5 lg:overflow-y-auto">
            <h2 id="offer-leaderboard-title" className="text-lg font-semibold text-fg">Who&apos;s leading right now</h2>
            <p className="mb-4 mt-0.5 text-sm text-fg-muted">Ceramic Coating + Gloss Body Coating conversions since 5 Dec.</p>
            <OfferLeaderboardTable
              rows={result.rows}
              branches={result.branches}
              viewerBranch={result.viewerBranch}
              dataThrough={result.dataThrough}
            />
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border-subtle p-3">
          <span className="mr-auto text-xs text-fg-subtle">Reopen any time from Offer Leaderboard in the menu.</span>
          <Link
            href="/offer-leaderboard"
            onClick={onClose}
            className="rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-surface-2"
          >
            Open full page
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
