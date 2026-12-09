"use client";

import { Fragment, useState } from "react";
import { formatCompactCurrency, formatCompact } from "@/lib/format";
import { VEHICLE_BRANDS, type VehicleBrand } from "@/lib/model-wise/brand";

const BRAND_LABEL: Record<VehicleBrand, string> = { toyota: "Toyota", alliance: "Alliance", lexus: "Lexus" };

// Fixed per-column-type widths, shared across all three brand blocks — each
// brand block's "ROs"/"Parts"/etc. column is otherwise sized to its own
// content, which left Toyota's wider (longer numbers) than Lexus's (mostly
// single/double-digit), making the three blocks visibly uneven column to
// column. A shared width keeps every brand's same-named column identical.
const COL_ROS = "w-14";
const COL_AMOUNT = "w-20";
const COL_PER_CAR = "w-[5.5rem]";
const COL_COUNT = "w-14";
const COL_REVENUE = "w-20";

function perCar(amount: number, ros: number): number | null {
  return ros > 0 ? amount / ros : null;
}

/** The Group figure every section's own branch-wise detail used to bury as
 * the last row of a long scroll — now shown first, with the branch-by-
 * branch table collapsed behind this toggle until asked for (2026-12-09,
 * at the VP's request). One shared row so all three table shapes below
 * (Parts/Labour, TGLOSS, multi-item) open and close the same way. */
function ExpandToggleRow({ colSpan, expanded, onToggle }: { colSpan: number; expanded: boolean; onToggle: () => void }) {
  return (
    <tr className="border-t border-border-subtle">
      <td colSpan={colSpan} className="p-0">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-[11.5px] font-medium text-fg-subtle hover:bg-surface-2/60 hover:text-fg"
        >
          <svg
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M6 3.5l5 4.5-5 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {expanded ? "Hide branch-wise breakdown" : "Show branch-wise breakdown"}
        </button>
      </td>
    </tr>
  );
}

export type PartsLabourRow = {
  branch: string;
  byBrand: Record<VehicleBrand, { ros: number; parts: number; labour: number }>;
};

/** Branch-wise table for one section (Combined / GUS / BP) — Toyota /
 * Alliance / Lexus column groups, each ROs · Parts (Cr) · Labour (Cr) ·
 * Parts/car · Labour/car — same shape as the user's own Branch-wise GUS/BP
 * Excel sheets, branches as rows instead of their side-by-side brand blocks
 * transposed into one sticky-header table. */
