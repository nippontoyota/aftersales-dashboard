// MUST be imported before "pdf-parse": pdfjs-dist references browser globals
// (DOMMatrix, Path2D, ImageData) at module-evaluation time. See the file's
// comment for why an inline polyfill here would run too late.
import "./pdf-polyfill";
// pdf-parse's "fake worker" setup does a *dynamic* `import(workerSrc)` that
// Vercel's file tracing can't follow, so the worker chunk is missing from the
// deployed function ("Cannot find module '.../pdf.worker.mjs'"). Importing it
// statically here gets it bundled AND sets `globalThis.pdfjsWorker`, which
// pdf-parse checks first — so the dynamic import is never reached.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { PDFParse } from "pdf-parse";

/**
 * A GST amount's paise digits sometimes wrap across a text-extraction line
 * break right in the middle — "7,082.10" comes out of pdf.js as "7,082.1"
 * on one line and a lone "0" on the next (confirmed 2026-09-25, an MV01A
 * scrap invoice — this column value's own width triggers it, so it only
 * shows up on larger GST amounts, not the smaller ones on most invoices).
 * A split token like that isn't a valid 2-decimal money token to any
 * strategy below, so it silently vanishes from the count moneyTokens()
 * sees — which is exactly what made fromTotalLabelBlock's "needs all 6
 * columns" check fail and fall through to a much weaker heuristic, on a
 * multi-item invoice landing on a single line item's value instead of the
 * invoice's real total. Re-joining it before any strategy runs fixes every
 * strategy at once, not just the one that happened to trip over it.
 * `(?!\d)` stops it from ever merging into a real 3-digit decimal (should
 * one ever appear) — this only rejoins the exact single-lost-digit case.
 */
function normalizeWrappedDecimals(text: string): string {
  return text.replace(/(\.\d)\n(\d)(?!\d)/g, "$1$2");
}

export type BillParseResult = {
  invoiceNumber: string | null;
  taxableValue: number | null;
  /** ISO `YYYY-MM-DD`, from the invoice's own date — bill revenue counts in
   * this month, not the upload month. Null when it can't be read. */
  invoiceDate: string | null;
  /** True when the PDF carries almost no embedded text layer — a genuine
   * invoice exported from the billing software always has far more than
   * this much selectable text, so a near-empty extraction means the file is
   * actually a scanned/photographed image of a printed copy wrapped in a
   * PDF, not the original digital PDF. */
  looksScanned: boolean;
};

/** A real invoice's text layer (branch/company header, GSTIN, line items,
 * totals) runs into the hundreds of characters at minimum. A photocopy or
 * phone photo scanned into a PDF has no text layer at all (or, at most, a
 * few stray characters), so this threshold has wide margin either way. */
const MIN_TEXT_LENGTH_FOR_DIGITAL_PDF = 50;

export async function parseBillPdf(buffer: Buffer): Promise<BillParseResult> {
  let text: string;
  try {
    const parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    text = normalizeWrappedDecimals(result.text);
    await parser.destroy();
  } catch (err) {
    console.error("[bill-parse] pdf text extraction failed:", err);
    return { invoiceNumber: null, taxableValue: null, invoiceDate: null, looksScanned: false };
  }

  if (text.replace(/\s+/g, "").length < MIN_TEXT_LENGTH_FOR_DIGITAL_PDF) {
    console.warn(`[bill-parse] near-empty text layer (${text.length} raw chars) — treating as a scanned copy.`);
    return { invoiceNumber: null, taxableValue: null, invoiceDate: null, looksScanned: true };
  }

  const invoiceNumber = extractInvoiceNumber(text);
  const taxableValue = extractTaxableValue(text);
  const invoiceDate = extractInvoiceDate(text);

  if (invoiceNumber === null || taxableValue === null || invoiceDate === null) {
    // Log the raw layout so incomplete extractions can be diagnosed from the
    // Vercel function logs (pdf.js spaces text differently across platforms).
    console.warn(
      `[bill-parse] incomplete extraction (invoice=${invoiceNumber}, taxable=${taxableValue}, date=${invoiceDate}). Text:\n` +
        text.slice(0, 4000),
    );
  }

  return { invoiceNumber, taxableValue, invoiceDate, looksScanned: false };
}

