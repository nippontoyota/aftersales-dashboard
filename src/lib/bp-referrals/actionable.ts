/** The WhatsApp bot's menu-button payloads (e.g. "request_holidays"). If an
 * employee taps a menu button mid-referral, the bot saves the payload as
 * their answer, so these never count as a real value. */
const BOT_MENU_CODE = /^request_[a-z0-9_]+$/i;

function hasRealValue(value: unknown): boolean {
  const text = String(value ?? "").trim();
  return text !== "" && !BOT_MENU_CODE.test(text);
}

/** A referral with no reg no, phone or photo gives the branch nothing to
 * call or trace, so the webhook skips it instead of queueing it. */
export function isActionableReferral(r: {
  vehicle_reg_no?: unknown;
  customer_phone?: unknown;
  vehicle_image_url?: unknown;
}): boolean {
  return hasRealValue(r.vehicle_reg_no) || hasRealValue(r.customer_phone) || hasRealValue(r.vehicle_image_url);
}
