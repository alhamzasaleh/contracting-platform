import type { LatLng } from "@/lib/geo";

/**
 * Where to open the site's map for a city the visitor picked (owner, Nov 2026: «after he picks
 * the city, the map is on that city»). Approximate city centres — the visitor then taps the
 * exact spot. A city not listed here is looked up once on the server (cityCenter()).
 */
const CITIES: [string[], number, number][] = [
  [["الرياض", "riyadh"], 24.7136, 46.6753],
  [["جدة", "jeddah", "jiddah"], 21.4858, 39.1925],
  [["مكة المكرمة", "مكة", "makkah", "mecca"], 21.3891, 39.8579],
  [["المدينة المنورة", "المدينة", "madinah", "medina"], 24.5247, 39.5692],
  [["الدمام", "dammam"], 26.4207, 50.0888],
  [["الخبر", "khobar", "al khobar"], 26.2172, 50.1971],
  [["الظهران", "dhahran"], 26.2361, 50.0393],
  [["الأحساء", "الهفوف", "al ahsa", "hofuf"], 25.3833, 49.5866],
  [["القطيف", "qatif"], 26.5196, 50.0115],
  [["الجبيل", "jubail"], 27.0174, 49.6225],
  [["رأس تنورة", "ras tanura"], 26.6442, 50.159],
  [["بقيق", "abqaiq"], 25.9346, 49.6684],
  [["الخفجي", "khafji"], 28.4391, 48.4913],
  [["حفر الباطن", "hafar al batin"], 28.4342, 45.9636],
  [["النعيرية", "nairyah"], 27.4693, 48.4886],
  [["الطائف", "taif"], 21.2703, 40.4158],
  [["رابغ", "rabigh"], 22.7986, 39.0349],
  [["ينبع", "yanbu"], 24.0895, 38.0618],
  [["القنفذة", "qunfudhah"], 19.1264, 41.0789],
  [["الخرج", "al kharj", "kharj"], 24.1556, 47.3346],
  [["الدرعية", "diriyah"], 24.7341, 46.5752],
  [["الدلم", "dilam"], 23.9915, 47.1617],
  [["المزاحمية", "muzahmiyah"], 24.4723, 46.2622],
  [["ضرما", "dhurma"], 24.6017, 46.1233],
  [["المجمعة", "majmaah"], 25.9047, 45.345],
  [["الزلفي", "zulfi"], 26.2994, 44.8156],
  [["شقراء", "shaqra"], 25.248, 45.2519],
  [["ثادق", "thadiq"], 25.2913, 45.868],
  [["الدوادمي", "dawadmi"], 24.507, 44.3924],
  [["وادي الدواسر", "wadi al dawasir"], 20.4607, 44.7944],
  [["الأفلاج", "ليلى", "aflaj"], 22.2807, 46.7311],
  [["بريدة", "buraydah"], 26.326, 43.975],
  [["عنيزة", "unaizah"], 26.0843, 43.9935],
  [["الرس", "ar rass"], 25.869, 43.4973],
  [["حائل", "hail"], 27.5114, 41.7208],
  [["أبها", "abha"], 18.2164, 42.5053],
  [["خميس مشيط", "khamis mushait"], 18.3, 42.7333],
  [["محايل عسير", "محايل", "muhayil"], 18.5466, 42.0502],
  [["بيشة", "bisha"], 20.0005, 42.6052],
  [["الباحة", "baha", "al baha"], 20.0129, 41.4677],
  [["نجران", "najran"], 17.4933, 44.1277],
  [["جازان", "جيزان", "jazan", "jizan"], 16.8892, 42.5511],
  [["صبيا", "sabya"], 17.1496, 42.6254],
  [["تبوك", "tabuk"], 28.3835, 36.5662],
  [["الوجه", "al wajh"], 26.2453, 36.4525],
  [["أملج", "umluj"], 25.0213, 37.2685],
  [["العلا", "alula", "al ula"], 26.6086, 37.9232],
  [["عرعر", "arar"], 30.9753, 41.0381],
  [["سكاكا", "sakaka"], 29.9697, 40.2064],
  [["القريات", "qurayyat"], 31.3318, 37.3428],
  [["طريف", "turaif"], 31.6725, 38.6637],
];

/** Folded for matching: no diacritics or tatweel, one alef / yeh / heh form, lower case, single spaces. */
export function foldCity(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const INDEX = new Map<string, LatLng>();
for (const [names, lat, lng] of CITIES) for (const n of names) INDEX.set(foldCity(n), { lat, lng });

/** The centre of a known Saudi city, or null (also without its «ال»: «خرج» → الخرج). */
export function knownCityCenter(name: string | null | undefined): LatLng | null {
  if (!name) return null;
  const k = foldCity(name);
  if (!k) return null;
  return INDEX.get(k) ?? INDEX.get(`ال${k}`) ?? (k.startsWith("ال") ? INDEX.get(k.slice(2)) : undefined) ?? null;
}

/**
 * A city's centre from OpenStreetMap's search (server side; Saudi Arabia only): the centre, null
 * when OpenStreetMap answered «not found», undefined when it couldn't answer (busy, limited, down —
 * never remembered as «not found»).
 */
export async function searchCityCenter(name: string, fetchFn: (u: string, init: RequestInit) => Promise<Response>, contact?: string | null): Promise<LatLng | null | undefined> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=sa&accept-language=ar&q=${encodeURIComponent(name)}`;
  try {
    const res = await fetchFn(url, { headers: { "user-agent": `lastcoat-site/1.0${contact ? ` (+${contact})` : ""}`, accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return undefined;
    const rows = (await res.json()) as { lat?: string; lon?: string }[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const lat = Number(rows[0]?.lat);
    const lng = Number(rows[0]?.lon);
    // inside Saudi Arabia's box
    return lat >= 16 && lat <= 33 && lng >= 34 && lng <= 56 ? { lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4 } : null;
  } catch {
    return undefined;
  }
}

const EN = new Map<string, string>();
for (const [names] of CITIES) {
  const latin = names.find((n) => /^[a-z]/.test(n));
  if (!latin) continue;
  const label = latin.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  for (const n of names) EN.set(foldCity(n), label);
}

/**
 * How a city reads on the site in the visitor's language: a known Saudi city in English on the
 * English site, otherwise as the company wrote it. Only the label changes — the value sent with
 * the request stays the company's own spelling (the database checks it against its list).
 */
export function cityLabel(name: string, locale: string): string {
  if (locale !== "en") return name;
  const k = foldCity(name);
  return EN.get(k) ?? EN.get(`ال${k}`) ?? (k.startsWith("ال") ? EN.get(k.slice(2)) : undefined) ?? name;
}