/** Reads the invoice's date as ISO `YYYY-MM-DD`. Handles the two Nippon
 * formats: format 2's "Invoice Date : 29-8-2026" (D-M-YYYY) and format 1's
 * bare "29/08/2026" (DD/MM/YYYY) near the top of the page, plus the
 * Kayamkulam branch template's "Dated\n26-Sep-26" (D-Mon-YY). Indian
 * day-first ordering throughout. */
export function extractInvoiceDate(text: string): string | null {
  const labelled = [
    /Invoice\s*Date\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i,
    /Bill\s*Date\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i,
    /Invoice\s*Date\s*:?\s*(\d{4}-\d{2}-\d{2})/i,
    /Acknowledgement\s*Date\s*:?\s*(\d{4}-\d{2}-\d{2})/i,
    /\bDated\s*:?\s*\n?\s*(\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})/i,
  ];
  for (const pat of labelled) {
    const m = text.match(pat);
    const iso = m ? toIsoDate(m[1]) : null;
    if (iso) return iso;
  }

  // Format 1 has no value beside its "Invoice Date :" label — fall back to
  // the first DD/MM/YYYY date on the page (it sits on line 2, by the
  // "Tax Invoice" heading, and again in the payment row).
  const loose = text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/);
  return loose ? toIsoDate(loose[1]) : null;
}

const MONTH_ABBREVIATIONS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** `dd/mm/yyyy`, `d-m-yyyy`, `dd-mm-yy`, `d-Mon-yy`, or `yyyy-mm-dd` →
 * `yyyy-mm-dd`. Everything day-first except an already-ISO string. Returns
 * null if the result isn't a real calendar date. */
function toIsoDate(raw: string): string | null {
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const nameMatch = raw.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})$/);
  let y: number, mo: number, d: number;
  if (isoMatch) {
    [, y, mo, d] = isoMatch.map(Number) as [number, number, number, number];
  } else if (nameMatch) {
    mo = MONTH_ABBREVIATIONS[nameMatch[2].toLowerCase()];
    if (!mo) return null;
    d = Number(nameMatch[1]);
    y = Number(nameMatch[3]);
    if (y < 100) y += 2000;
  } else {
    const parts = raw.split(/[-/]/).map(Number);
    if (parts.length !== 3) return null;
    [d, mo, y] = parts;
    if (y < 100) y += 2000;
  }
  if (!y || !mo || !d || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function extractInvoiceNumber(text: string): string | null {
  const patterns = [
    // Format 2 (GST e-invoice): "Invoice Serial Number : BSA/26-27/013"
    /Invoice\s*Serial\s*(?:No\.?|Number)?\s*:?\s*([A-Za-z0-9][\w\-\/]{3,25})/i,
    // Format 1 (Tax Invoice (Cash)): a bare "AA26-01514" token
    /Invoice\s*No\.?\s*:?\s*\n?\s*([A-Z]{2}\d{2}-\d{4,6})/i,
    /\n([A-Z]{2}\d{2}-\d{4,6})\n/,
    /(?:^|\s)([A-Z]{2}\d{2}-\d{4,6})(?:\s|$)/,
    /Invoice\s*No\.?\s*:?\s*([A-Z0-9][\w\-\/]{3,20})/i,
    /Bill\s*No\.?\s*:?\s*([A-Z0-9][\w\-\/]{3,20})/i,
    /Invoice\s*Number\s*:?\s*([A-Z0-9][\w\-\/]{3,20})/i,
    /Inv\.?\s*No\.?\s*:?\s*([A-Z0-9][\w\-\/]{3,20})/i,
  ];

  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const candidate = m[1].trim();
      // Guard against capturing a stray word like "Date" when the label has
      // no value on the same line.
      if (/\d/.test(candidate) && candidate.toLowerCase() !== "date") return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Taxable value
//
// These invoices come in two layouts. Rather than one fragile heuristic we try
// a series of label-anchored strategies (whitespace-tolerant) and fall back to
// the older column/math heuristics only if none match.
// ---------------------------------------------------------------------------

export function extractTaxableValue(text: string): number | null {
  const strategies = [
    fromLineTotalRow, // Format 2: "Line Total: ₹ 22,903.68 ₹ 2,061.33 ..."
    fromTotalLabelBlock, // multi-item invoices: "Total:" row wrapped onto its own lines
    fromGstRate, // Format 1: CGST amount ÷ its rate = taxable base
    fromCentralStateTaxIdentity, // CGST=SGST pair + their sum identifies the taxable outlier regardless of column order
    fromTotalsRow, // Format 1: "<afterTax> <tax> <taxable> <disc> <total>" row
    fromGrandTotalMinusGst, // generic: grand total − all GST amounts
    fromMathHeuristic, // legacy: scan every line for a self-consistent set
    fromDirectLabel, // legacy: "Taxable Value: 1,234.00" etc.
  ];

  for (const strategy of strategies) {
    const val = strategy(text);
    if (val !== null && val > 0) return round2(val);
  }
  return null;
}

/** Format 2 — the GST e-invoice footer row. */
function fromLineTotalRow(text: string): number | null {
  const m = text.match(/Line\s*Total\s*:?[^\n]*/i);
  if (!m) return null;

  const nums = moneyTokens(m[0]);
  if (nums.length === 0) return null;

  // Column order on this row is: Taxable Value, CGST, SGST, IGST.
  const taxable = nums[0];
  if (taxable <= 0) return null;

  // Confirm against the invoice grand total when we can see it:
  // taxable + CGST + SGST + IGST ≈ grand total.
  const grand = grandTotalWithPaise(text);
  if (grand !== null && nums.length >= 2) {
    const sum = nums.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - grand) > 1) {
      // Row didn't line up — let another strategy try.
      return null;
    }
  }
  return taxable;
}

