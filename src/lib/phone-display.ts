/** 966551234567 → 055 123 4567 (a Saudi number as people write it); any other number as stored */
export function displayPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const local = p.startsWith("966") ? `0${p.slice(3)}` : p;
  return local.length === 10 ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : local;
}
