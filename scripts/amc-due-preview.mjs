import pg from "pg";
import "./load-env.mjs";
import { amcMilestoneDueDate, dateAgeInDays } from "../src/lib/amc/rules.ts";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();

const { rows } = await client.query(`
  select
    c.amc_sale_id, c.vin, c.dealer_code, c.customer_name, c.purchase_date::text, c.expiry_date::text,
    m.milestone_km,
    l.n_mileage, l.n_report_date::text, l.contact_number
  from amc_contracts c
  join amc_pm_milestones m on m.amc_contract_id = c.id and m.status = 'pending'
  left join ce_leads l on l.vin = c.vin
  where c.expiry_date >= current_date
`);
await client.end();

console.log("total pending milestones on active contracts:", rows.length);

let noMileageData = 0;
let overdueByUsage = 0;
let upcoming = 0;
let pastExpiry = 0;
let hasContact = 0;
let noContact = 0;

const overdueExamples = [];
const pastExpiryExamples = [];

for (const row of rows) {
  const due = amcMilestoneDueDate({
    purchaseDate: row.purchase_date,
    expiryDate: row.expiry_date,
    milestoneKm: Number(row.milestone_km),
    currentMileage: row.n_mileage === null ? null : Number(row.n_mileage),
    currentMileageDate: row.n_report_date,
  });

  if (due.dueDate === null) {
    noMileageData++;
    continue;
  }
  if (due.pastExpiry) {
    pastExpiry++;
    if (pastExpiryExamples.length < 5) pastExpiryExamples.push({ ...row, due });
  }
  if (due.isOverdueByUsage) {
    overdueByUsage++;
    if (overdueExamples.length < 5) overdueExamples.push({ ...row, due });
  } else {
    upcoming++;
  }

  if (row.contact_number) hasContact++;
  else noContact++;
}

console.log({ noMileageData, overdueByUsage, upcoming, pastExpiry, hasContact, noContact, today });
console.log("overdue examples:", JSON.stringify(overdueExamples, null, 2));
console.log("past-expiry examples:", JSON.stringify(pastExpiryExamples, null, 2));
