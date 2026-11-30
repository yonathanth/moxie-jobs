/**
 * 0912345678 / 0712345678 from what people type (+251…, spaces, dashes); null when it isn't a valid
 * Ethiopian mobile number. Must agree with the API's normalizePhone (apps/api/src/billing/billing.rules.ts).
 */
export function localPhone(input: string): string | null {
  const d = input.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (/^251[79]\d{8}$/.test(d)) return `0${d.slice(3)}`;
  if (/^0[79]\d{8}$/.test(d)) return d;
  if (/^[79]\d{8}$/.test(d)) return `0${d}`;
  return null;
}
