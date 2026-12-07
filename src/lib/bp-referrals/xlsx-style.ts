import ExcelJS from "exceljs";

/** Shared ExcelJS styling/layout helpers for every BP Referrals workbook
 * (group-report-xlsx.ts, payout-ledger-xlsx.ts) — pulled out of
 * group-report-xlsx.ts on 2026-12-07 so the Payout ledger export could reuse
 * the exact same look instead of duplicating it. */

export const MONEY_FMT = "#,##0.00";
export const PCT_FMT = "0.0%";

export const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F5496" } };
export const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
export const TITLE_FONT: Partial<ExcelJS.Font> = { bold: true, size: 14, color: { argb: "FF2F5496" } };
export const TOTAL_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE7ECF5" } };
export const BAND_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F9FC" } };
export const THIN_GREY: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFD9D9D9" } };
export const CELL_BORDER: Partial<ExcelJS.Borders> = { top: THIN_GREY, left: THIN_GREY, bottom: THIN_GREY, right: THIN_GREY };

/** Row 1 is a merged title banner, row 2 is the header — every sheet's real
 * data starts here (row 3). */
export const DATA_START_ROW = 3;

export function asDate(v: Date | string | null): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 1-indexed column number -> Excel letter ("A", "Z", "AA", ...). */
export function colLetter(n: number): string {
  let s = "";
  let i = n;
  while (i > 0) {
    const rem = (i - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

export function addTitleAndHeader(sheet: ExcelJS.Worksheet, title: string, headers: string[]): void {
  sheet.mergeCells(1, 1, 1, headers.length);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = TITLE_FONT;
  titleCell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 26;

  const headerRow = sheet.getRow(2);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.border = CELL_BORDER;
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  headerRow.height = 30;
  sheet.views = [{ state: "frozen", xSplit: 0, ySplit: 2 }];
  sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };
}

export function styleDataRow(row: ExcelJS.Row, colCount: number, opts?: { total?: boolean; band?: boolean }): void {
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.border = CELL_BORDER;
    if (opts?.total) {
      cell.fill = TOTAL_FILL;
    } else if (opts?.band) {
      cell.fill = BAND_FILL;
    }
  }
  if (opts?.total) row.font = { bold: true };
}
