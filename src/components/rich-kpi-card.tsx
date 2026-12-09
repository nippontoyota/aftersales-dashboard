import type { ReactNode } from "react";
import { achievementRatio, achievementTone, type AchievementTone } from "@/lib/aggregate";
import { formatNumber } from "@/lib/format";
import type { Pace } from "@/lib/pace";
import { Sparkline } from "./sparkline";

const TONE_BAR: Record<AchievementTone, string> = {
  good: "bg-good-solid",
  warn: "bg-warn-solid",
  critical: "bg-bad-solid",
  neutral: "bg-surface-3",
};
const TONE_TEXT: Record<AchievementTone, string> = {
  good: "text-good",
  warn: "text-warn",
  critical: "text-bad",
  neutral: "text-fg-faint",
};
const STATUS_CHIP: Record<AchievementTone, { text: string; cls: string } | null> = {
  good: { text: "On track", cls: "bg-good-soft text-good" },
  warn: { text: "Behind pace", cls: "bg-warn-soft text-warn" },
  critical: { text: "Behind pace", cls: "bg-bad-soft text-bad" },
  neutral: null,
};

export type TrendInfo = { pct: number; title: string };

/** A small "▲6%"/"▼3%" growth chip — up is always green here since every
 * caller so far is a revenue-ish metric where more is better. Kept as its
 * own exported piece (not baked into RichKpiCard's render only) so
 * vp-paired-kpi-card.tsx's non-RichKpiCard layout can reuse the exact same
 * chip for its two stacked values. */
export function TrendChip({ trend }: { trend: TrendInfo }) {
  const up = trend.pct >= 0;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold ${up ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}
      title={trend.title}
    >
      {up ? "▲" : "▼"}
      {Math.abs(Math.round(trend.pct))}%
    </span>
  );
}

// Per-card identity: a soft chip behind the icon + a hairline accent along
// the card's top edge. Decorative, not a status signal — status lives in the
// tone-coloured bar and %.
export const KPI_CARD_ACCENT: Record<string, { chip: string; edge: string }> = {
  red: { chip: "bg-accent-soft text-accent-text", edge: "bg-accent" },
  blue: { chip: "bg-info-soft text-info", edge: "bg-info-solid" },
  amber: { chip: "bg-warn-soft text-warn", edge: "bg-warn-solid" },
  emerald: { chip: "bg-good-soft text-good", edge: "bg-good-solid" },
  violet: { chip: "bg-violet-soft text-violet", edge: "bg-violet" },
  indigo: { chip: "bg-indigo-soft text-indigo", edge: "bg-indigo" },
  teal: { chip: "bg-teal-soft text-teal", edge: "bg-teal" },
};

/** Icon + value + "vs Target" bar — the mockup's KPI-card format, built from
 * real achievement ratios (no "vs Last Month" trend: that needs a prior
 * calendar month of real uploads, which doesn't exist yet — omitted rather
 * than fabricated).
 *
 * `pace`/`sparklineValues` are both optional and independent: a card with a
 * target shows Gap + Run rate/Required rate under the bar (pace only); a
 * card with no target shows a sparkline + plain run rate instead, since
 * there's no "required" pace without something to require it toward. */
