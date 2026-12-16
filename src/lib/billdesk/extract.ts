// MUST be imported before "pdf-parse": pdfjs-dist references browser globals
// (DOMMatrix, Path2D, ImageData) at module-evaluation time. Reuses the same
// polyfill the existing bill-upload parser depends on (see that file's
// comment for why an inline polyfill here would run too late).
import "../bill/pdf-polyfill.ts";
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { PDFParse } from "pdf-parse";

/**
 * Extracts Labour/Parts/Total amounts from a BillDesk bill PDF. BillDesk's
 * own `bills` table already carries vin/customer/invoice_reference/
 * invoice_date/job_card_reference — this module's only job is the thing
 * BillDesk does NOT capture anywhere structured: the Labour/Parts split and
 * which of the known bill templates produced it.
 *
 * Three templates confirmed by direct inspection of real BillDesk PDFs
 * (branch MV01A, 2026-12):
 *
 * 1. Service / AMC / Body-Paint ("Charges" style) — a Tax Invoice ending in
 *    a `Labour / Parts / Total / G.Total` summary block, BUT that block's
 *    own numbers come out of pdf.js badly scrambled (columns reordered,
 *    values wrapped onto unrelated lines — confirmed empirically, not a
 *    guess). The reliable anchor instead is the separate labelled line
 *    `Central GST for Labour @ 9% : <amt>` / `State GST for labour @ 9% :
 *    <amt>` (intrastate) or `IGST for labor @ 18% : <amt>` (interstate,
 *    and yes, that exact American-spelling "labor" is what the AMC/Smiles
 *    template prints). Dividing by the rate recovers the taxable base
 *    (same technique as this repo's existing bill/parse.ts fromGstRate),
 *    and adding the tax back gives the tax-inclusive Labour/Parts amount.
 *    A category's GST line being entirely absent means that category is
 *    genuinely ₹0 on this bill (confirmed: a ₹1 bill with no Parts has no
 *    "GST for Parts" line at all) — never treated as a parse failure.
 *
 * 2. Accessories (invoice no. prefix "ACC/..", bare numeric "Repair Order
 *    No.") — a different layout entirely, with its own `Parts Total <amt>`
 *    / `Labour Total <amt>` lines. These are already tax-inclusive (each
 *    equals the sum of its line items' "Amt incl Tax" column — verified
 *    against real samples), so they're read directly with no GST math.
 *
 * 3. Parts counter sale — a wholesale spares sale to another dealer/garage
 *    (confirmed on one real sample, branch MV01A, 2026-12-16: "Bill To: Car
 *    Care Autos", invoice no. prefix "AK.."), not linked to any job card at
 *    all. Reuses template 1's GST-rate-division math (same "Central/State
 *    GST for Parts" line wording) — Labour is always 0 on this template,
 *    since there's no labour component to a parts-only wholesale sale.
 *    Identified by the literal "COUNTER SALE" remark TKM's DMS prints on
 *    this document type (next to the cashier's name) — not seen on any
 *    other template, and distinct enough to trust from a single sample.
 *
 * Every template ends with a single clean total anchor: `G.Total <amt>`
 * for templates 1, or `Total Parts and Labour <amt>` for template 2 (its
 * "G.Total" label, when present, refers to the same figure). That anchor is
 * used only as an independent cross-check against Labour+Parts — never as
 * the source of the split itself, since it's a sum we can't decompose.
 */

export type BillDeskDocumentType = "service" | "accessories" | "amc" | "body_paint" | "parts_counter_sale" | "unknown";

export type BillDeskExtractResult = {
  documentType: BillDeskDocumentType;
  /** Tax-inclusive. Null only when no recognizable anchor was found at all
   * (never when the category is legitimately absent — that's 0). */
  labourAmount: number | null;
  partsAmount: number | null;
  /** The bill's own G.Total / Total-Parts-and-Labour anchor, tax-inclusive.
   * Independent of labourAmount+partsAmount — used only to cross-check them. */
  totalAmount: number | null;
  parseStatus: "ok" | "needs_review";
  /** Set whenever parseStatus is 'needs_review'; null when 'ok'. */
  parseNotes: string | null;
};

/** Same threshold and rationale as bill/parse.ts: a genuine digital invoice's
 * text layer runs into the hundreds of characters; a scanned/photographed
 * copy wrapped in a PDF has little to none. */
const MIN_TEXT_LENGTH_FOR_DIGITAL_PDF = 50;

/** See bill/parse.ts normalizeWrappedDecimals — the same "7,082.1\n0" split
 * decimal can occur here since it comes from pdf.js itself, not from any
 * BillDesk-specific layout. */
function normalizeWrappedDecimals(text: string): string {
  return text.replace(/(\.\d)\n(\d)(?!\d)/g, "$1$2");
}

