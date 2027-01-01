import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { isActionableReferral } from "@/lib/bp-referrals/actionable";

export async function POST(req: Request) {
  try {
    const data = await req.json();

    const {
      referring_employee_id,
      referring_employee_name,
      referring_employee_branch,
      referring_employee_dept,
      vehicle_image_url,
      vehicle_model,
      vehicle_reg_no,
      location,
      description,
      customer_phone,
      submitted_at,
    } = data;

    console.log("Received B&P Referral Webhook:", data);

    // 200, not an error, so the bot doesn't treat the skip as a failed delivery and retry.
    if (!isActionableReferral({ vehicle_reg_no, customer_phone, vehicle_image_url })) {
      console.warn("Skipped B&P referral with no reg no, phone or photo from employee:", referring_employee_id);
      return NextResponse.json(
        { success: true, skipped: true, message: "Referral skipped: no reg no, phone or photo" },
        { status: 200 },
      );
    }

    try {
      await pool.query(
        `INSERT INTO bp_referrals (
          referring_employee_id,
          referring_employee_name,
          referring_employee_branch,
          referring_employee_dept,
          vehicle_image_url,
          vehicle_model,
          vehicle_reg_no,
          location,
          description,
          customer_phone,
          submitted_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          referring_employee_id || null,
          referring_employee_name || null,
          referring_employee_branch || null,
          referring_employee_dept || null,
          vehicle_image_url || null,
          vehicle_model || null,
          vehicle_reg_no || null,
          location || null,
          description || null,
          customer_phone || null,
          submitted_at || new Date().toISOString(),
        ]
      );
      console.log("Successfully saved B&P referral to database with vehicle model:", vehicle_model);
    } catch (dbError: any) {
      console.error("Could not save to DB:", dbError.message);
    }

    return NextResponse.json({ success: true, message: "B&P Referral received" }, { status: 200 });
  } catch (error) {
    console.error("Error processing B&P Referral Webhook:", error);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}
