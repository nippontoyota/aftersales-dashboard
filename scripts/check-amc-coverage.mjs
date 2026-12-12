import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import pg from "pg";
import "./load-env.mjs";

const sourcePath = process.argv[2] ?? "New Smiles plus Aug 16 2021~ Nov 30th 2026 - Live.xlsx";
const buffer = readFileSync(sourcePath);
const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
const sheet = workbook.Sheets["Sheet1"];
const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

const today = new Date();
const vins = new Set();
let active = 0;
for (const row of rows) {
  const expiry = row["Expiry Date"];
  if (expiry instanceof Date && expiry >= today) {
    active++;
    vins.add(String(row["Vin No"]).trim().toUpperCase());
  }
}
console.log("total rows", rows.length, "active rows", active, "distinct active VINs", vins.size);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  const vinArray = [...vins];
  const { rows: matchRows } = await client.query(
    `select count(*)::int matched from ce_leads where vin = any($1::text[])`,
    [vinArray]
  );
  const { rows: siRows } = await client.query(
    `select count(distinct row_data->>'Vin no')::int si_matched
     from raw_upload_rows
     where report_type in ('service_info','service_info_bp')
       and row_data->>'Vin no' = any($1::text[])`,
    [vinArray]
  );
  console.log("matched in ce_leads:", matchRows[0].matched, "/", vinArray.length);
  console.log("matched in raw service_info uploads:", siRows[0].si_matched, "/", vinArray.length);
} finally {
  await client.end();
}
