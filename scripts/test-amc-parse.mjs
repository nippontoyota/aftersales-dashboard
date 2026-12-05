import { readFileSync } from "node:fs";
import { parseAmcWorkbook } from "../src/lib/amc/parse.ts";

const path = process.argv[2];
const buffer = readFileSync(path);
const result = parseAmcWorkbook(buffer);

console.log("sourceRowCount", result.sourceRowCount);
console.log("parsed rows", result.rows.length);
console.log("skipped", result.skipped.length);
console.log("skipped sample", result.skipped.slice(0, 5));

const today = new Date().toISOString().slice(0, 10);
const active = result.rows.filter((r) => r.expiryDate >= today);
console.log("active contracts", active.length);

let totalMilestones = 0;
let pendingMilestones = 0;
let completedMilestones = 0;
for (const r of active) {
  for (const m of r.milestones) {
    totalMilestones++;
    if (m.status === "pending") pendingMilestones++;
    else completedMilestones++;
  }
}
console.log("active contracts' milestones: total", totalMilestones, "pending", pendingMilestones, "completed", completedMilestones);

console.log("sample contract", JSON.stringify(active[1], null, 2));
const withCompleted = active.find((r) => r.milestones.some((m) => m.status === "completed"));
console.log("sample contract with a completed milestone", JSON.stringify(withCompleted, null, 2));