export async function extractBillDeskAmounts(buffer: Buffer): Promise<BillDeskExtractResult> {
  let text: string;
  try {
    const parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    text = normalizeWrappedDecimals(result.text);
    await parser.destroy();
  } catch (err) {
    console.error("[billdesk-extract] pdf text extraction failed:", err);
    return {
      documentType: "unknown",
      labourAmount: null,
      partsAmount: null,
      totalAmount: null,
      parseStatus: "needs_review",
      parseNotes: "PDF text extraction threw an error",
    };
  }

  if (text.replace(/\s+/g, "").length < MIN_TEXT_LENGTH_FOR_DIGITAL_PDF) {
    return {
      documentType: "unknown",
      labourAmount: null,
      partsAmount: null,
      totalAmount: null,
      parseStatus: "needs_review",
      parseNotes: "near-empty text layer — likely a scanned/photographed copy, not the original digital PDF",
    };
  }

  const documentType = classifyDocumentType(text);

  let labourAmount: number | null;
  let partsAmount: number | null;
  let totalAmount: number | null;

  if (documentType === "accessories") {
    labourAmount = fromLabelledTotal(text, "Labour Total");
    partsAmount = fromLabelledTotal(text, "Parts Total");
    totalAmount = fromLabelledTotal(text, "Total Parts and Labour");
  } else {
    labourAmount = fromGstCategoryAmount(text, "Labour");
    partsAmount = fromGstCategoryAmount(text, "Parts");
    totalAmount = fromGrandTotal(text);
  }

  // A non-null, informational note attached even to an "ok" result — for
  // cases we understand confidently but that are still worth a human being
  // able to see why the amount is what it is.
  let infoNote: string | null = null;

  if (documentType !== "accessories" && /Warranty\s*Repair\s*Note/i.test(text)) {
    // "Warranty Repair Note" is TKM's internal warranty-claim document, not
    // a customer-facing bill. When it carries GST lines, those Labour/Parts
    // amounts are the SAME money already captured by a separate customer Tax
    // Invoice for the same job_card_reference — confirmed on 4 real pairs,
    // where this document's GST-derived totals matched the companion bill's
    // labour/parts exactly. Counting both would double the revenue. When it
    // carries no GST lines at all, the job was genuinely free (fully
    // warranty-covered). Either way this copy itself contributes ₹0.
    if (labourAmount || partsAmount) {
      infoNote = `Warranty Repair Note carrying charges (implied Labour ₹${labourAmount}, Parts ₹${partsAmount}) — treated as ₹0 here since a separate customer Tax Invoice for the same job_card_reference should already capture this revenue; verify that bill exists if this looks wrong`;
    } else {
      infoNote = "Warranty Repair Note, zero-cost (fully covered by warranty) — no separate customer invoice expected";
    }
    labourAmount = 0;
    partsAmount = 0;
    totalAmount = 0;
  } else if (labourAmount === 0 && partsAmount === 0 && totalAmount === null && documentType !== "accessories" && /\bAMC\b/i.test(text)) {
    // AMC visit where every part is marked "AMC" (already covered by the
    // contract) — blank total, genuinely ₹0, not a parse failure.
    totalAmount = 0;
    infoNote = "AMC visit, zero-cost (all parts covered by the AMC contract)";
  }

  const notes: string[] = [];
  if (documentType === "unknown") {
    notes.push("did not match any known BillDesk bill template");
  }
  if (labourAmount === null) notes.push("could not find a Labour amount anchor");
  if (partsAmount === null) notes.push("could not find a Parts amount anchor");
  if (totalAmount === null) notes.push("could not find a G.Total / Total-Parts-and-Labour anchor");
  if (labourAmount !== null && partsAmount !== null && totalAmount !== null) {
    const sum = round2(labourAmount + partsAmount);
    if (Math.abs(sum - totalAmount) > 1) {
      notes.push(`Labour+Parts (${sum}) does not match the bill's own total (${totalAmount})`);
    }
  }

  return {
    documentType,
    labourAmount,
    partsAmount,
    totalAmount,
    parseStatus: notes.length > 0 ? "needs_review" : "ok",
    parseNotes: notes.length > 0 ? notes.join("; ") : infoNote,
  };
}

/**
 * Checked in this order because the signals aren't mutually exclusive by
 * construction (e.g. the Accessories template also happens to say "Repair
 * Order No.", so its own distinctive `Parts Total`/`Labour Total` pair is
 * checked first, before the weaker generic "Labour charges" signal).
 */
function classifyDocumentType(text: string): BillDeskDocumentType {
  if (/Parts\s*Total\b/i.test(text) && /Labour\s*Total\b/i.test(text)) return "accessories";
  if (/Repair\s*Type\s*:?/i.test(text) || /Estimate\s*No\.?/i.test(text)) return "body_paint";
  if (/AMC\s*SALES\s*PACKAGE/i.test(text) || /Smiles\s*Sales\s*Invoice/i.test(text) || /AMC\s*Service\s*Note/i.test(text)) return "amc";
  if (/Labour\s*charges/i.test(text) || /Parts\s*charges/i.test(text)) return "service";
  if (/COUNTER\s*SALE/i.test(text)) return "parts_counter_sale";
  return "unknown";
}

