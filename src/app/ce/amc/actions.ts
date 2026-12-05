"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentAdmin } from "@/lib/auth";
import { listCeAgents } from "@/lib/admin-store";
import { indiaDate, isValidIsoDate, validateCeCallDetails } from "@/lib/ce/rules";
import { assignAmcLeadsEvenly, updateAmcLead } from "@/lib/amc/store";

export type AmcUpdateState = { error: string | null; success: boolean };

export async function updateAmcLeadAction(contractId: string, _state: AmcUpdateState, formData: FormData): Promise<AmcUpdateState> {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "ce_head" && admin.role !== "ce_agent")) return { error: "Only a CE account can update leads.", success: false };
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
