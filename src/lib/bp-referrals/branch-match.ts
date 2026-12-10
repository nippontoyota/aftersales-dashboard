import { BRANCH_NAMES } from "@/lib/branch-names";

/**
 * The WhatsApp bot that feeds bp_referrals captures the employee's branch as
 * free text (e.g. "Kalamassery"), not a branch code — this resolves that
 * text to a branch code using the same display names already shown
 * throughout the dashboard (see branch-names.ts).
 *
 * Kalamassery is the one place with two branches sharing the exact same
 * display name — CO01B (general) and CO01E ("Kalamassery BP"). Per the
 * user's decision (2026-10-14), a BP referral from that location always
 * routes to the dedicated BP branch when one exists, so it's special-cased
 * here rather than resolved by a generic "prefer the BP-only sibling" rule
 * (every other branch name in BRANCH_NAMES is unique, so no such rule is
 * actually needed elsewhere).
 */
const NAME_OVERRIDE: Record<string, string> = {
  kalamassery: "CO01E",
  // The WhatsApp bot sends the common spelling "Irinjalakuda"; BRANCH_NAMES
  // has IR01A recorded as "Iringalakuda" (the user's own naming, set
  // 2026-08-31 — not a typo to "fix" there), so the two never match as text.
  irinjalakuda: "IR01A",
  // The company's employee directory records CO01A's location as "Cochin",
  // but BRANCH_NAMES has it as "Nettoor" — same kind of mismatch as
  // Irinjalakuda above.
  cochin: "CO01A",
  // 2026-11-17, cross-checked against the full employee directory at the
  // user's request — these were all either falling through unresolved (BPM
  // having to manually assign every one) or had never come up before.
  // Ettumanoor/Kottarakara are nearby towns the user routes to their
  // closest branch rather than a literal name match.
  ettumanoor: "KT01A",
  kottarakara: "KL01A",
  // Same "BP suffix" mismatch as Kalamassery above — the directory just
  // says "Kochuveli"/"Kollam - B&P", not the branch's full display name
  // ("Kochuveli BP" / "Thazhuthala BP"), so neither ever matched directly.
  kochuveli: "TR01B",
  "kollam - b&p": "KL01B",
  // Formatting-only mismatch — BRANCH_NAMES has "Kollam 3S" with no dash.
  "kollam - 3s": "KL01A",
  // Trivandrum city has three of this group's branches (TR01A/B/C) —
  // Enchakkal and Kochuveli already resolve on their own above, so a bare
  // "Trivandrum" with no locality is specifically TR01A (Kazhakkottam),
  // confirmed with the user.
  trivandrum: "TR01A",
  // Not a location name — the user's own call on where this maps.
  motorspot: "CO01B",
};

/**
 * The Inactive Customer Referral program ("3C") routes the opposite way
 * from BP referrals at the three locations with a dedicated Body & Paint
 * branch: a 3C referral from that location credits the paired main branch,
 * not the B&P-only branch itself — e.g. a Kalamassery 3C referral goes to
 * CO01B, never CO01E. Per the user's decision (2026-12-10). BP Referrals
 * are unaffected and keep routing to the B&P-only branch via
 * resolveBranchCode() above.
 */
const BP_ONLY_TO_MAIN_BRANCH: Record<string, string> = {
  CO01E: "CO01B",
  KL01B: "KL01A",
  TR01B: "TR01A",
};

/** Applies the 3C-only redirect above to an already-resolved branch code
 * (from resolveBranchCode(), or a dealer_code already matching a real
 * branch). Returns the code unchanged when it isn't one of the three
 * B&P-only branches, or when it's null. */
export function redirectBpOnlyBranchForInactiveReferral(code: string | null): string | null {
  if (!code) return null;
  return BP_ONLY_TO_MAIN_BRANCH[code] ?? code;
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

/** Resolves a free-text location name to a branch code with no special
 * casing — plain first-match-wins against BRANCH_NAMES (CO01B, the general
 * branch, comes before CO01E in that map, so "Kalamassery" alone lands on
 * CO01B). Used anywhere the BP-specific override below doesn't apply — see
 * resolveBranchCode(). */
export function resolveBranchCodeByName(rawText: string | null | undefined): string | null {
  if (!rawText) return null;
  const normalized = normalize(rawText);
  if (!normalized) return null;
  for (const [code, name] of Object.entries(BRANCH_NAMES)) {
    if (normalize(name) === normalized) return code;
  }
  return null;
}

/** Same as resolveBranchCodeByName, but a BP referral from Kalamassery
 * always routes to the dedicated BP branch (CO01E) when one exists — see
 * the NAME_OVERRIDE comment above. BP-referral-specific; anything that
 * isn't about the body-shop referral program should use
 * resolveBranchCodeByName() directly instead. */
export function resolveBranchCode(rawText: string | null | undefined): string | null {
  if (!rawText) return null;
  const normalized = normalize(rawText);
  if (!normalized) return null;
  if (NAME_OVERRIDE[normalized]) return NAME_OVERRIDE[normalized];
  return resolveBranchCodeByName(rawText);
}