/** `Central GST for Labour @ 9% : 4,702.18` style anchor (or its `State`/
 * `IGST` siblings). Returns { rate, amount } or null if this exact labelled
 * line isn't present. */
function matchGstLine(text: string, jurisdiction: "Central" | "State" | "IGST", category: "Labour" | "Parts"): { rate: number; amount: number } | null {
  // "labor"/"labour" and "Parts"/"parts" both appear verbatim across real
  // samples — case-insensitive match handles the casing, "labou?r" handles
  // the "labor" vs "labour" spelling difference.
  const categoryPattern = category === "Labour" ? "labou?r" : "parts";
  // Central/State lines read "Central GST for Labour @ ..."; IGST lines read
  // "IGST for parts @ ..." — no middle "GST" word. Confirmed on a real
  // interstate AMC/Smiles sample (missing this distinction silently zeroed
  // out both Labour and Parts on that template during testing).
  // Interstate lines also appear as "Integrated GST for Parts" or the typo
  // variant "Integrared GST for labour" (confirmed on real interstate
  // samples) — not just the bare "IGST" seen on the AMC/Smiles template.
  // Missing this previously silently zeroed out Labour/Parts on any bill
  // using this wording.
  const prefix = jurisdiction === "IGST" ? "(?:IGST|Integr\\w*\\s*GST)" : `${jurisdiction}\\s*GST`;
  const re = new RegExp(`${prefix}\\s*for\\s*${categoryPattern}\\s*@\\s*([\\d.]+)\\s*%\\s*:?\\s*([\\d,]+\\.\\d{1,2})`, "i");
  const m = text.match(re);
  if (!m) return null;
  const rate = parseFloat(m[1]);
  const amount = parseIndianNumber(m[2]);
  if (!rate || amount === null) return null;
  return { rate, amount };
}

/** Tax-inclusive Labour or Parts amount for the "Charges block" templates,
 * via the GST-rate-division technique described in the module doc comment.
 * Returns 0 (a real amount, not a failure) when the category's GST line is
 * simply absent — that means the bill has none of that category. Returns
 * null only if the whole template looks unrecognized (handled by the
 * caller's documentType check, not here) — this function itself never
 * returns null; a category can only be "a number" or "zero" by construction.
 */
function fromGstCategoryAmount(text: string, category: "Labour" | "Parts"): number | null {
  const central = matchGstLine(text, "Central", category);
  const state = matchGstLine(text, "State", category);
  if (central && state) {
    const taxable = central.amount / (central.rate / 100);
    return round2(taxable + central.amount + state.amount);
  }

  const igst = matchGstLine(text, "IGST", category);
  if (igst) {
    const taxable = igst.amount / (igst.rate / 100);
    return round2(taxable + igst.amount);
  }

  // Neither an intrastate (Central+State) nor interstate (IGST) line found —
  // this category genuinely contributes nothing to this bill.
  return 0;
}

/** `Parts Total 29825.59` / `Labour Total 0` / `Total Parts and Labour
 * 29826` — already tax-inclusive sums on the Accessories template, read
 * directly with no GST math. Decimals are optional ("Labour Total 0"). */
function fromLabelledTotal(text: string, label: "Labour Total" | "Parts Total" | "Total Parts and Labour"): number | null {
  const escaped = label.replace(/\s+/g, "\\s*");
  const re = new RegExp(`${escaped}\\s*([\\d,]+(?:\\.\\d+)?)`, "i");
  const m = text.match(re);
  if (!m) return null;
  return parseIndianNumber(m[1]);
}

/** `G.Total 275224.00` — the single clean grand-total anchor on templates
 * 1/2/3 (all three print this exact label; the Accessories template's own
 * `Total Parts and Labour` line is read separately via fromLabelledTotal and
 * only reached if this returns null, since that template may omit "G.Total"
 * depending on form variant). */
function fromGrandTotal(text: string): number | null {
  const labelFirst = text.match(/G\.?\s*Total\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (labelFirst) {
    const v = parseIndianNumber(labelFirst[1]);
    if (v !== null) return v;
  }
  // Column order can scramble so the number lands before the label instead
  // (confirmed on a real AMC/Smiles sample: "21,868.00\tG.Total").
  const numberFirst = text.match(/([\d,]+\.\d{1,2})\s*\t?\s*G\.?\s*Total\b/i);
  if (numberFirst) {
    const v = parseIndianNumber(numberFirst[1]);
    if (v !== null) return v;
  }
  return fromLabelledTotal(text, "Total Parts and Labour");
}

function parseIndianNumber(s: string): number | null {
  const cleaned = s.replace(/,/g, "");
  const val = parseFloat(cleaned);
  return isNaN(val) ? null : val;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
