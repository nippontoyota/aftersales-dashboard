import ExcelJS from "exceljs";
import { addTitleAndHeader, DATA_START_ROW, styleDataRow } from "../bp-referrals/xlsx-style";
import type { OfferLeaderboardRow } from "./compute";

const HEADERS = ["Rank", "Advisor", "Branch", "Ceramic", "Gloss", "Total"];

/** Same rows and columns as the on-screen table, plus a totals row. `rank`
 * stays the company-wide position even when `rows` is one branch. */
export function buildOfferLeaderboardWorkbook(rows: OfferLeaderboardRow[], branch: string | null, dataThrough: string | null): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Leaderboard");
  addTitleAndHeader(
    sheet,
    `Santa's Jackpot: ${branch ?? "All branches"}${dataThrough ? `, labour sales up to ${dataThrough}` : ""}`,
    HEADERS,
  );
  [8, 34, 12, 12, 12, 12].forEach((width, i) => (sheet.getColumn(i + 1).width = width));

  rows.forEach((r, i) => {
    const row = sheet.getRow(DATA_START_ROW + i);
    row.values = [r.rank, r.saName, r.branch, r.ceramicCount, r.glossCount, r.totalCount];
    styleDataRow(row, HEADERS.length, { band: i % 2 === 1 });
  });

  const sum = (pick: (r: OfferLeaderboardRow) => number) => rows.reduce((total, r) => total + pick(r), 0);
  const totalRow = sheet.getRow(DATA_START_ROW + rows.length);
  totalRow.values = ["", "Total", "", sum((r) => r.ceramicCount), sum((r) => r.glossCount), sum((r) => r.totalCount)];
  styleDataRow(totalRow, HEADERS.length, { total: true });

  return workbook;
}