/**
 * Multi-item invoices whose "Total:" summary row gets wrapped onto separate
 * text lines by the PDF extractor, e.g. "Total: ₹\n11,540.00\n₹ 288.50 ₹\n
 * 288.50\n₹ 0.00 ₹ 0.00 ₹ 12,117.00". Same column order as fromLineTotalRow:
 * Taxable, CGST, SGST, IGST, Other Charges, Total Value. Requires all six
 * columns to validate — with the label and numbers on different lines there's
 * no single-line context to sanity-check against otherwise.
 */
function fromTotalLabelBlock(text: string): number | null {
  const m = text.match(/\n\s*Total\s*:\s*/i);
  if (!m || m.index === undefined) return null;

  const after = text.slice(m.index + m[0].length, m.index + m[0].length + 400);
  const nums = moneyTokens(after);
  if (nums.length < 6) return null;

  const taxable = nums[0];
  if (taxable <= 0) return null;

  const sum = nums[0] + nums[1] + nums[2] + nums[3] + nums[4];
  if (Math.abs(sum - nums[5]) > 1) return null;

  return taxable;
}

/**
 * Format 1 — "Central GST for Parts @ 9% : 108.27". The taxable base is the GST
 * amount divided by its rate. CGST and SGST share the same base, so we sum the
 * per-line bases of one jurisdiction (plus any IGST lines).
 */
function fromGstRate(text: string): number | null {
  const re = /\b(Central|State|Integrated|C|S|I)\s*GST\s+(?:for\s+\w+\s+)?@?\s*([\d.]+)\s*%\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+\.\d{2})/gi;

  let centralBase = 0;
  let integratedBase = 0;
  let sawCentral = false;
  let sawIntegrated = false;

  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const rate = parseFloat(m[2]) / 100;
    const amount = parseIndianNumber(m[3]);
    if (!rate || amount === null || amount <= 0) continue;
    const base = amount / rate;

    const kind = m[1].toLowerCase();
    if (kind.startsWith("c")) {
      centralBase += base;
      sawCentral = true;
    } else if (kind.startsWith("i")) {
      integratedBase += base;
      sawIntegrated = true;
    }
    // "State"/"S" mirrors the central base — ignore to avoid double counting.
  }

  if (!sawCentral && !sawIntegrated) return null;

  const taxable = centralBase + integratedBase;
  if (taxable <= 0) return null;

  // Sanity-check against the grand total if present.
  const grand = grandTotalWithPaise(text) ?? grandTotalRounded(text);
  if (grand !== null) {
    const gstTotal = totalGstAmount(text);
    if (gstTotal !== null && Math.abs(taxable + gstTotal - grand) > 1.5) return null;
  }
  return taxable;
}

