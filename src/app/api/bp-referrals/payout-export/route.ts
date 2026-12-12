import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { REGIONS } from "@/lib/regions";
import { buildPayoutLedgerWorkbook } from "@/lib/bp-referrals/payout-ledger-xlsx";

/** Excel download of the BP referral payout ledger — BP HO's own download,
 * for feeding into payroll/accounts separately, and the same file HR fills
 * in and uploads back once paid (see payout-upload route). Replaced the
 * plain CSV on 2026-12-07 with a styled workbook carrying the Detail sheet's
 * car/RO trail — see payout-ledger-xlsx.ts. Same role gate as before, plus a
 * `?month=` scope (defaults to "all", i.e. the same all-time view the CSV
 * always was) — see buildPayoutLedgerWorkbook's doc comment on why the
 * running Outstanding balance itself never becomes month-scoped. */
export async function GET(request: Request) {
  const admin = await getCurrentAdmin();
  if (!admin || (admin.role !== "bp_ho" && admin.role !== "hq" && admin.role !== "regional")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month") || "all";

  const branches = admin.role === "regional" ? [...REGIONS[admin.region]] : undefined;
  const workbook = await buildPayoutLedgerWorkbook({ month, branches });
  const buffer = await workbook.xlsx.writeBuffer();
  const date = new Date().toISOString().slice(0, 10);
  const suffix = month === "all" ? "all-time" : month;

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="bp-referral-payouts-${suffix}-${date}.xlsx"`,
    },
  });
}
