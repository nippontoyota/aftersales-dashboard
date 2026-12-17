"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentAdmin } from "@/lib/auth";
import { listCeAgents } from "@/lib/admin-store";
import { indiaDate, isValidIsoDate, validateCeCallDetails } from "@/lib/ce/rules";
import { assignAmcLeadsEvenly, recordAmcManualMileage, recordAmcServiceVisit, updateAmcLead, type AmcServiceVisitVisited } from "@/lib/amc/store";

export type AmcUpdateState = { error: string | null; success: boolean };

export async function updateAmcLeadAction(contractId: string, _state: AmcUpdateState, formData: FormData): Promise<AmcUpdateState> {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "branch")) return { error: "Only a CE account or branch account can update leads.", success: false };
  const callStatus = String(formData.get("callStatus") ?? "");
  const outcome = String(formData.get("outcome") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const followUpRaw = String(formData.get("nextFollowUpDate") ?? "").trim();
  const followUpDate = followUpRaw && isValidIsoDate(followUpRaw) ? followUpRaw : null;
  if (followUpRaw && !followUpDate) return { error: "Choose a valid appointment or follow-up date.", success: false };
  const callError = validateCeCallDetails({ callStatus, outcome, followUpDate, today: indiaDate() });
  if (callError) return { error: callError, success: false };
  if (!note) return { error: "What the customer said is required.", success: false };
  if (note.length > 2_000) return { error: "Keep the customer response to 2,000 characters or fewer.", success: false };
  try {
    await updateAmcLead({
      contractId, callStatus, outcome, nextFollowUpDate: followUpDate, note, username: admin.username,
      requireAssignedTo: admin.role === "ce_agent" ? admin.username : undefined,
      requireDealerCode: admin.role === "branch" ? admin.branch : undefined,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not update this lead.", success: false };
  }
  revalidatePath("/ce/amc");
  revalidatePath(`/ce/amc/${encodeURIComponent(contractId)}`);
  return { error: null, success: true };
}

/** Mirrors assignConquestLeadsEvenlyAction for the AMC catch list. */
export async function assignAmcLeadsEvenlyAction(formData: FormData) {
  const admin = await getCurrentAdmin();
  if (!admin || admin.role !== "ce_head") redirect("/ce/amc");
  const ids = formData.getAll("contractId").map(String).filter(Boolean);
  const returnTo = String(formData.get("returnTo") ?? "/ce/amc");

  if (ids.length === 0) redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}assignError=${encodeURIComponent("Select at least one lead first.")}`);

  const agents = await listCeAgents(admin.username);
  if (agents.length === 0) redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}assignError=${encodeURIComponent("No CE agents report to you yet.")}`);

  const { assignedCount } = await assignAmcLeadsEvenly({ contractIds: ids, agents });
  revalidatePath("/ce/amc");
  redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}assigned=${assignedCount}`);
}

export type AmcManualMileageState = { error: string | null; success: boolean };

/** The manual "serviced elsewhere" mileage correction's save action
 * (2026-12-10, at the user's request) — its own form/button, independent
 * of logging a call (confirmed with the user), same role gate and
 * dealer-scope guard as updateAmcLeadAction. */
export async function recordAmcManualMileageAction(contractId: string, _state: AmcManualMileageState, formData: FormData): Promise<AmcManualMileageState> {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "branch")) return { error: "Only a CE account or branch account can record this.", success: false };

  const mileageRaw = String(formData.get("mileage") ?? "").trim();
  const mileage = Number(mileageRaw);
  if (!mileageRaw || !Number.isFinite(mileage) || mileage < 0) return { error: "Enter a valid mileage.", success: false };

  const serviceDate = String(formData.get("serviceDate") ?? "").trim();
  if (!isValidIsoDate(serviceDate)) return { error: "Choose a valid service date.", success: false };
  if (serviceDate > indiaDate()) return { error: "Service date can't be in the future.", success: false };

  const note = String(formData.get("note") ?? "").trim();
  if (note.length > 500) return { error: "Keep the note to 500 characters or fewer.", success: false };

  try {
    await recordAmcManualMileage({
      contractId, mileage, serviceDate, note: note || null, username: admin.username,
      requireAssignedTo: admin.role === "ce_agent" ? admin.username : undefined,
      requireDealerCode: admin.role === "branch" ? admin.branch : undefined,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save this correction.", success: false };
  }
  revalidatePath("/ce/amc");
  revalidatePath(`/ce/amc/${encodeURIComponent(contractId)}`);
  return { error: null, success: true };
}

export type AmcServiceVisitState = { error: string | null; success: boolean };

const VISITED_VALUES: AmcServiceVisitVisited[] = ["came_in", "went_elsewhere", "skipped"];

/** The per-visit Service Info log's save action (2026-12-17, at the user's
 * request) — same role gate and dealer-scope guard as the two actions
 * above, kept alongside (not replacing) recordAmcManualMileageAction. */
export async function recordAmcServiceVisitAction(contractId: string, _state: AmcServiceVisitState, formData: FormData): Promise<AmcServiceVisitState> {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "branch")) return { error: "Only a CE account or branch account can record this.", success: false };

  const visited = String(formData.get("visited") ?? "");
  if (!VISITED_VALUES.includes(visited as AmcServiceVisitVisited)) return { error: "Choose what happened.", success: false };

  const serviceDate = String(formData.get("serviceDate") ?? "").trim();
  if (!isValidIsoDate(serviceDate)) return { error: "Choose a valid service date.", success: false };
  if (serviceDate > indiaDate()) return { error: "Service date can't be in the future.", success: false };

  const mileageRaw = String(formData.get("mileageKm") ?? "").trim();
  let mileageKm: number | null = null;
  if (visited !== "skipped") {
    mileageKm = Number(mileageRaw);
    if (!mileageRaw || !Number.isFinite(mileageKm) || mileageKm < 0) return { error: "Enter a valid mileage.", success: false };
  }

  const dealerName = String(formData.get("dealerName") ?? "").trim();
  if (visited === "went_elsewhere" && !dealerName) return { error: "Enter where the service was done.", success: false };

  const milestoneKmRaw = String(formData.get("milestoneKm") ?? "").trim();
  const milestoneKm = milestoneKmRaw ? Number(milestoneKmRaw) : null;
  if (milestoneKmRaw && (!Number.isFinite(milestoneKm) || (milestoneKm as number) < 0)) return { error: "Enter a valid milestone km, or leave it blank.", success: false };

  const note = String(formData.get("note") ?? "").trim();
  if (note.length > 500) return { error: "Keep the note to 500 characters or fewer.", success: false };

  try {
    await recordAmcServiceVisit({
      contractId, serviceDate, mileageKm, visited: visited as AmcServiceVisitVisited,
      dealerName: dealerName || null, milestoneKm, note: note || null,
      source: admin.role === "branch" ? "branch" : "ce",
      username: admin.username,
      requireAssignedTo: admin.role === "ce_agent" ? admin.username : undefined,
      requireDealerCode: admin.role === "branch" ? admin.branch : undefined,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save this visit.", success: false };
  }
  revalidatePath("/ce/amc");
  revalidatePath(`/ce/amc/${encodeURIComponent(contractId)}`);
  return { error: null, success: true };
}