/**
 * The Kayamkulam (KY01A) branch template — and any other invoice whose grand
 * total we can't find (grandTotalWithPaise/Rounded return null, e.g. because
 * this template's ₹ glyph comes out of pdf.js as "ī") — has its per-line and
 * summary-row tokens in whatever left-to-right order the source PDF was
 * drawn in, not a fixed column order. CGST and SGST are always equal for an
 * intrastate sale, and their sum is the line's total tax, so a 4-number line
 * containing that pair identifies the remaining outlier as the taxable value
 * regardless of column order. Without this, fromTotalsRow's "first three
 * tokens are afterTax/tax/taxable" assumption can misfire on this template —
 * the per-line total-tax/SGST/CGST triple coincidentally also satisfies its
 * "afterTax = tax + taxable" check, so it returns the CGST amount instead of
 * the real taxable value, and — because the grand-total sanity check is
 * skipped when grand is null — nothing catches it. Confirmed 2026-09-29 on
 * three KY01A uploads (ATJ/26-27/021, /022, /023) that had a tax amount
 * saved instead of the taxable value. Prefers a line literally labelled
 * "Total" (the invoice's aggregate row) over a single line item's row when
 * both match, since a multi-item invoice's per-line rows satisfy this same
 * identity individually.
 */
function fromCentralStateTaxIdentity(text: string): number | null {
  let best: { taxable: number; hasTotalLabel: boolean } | null = null;

  for (const line of text.split("\n")) {
    const nums = moneyTokens(line);
    if (nums.length !== 4) continue;
    const hasTotalLabel = /^\s*Total\b/i.test(line);

    for (let a = 0; a < 4; a++) {
      for (let b = a + 1; b < 4; b++) {
        const half = nums[a];
        if (half <= 0 || Math.abs(half - nums[b]) > 0.02) continue;

        const rest = [0, 1, 2, 3].filter((i) => i !== a && i !== b);
        for (const sumIdx of rest) {
          if (Math.abs(nums[sumIdx] - 2 * half) > 0.05) continue;
          const taxableIdx = rest.find((i) => i !== sumIdx)!;
          const taxable = nums[taxableIdx];
          if (taxable <= 0 || Math.abs(taxable - half) < 0.5) continue;

          if (!best || (hasTotalLabel && !best.hasTotalLabel) || (hasTotalLabel === best.hasTotalLabel && taxable > best.taxable)) {
            best = { taxable, hasTotalLabel };
          }
        }
      }
    }
  }

  return best ? best.taxable : null;
}

/**
 * Format 1 — the single summary row, e.g. "1,419.54  216.54  1,203.00  0.00
 * 1,203.00" = amount-after-tax, tax, taxable, discount, total. We identify it
 * structurally: amount-after-tax ≈ tax + taxable, and it matches the grand
 * total (± rounding).
 */
function fromTotalsRow(text: string): number | null {
  const grand = grandTotalRounded(text) ?? grandTotalWithPaise(text);

  for (const line of text.split("\n")) {
    const nums = moneyTokens(line);
    if (nums.length < 3 || nums.length > 6) continue;

    const [afterTax, tax, taxable] = nums;
    if (afterTax <= 0 || tax <= 0 || taxable <= 0) continue;
    if (Math.abs(afterTax - (tax + taxable)) > 0.05) continue;
    if (grand !== null && Math.abs(afterTax - grand) > 1) continue;

    return taxable;
  }
  return null;
}

/** Generic — grand total minus every GST amount on the document. */
function fromGrandTotalMinusGst(text: string): number | null {
  const grand = grandTotalWithPaise(text);
  const gst = totalGstAmount(text);
  if (grand === null || gst === null || gst <= 0) return null;

  const taxable = grand - gst;
  if (taxable <= 0 || taxable >= grand) return null;
  return taxable;
}

/** Legacy column/math heuristic — kept as a fallback for unseen layouts. */
function fromMathHeuristic(text: string): number | null {
  const lines = text.split("\n");
  let maxTotal = 0;
  let bestTaxable: number | null = null;

  for (const line of lines) {
    const numbers = legacyNumbers(line);
    if (numbers.length >= 2 && numbers.length <= 20) {
      const mathResult = findTaxableFromMath(numbers);
      if (mathResult && mathResult.total > maxTotal) {
        maxTotal = mathResult.total;
        bestTaxable = mathResult.taxable;
      }
    }
  }
  return bestTaxable;
}