export function PartsLabourBrandTable({ title, rows, total }: { title: string; rows: PartsLabourRow[]; total: PartsLabourRow["byBrand"] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="overflow-auto rounded-xl border border-border bg-surface shadow-card">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            <th
              rowSpan={2}
              className="sticky left-0 top-0 z-30 border-b border-r border-border bg-surface py-2 pl-4 pr-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint"
            >
              {title}
            </th>
            {VEHICLE_BRANDS.map((brand) => (
              <th
                key={brand}
                colSpan={5}
                className="sticky top-0 z-20 border-b border-l-2 border-border-strong bg-surface-2/70 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle"
              >
                {BRAND_LABEL[brand]}
              </th>
            ))}
          </tr>
          <tr>
            {VEHICLE_BRANDS.map((brand) => (
              <Fragment key={brand}>
                <th className={`sticky top-[29px] z-20 border-b border-l-2 border-border-strong bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_ROS}`}>
                  ROs
                </th>
                <th className={`sticky top-[29px] z-20 border-b border-border bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_AMOUNT}`}>
                  Parts
                </th>
                <th className={`sticky top-[29px] z-20 border-b border-border bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_AMOUNT}`}>
                  Labour
                </th>
                <th className={`sticky top-[29px] z-20 border-b border-border bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_PER_CAR}`}>
                  Parts/car
                </th>
                <th className={`sticky top-[29px] z-20 border-b border-border bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_PER_CAR}`}>
                  Labour/car
                </th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border bg-accent-soft/50 font-semibold">
            <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-accent-soft/50 py-1.5 pl-4 pr-3 text-fg">Group</td>
            {VEHICLE_BRANDS.map((brand) => {
              const f = total[brand];
              return (
                <Fragment key={brand}>
                  <td className={`whitespace-nowrap border-l-2 border-border-strong px-2 py-1.5 text-right tabular-nums ${COL_ROS}`}>
                    {formatCompact(f.ros)}
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_AMOUNT}`}>
                    {formatCompactCurrency(f.parts)}
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_AMOUNT}`}>
                    {formatCompactCurrency(f.labour)}
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_PER_CAR}`}>
                    {formatCompactCurrency(perCar(f.parts, f.ros))}
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_PER_CAR}`}>
                    {formatCompactCurrency(perCar(f.labour, f.ros))}
                  </td>
                </Fragment>
              );
            })}
          </tr>
          <ExpandToggleRow colSpan={1 + VEHICLE_BRANDS.length * 5} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
          {expanded &&
            rows.map((row) => (
              <tr key={row.branch} className="border-t border-border-subtle hover:bg-surface-2/40">
                <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-surface py-1.5 pl-4 pr-3 font-medium text-fg">{row.branch}</td>
                {VEHICLE_BRANDS.map((brand) => {
                  const f = row.byBrand[brand];
                  return (
                    <Fragment key={brand}>
                      <td className={`whitespace-nowrap border-l-2 border-border-strong px-2 py-1.5 text-right tabular-nums text-fg ${COL_ROS}`}>
                        {formatCompact(f.ros)}
                      </td>
                      <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg ${COL_AMOUNT}`}>
                        {formatCompactCurrency(f.parts)}
                      </td>
                      <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg ${COL_AMOUNT}`}>
                        {formatCompactCurrency(f.labour)}
                      </td>
                      <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg-muted ${COL_PER_CAR}`}>
                        {formatCompactCurrency(perCar(f.parts, f.ros))}
                      </td>
                      <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg-muted ${COL_PER_CAR}`}>
                        {formatCompactCurrency(perCar(f.labour, f.ros))}
                      </td>
                    </Fragment>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

export type TglossRow = { branch: string; byBrand: Record<VehicleBrand, number> };

export function TglossBrandTable({ rows, total }: { rows: TglossRow[]; total: Record<VehicleBrand, number> }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="overflow-auto rounded-xl border border-border bg-surface shadow-card">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            <th className="sticky left-0 top-0 z-30 border-b border-r border-border bg-surface py-2 pl-4 pr-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">
              Branch
            </th>
            {VEHICLE_BRANDS.map((brand) => (
              <th key={brand} className="sticky top-0 z-20 border-b border-l-2 border-border-strong bg-surface py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">
                {BRAND_LABEL[brand]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border bg-accent-soft/50 font-semibold">
            <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-accent-soft/50 py-1.5 pl-4 pr-3 text-fg">Group</td>
            {VEHICLE_BRANDS.map((brand) => (
              <td key={brand} className={`whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums ${COL_AMOUNT}`}>
                {formatCompactCurrency(total[brand])}
              </td>
            ))}
          </tr>
          <ExpandToggleRow colSpan={1 + VEHICLE_BRANDS.length} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
          {expanded &&
            rows.map((row) => (
              <tr key={row.branch} className="border-t border-border-subtle hover:bg-surface-2/40">
                <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-surface py-1.5 pl-4 pr-3 font-medium text-fg">{row.branch}</td>
                {VEHICLE_BRANDS.map((brand) => (
                  <td key={brand} className={`whitespace-nowrap border-l-2 border-border-strong px-3 py-1.5 text-right tabular-nums text-fg ${COL_AMOUNT}`}>
                    {formatCompactCurrency(row.byBrand[brand])}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

export type ItemFiguresLite = { count: number; revenue: number };

/** One or more items (Injector Cleaner/Engine Flush/Tyre/Battery) in a
 * single table, each with its own Toyota/Alliance/Lexus × Count/Revenue
 * column group — a 3-level header (Item → Brand → Count/Revenue). Fitting
 * all four items in one table (24 data columns) made every column too
 * narrow to read comfortably even with horizontal scroll, so the page
 * splits them into two 2-item tables instead; this component doesn't care
 * how many sections it's given, so either grouping works. */
export type MultiItemRow<ItemKey extends string> = { branch: string; byItem: Record<ItemKey, Record<VehicleBrand, ItemFiguresLite>> };

export function MultiItemBrandTable<ItemKey extends string>({
  sections,
  rows,
  total,
}: {
  sections: { key: ItemKey; title: string }[];
  rows: MultiItemRow<ItemKey>[];
  total: Record<ItemKey, Record<VehicleBrand, ItemFiguresLite>>;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="overflow-auto rounded-xl border border-border bg-surface shadow-card">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            <th
              rowSpan={3}
              className="sticky left-0 top-0 z-30 border-b border-r border-border bg-surface py-2 pl-4 pr-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint"
            >
              Branch
            </th>
            {sections.map((section) => (
              <th
                key={section.key}
                colSpan={VEHICLE_BRANDS.length * 2}
                className="sticky top-0 z-20 border-b border-l-2 border-border-strong bg-surface-3/80 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.1em] text-fg"
              >
                {section.title}
              </th>
            ))}
          </tr>
          <tr>
            {sections.map((section) =>
              VEHICLE_BRANDS.map((brand, i) => (
                <th
                  key={`${section.key}-${brand}`}
                  colSpan={2}
                  className={`sticky top-[29px] z-20 border-b bg-surface-2/70 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle ${
                    i === 0 ? "border-l-2 border-border-strong" : "border-border"
                  }`}
                >
                  {BRAND_LABEL[brand]}
                </th>
              )),
            )}
          </tr>
          <tr>
            {sections.map((section) =>
              VEHICLE_BRANDS.map((brand) => (
                <Fragment key={`${section.key}-${brand}`}>
                  <th className={`sticky top-[58px] z-20 border-b border-l-2 border-border-strong bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_COUNT}`}>
                    Count
                  </th>
                  <th className={`sticky top-[58px] z-20 border-b border-border bg-surface py-1.5 px-2 text-right text-[10.5px] font-medium text-fg-faint ${COL_REVENUE}`}>
                    Revenue
                  </th>
                </Fragment>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border bg-accent-soft/50 font-semibold">
            <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-accent-soft/50 py-1.5 pl-4 pr-3 text-fg">Group</td>
            {sections.map((section) =>
              VEHICLE_BRANDS.map((brand, i) => {
                const f = total[section.key][brand];
                return (
                  <Fragment key={`${section.key}-${brand}`}>
                    <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_COUNT} ${i === 0 ? "border-l-2 border-border-strong" : ""}`}>
                      {formatCompact(f.count)}
                    </td>
                    <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums ${COL_REVENUE}`}>{formatCompactCurrency(f.revenue)}</td>
                  </Fragment>
                );
              }),
            )}
          </tr>
          <ExpandToggleRow colSpan={1 + sections.length * VEHICLE_BRANDS.length * 2} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
          {expanded &&
            rows.map((row) => (
              <tr key={row.branch} className="border-t border-border-subtle hover:bg-surface-2/40">
                <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border-subtle bg-surface py-1.5 pl-4 pr-3 font-medium text-fg">{row.branch}</td>
                {sections.map((section) =>
                  VEHICLE_BRANDS.map((brand, i) => {
                    const f = row.byItem[section.key][brand];
                    return (
                      <Fragment key={`${section.key}-${brand}`}>
                        <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg ${COL_COUNT} ${i === 0 ? "border-l-2 border-border-strong" : ""}`}>
                          {formatCompact(f.count)}
                        </td>
                        <td className={`whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-fg ${COL_REVENUE}`}>{formatCompactCurrency(f.revenue)}</td>
                      </Fragment>
                    );
                  }),
                )}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
