/**
 * "Send by WhatsApp" from the owner's own WhatsApp (Business) app: a wa.me link
 * with the message ready — the owner taps Send. No Meta setup, the client sees
 * the message in the same chat as always.
 */
export function waPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = phone.replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/[۰-۹]/g, (x) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x))).replace(/\D/g, "");
  if (/^05\d{8}$/.test(d)) return `966${d.slice(1)}`;
  if (/^5\d{8}$/.test(d)) return `966${d}`;
  // 00 + country code = the number; a number still starting with 0 is a local landline (WhatsApp can't
  // reach it — wa.me/0114567890 opened nothing, Sara, Dec 2026), and 966 + a local 0 is no number
  let n = d.startsWith("00") ? d.slice(2) : d;
  // an older «+966 05…» form: the mobile it means (Munira)
  if (/^96605\d{8}$/.test(n)) n = `966${n.slice(4)}`;
  if (n.startsWith("0") || n.startsWith("9660")) return null;
  return /^[1-9]\d{7,14}$/.test(n) ? n : null;
}

export function waHref(phone: string | null | undefined, text: string): string | null {
  const p = waPhone(phone);
  return p ? `https://wa.me/${p}?text=${encodeURIComponent(text.slice(0, 1500))}` : null;
}