/** Legacy direct labels. */
function fromDirectLabel(text: string): number | null {
  const directPatterns = [
    /Total\s+Taxable\s+(?:Value|Amount)\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /Taxable\s+(?:Value|Amount)\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /Net\s+Taxable\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /Sub\s*Total\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];
  for (const pat of directPatterns) {
    const m = text.match(pat);
    if (m) {
      const val = parseIndianNumber(m[1]);
      if (val !== null && val > 0) return val;
    }
  }
  return null;
}

// --- shared helpers -------------------------------------------------------

/** All "1,234.56" style money amounts on a string, in order, commas stripped. */
function moneyTokens(s: string): number[] {
  const matches = s.match(/\d[\d,]*\.\d{2}/g) ?? [];
  return matches
    .map(parseIndianNumber)
    .filter((n): n is number => n !== null);
}

/** Grand total including paise: "Total ₹ 27,026.34" / "Grand Total : 1,420.00". */
function grandTotalWithPaise(text: string): number | null {
  const patterns = [
    /\bGrand\s*Total\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+\.\d{2})/i,
    /Invoice\s*Value[^\n]*\bTotal\s+(?:Rs\.?|₹)?\s*([\d,]+\.\d{2})/i,
    /(?:^|\n)[^\n]*?\bTotal\s+₹\s*([\d,]+\.\d{2})/,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const v = parseIndianNumber(m[1]);
      if (v !== null && v > 0) return v;
    }
  }
  return null;
}

/** Grand total rounded to the rupee, when the paise value isn't distinct. */
function grandTotalRounded(text: string): number | null {
  const m =
    text.match(/\bGrand\s*Total\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{2})?)/i) ??
    text.match(/Invoice\s*Total\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{2})?)/i);
  if (!m) return null;
  const v = parseIndianNumber(m[1]);
  return v !== null && v > 0 ? v : null;
}

/** Sum of every GST amount: "@ 9% : 108.27" and "9.0% ₹ 923.51" style cells. */
function totalGstAmount(text: string): number | null {
  let total = 0;
  let saw = false;

  const labelled = /@\s*[\d.]+\s*%\s*:?\s*(?:Rs\.?|₹)?\s*([\d,]+\.\d{2})/g;
  const tabular = /\b\d{1,2}(?:\.\d)?\s*%\s*(?:Rs\.?|₹)?\s*([\d,]+\.\d{2})/g;

  let m: RegExpExecArray | null;
  while ((m = labelled.exec(text)) !== null) {
    const v = parseIndianNumber(m[1]);
    if (v !== null) {
      total += v;
      saw = true;
    }
  }
  if (saw) return total;

  while ((m = tabular.exec(text)) !== null) {
    const v = parseIndianNumber(m[1]);
    if (v !== null) {
      total += v;
      saw = true;
    }
  }
  return saw ? total : null;
}

function legacyNumbers(line: string): number[] {
  const matches = line.match(/[\d,]+\.\d{1,2}/g) ?? [];
  return matches
    .map(parseIndianNumber)
    .filter((n): n is number => n !== null && n > 0);
}

function findTaxableFromMath(numbers: number[]): { total: number; taxable: number } | null {
  if (numbers.length < 2) return null;
  const sorted = [...numbers].sort((a, b) => b - a);
  const total = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const taxable = sorted[i];
    if (taxable <= 0 || taxable === total) continue;

    const diff = total - taxable;
    if (diff < 0.02) continue;

    const others = [];
    for (let j = 1; j < sorted.length; j++) {
      if (j !== i) others.push(sorted[j]);
    }

    for (const t1 of others) {
      if (Math.abs(t1 - diff) < 0.05) return { total, taxable };
    }
    for (let j = 0; j < others.length; j++) {
      for (let k = j + 1; k < others.length; k++) {
        if (Math.abs(others[j] + others[k] - diff) < 0.05) return { total, taxable };
      }
    }
    for (let j = 0; j < others.length; j++) {
      for (let k = j + 1; k < others.length; k++) {
        for (let l = k + 1; l < others.length; l++) {
          if (Math.abs(others[j] + others[k] + others[l] - diff) < 0.05) return { total, taxable };
        }
      }
    }
  }

  return null;
}

function parseIndianNumber(s: string): number | null {
  const cleaned = s.replace(/,/g, "");
  const val = parseFloat(cleaned);
  return isNaN(val) ? null : val;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