export function RichKpiCard({
  icon,
  color,
  label,
  visualLabel,
  value,
  sub,
  actual,
  target,
  hasPreviousUpload,
  pace,
  paceTone,
  sparklineValues,
  formatPaceValue = formatNumber,
  showSparkline = true,
  extra,
  compact = false,
  trend,
}: {
  icon: React.ReactNode;
  color: keyof typeof KPI_CARD_ACCENT;
  label: string;
  /** Styled version of `label` for the visible card (e.g. the TGLOSS
   * red-T/black-GLOSS treatment) — `label` itself stays plain text and keeps
   * driving the title-attribute tooltip, which can't render JSX. Defaults to
   * `label` when omitted. */
  visualLabel?: ReactNode;
  value: string;
  sub?: string;
  /** Omit both to show a plain card with no target bar (e.g. GUS RO MTD, which has no confirmed target). */
  actual?: number | null;
  target?: number | null;
  /** Whether there's a previous upload to compare against — shown as a footer note. Omit to skip the footer entirely. */
  hasPreviousUpload?: boolean;
  /** Run-rate/required-rate/gap for this metric — see lib/pace.ts. Only rendered when `actual`/`target` are also provided. */
  pace?: Pace;
  /** Pace-vs-expected-progress tone (lib/pace.ts's paceTone) — when given, this drives the bar colour and the "On track"/"Behind pace" chip instead of the plain full-month achievementTone, so status reads consistently with the heatmap/region cards/insights. Omit to keep the old full-month-ratio colouring (e.g. the main Dashboard's cards, which don't use pace-based status). */
  paceTone?: AchievementTone;
  /** Day-by-day actual values for the month, for the sparkline — only shown when there's no target bar taking that space instead. */
  sparklineValues?: (number | null)[];
  /** How to format pace figures (Rs vs plain count) — defaults to the same formatter as the headline value. */
  formatPaceValue?: (v: number | null) => string;
  /** Off to drop the drawn chart line while keeping the "Run rate X/day" text — for a branch admin's numbers-only dashboard, where the line itself is exactly the kind of chart they asked not to see, but the run rate figure is still a plain number worth keeping. */
  showSparkline?: boolean;
  /** Anything else this specific card needs in the space between the value/icon row and the footer — e.g. the Incentive Slab Achievement rings on the Total Revenue Stream card. Renders instead of the target-bar/sparkline/sub block, not alongside it — a card only has room for one. */
  extra?: React.ReactNode;
  /** Tighter padding/icon/type scale for a dense hero row (e.g. /vp's Executive Overview) — same information, smaller footprint. Defaults to the original size everywhere else. */
  compact?: boolean;
  /** A small "vs last upload" growth chip next to the value — see TrendChip below. Omit for no chip (every existing caller). */
  trend?: TrendInfo | null;
}) {
  const hasTarget = actual !== undefined && target !== undefined;
  const ratio = hasTarget ? achievementRatio(actual, target) : null;
  const tone = paceTone ?? achievementTone(ratio);
  const statusChip = paceTone ? STATUS_CHIP[paceTone] : null;
  const widthPct = ratio === null ? 0 : Math.min(100, Math.max(0, ratio * 100));
  const accent = KPI_CARD_ACCENT[color] ?? KPI_CARD_ACCENT.indigo;

  const tooltip = hasTarget
    ? `${label}: ${formatNumber(actual)} of ${formatNumber(target)} target${hasPreviousUpload === false ? " · first upload" : ""}`
    : `${label}: ${value}${sub ? ` (${sub})` : ""}${hasPreviousUpload === false ? " · first upload" : ""}`;

  return (
    <div
      className={`group relative flex h-full flex-col justify-between overflow-hidden rounded-lg border border-border bg-surface shadow-card transition-shadow duration-150 hover:shadow-card-hover ${compact ? "p-3" : "p-4"}`}
      title={tooltip}
    >
      <span className={`absolute inset-x-0 top-0 h-0.5 ${accent.edge}`} aria-hidden="true" />

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-medium tracking-[0.01em] text-fg-subtle">{visualLabel ?? label}</div>
          <div className="mt-1 flex items-center gap-1.5">
            <span className={`tracking-tight tabular-nums text-fg ${compact ? "text-xl font-bold" : "text-2xl font-semibold"}`}>{value}</span>
            {trend ? <TrendChip trend={trend} /> : null}
          </div>
        </div>
        <div
          className={`flex shrink-0 items-center justify-center rounded-lg ${accent.chip} ${compact ? "h-7 w-7 [&_svg]:h-3.5 [&_svg]:w-3.5" : "h-9 w-9"}`}
        >
          {icon}
        </div>
      </div>

      {extra ? (
        <div className={`flex flex-1 items-center justify-center ${compact ? "mt-1.5" : "mt-2"}`}>{extra}</div>
      ) : hasTarget ? (
        <div className={compact ? "mt-2" : "mt-3.5"}>
          <div className={`w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-inset ring-border-subtle ${compact ? "h-1.5" : "h-2"}`}>
            <div
              className={`h-full rounded-full ${TONE_BAR[tone]} transition-[width] duration-500 ease-out`}
              style={{ width: `${widthPct}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <span className={`text-[11px] font-semibold tabular-nums ${TONE_TEXT[tone]}`}>
              {ratio === null ? "no target set" : `${Math.round(ratio * 100)}% of target`}
            </span>
            {statusChip ? (
              <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${statusChip.cls}`}>{statusChip.text}</span>
            ) : null}
          </div>
          {pace ? (
            <div className="mt-2 space-y-0.5 text-[10px] text-fg-faint">
              {pace.gap !== null && pace.gap > 0 ? (
                <div title={`Gap to target: ${formatPaceValue(pace.gap)}`}>
                  Gap <span className="font-medium text-fg-muted">{formatPaceValue(pace.gap)}</span>
                  {pace.requiredRatePerDay !== null ? (
                    <>
                      {" · Required "}
                      <span className="font-medium text-fg-muted">{formatPaceValue(pace.requiredRatePerDay)}/day</span>
                    </>
                  ) : null}
                </div>
              ) : pace.gap !== null ? (
                <div className="font-medium text-good">Target already met</div>
              ) : null}
              {pace.runRatePerDay !== null ? (
                <div title={`Current run rate: ${formatPaceValue(pace.runRatePerDay)} per day`}>
                  Run rate <span className="font-medium text-fg-muted">{formatPaceValue(pace.runRatePerDay)}/day</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (showSparkline && sparklineValues && sparklineValues.filter((v) => v !== null).length >= 2) ||
        (pace?.runRatePerDay !== null && pace?.runRatePerDay !== undefined) ? (
        <div className={compact ? "mt-2" : "mt-3"}>
          {sub ? <div className="text-[11px] font-medium text-fg-faint">{sub}</div> : null}
          {showSparkline && sparklineValues && sparklineValues.filter((v) => v !== null).length >= 2 ? (
            <Sparkline values={sparklineValues} color={tone === "neutral" ? "#94a3b8" : undefined} />
          ) : null}
          {pace?.runRatePerDay !== null && pace?.runRatePerDay !== undefined ? (
            <div className={sub || showSparkline ? "mt-1 text-[10px] text-fg-faint" : "text-[10px] text-fg-faint"}>
              Run rate <span className="font-medium text-fg-muted">{formatPaceValue(pace.runRatePerDay)}/day</span>
            </div>
          ) : null}
        </div>
      ) : sub ? (
        <div className={`text-[11px] text-fg-faint ${compact ? "mt-2" : "mt-3"}`}>{sub}</div>
      ) : null}

      {hasPreviousUpload !== undefined ? (
        <div className="pt-2.5 text-[10px] text-fg-faint">{hasPreviousUpload ? "vs last upload" : "first upload"}</div>
      ) : null}
    </div>
  );
}
