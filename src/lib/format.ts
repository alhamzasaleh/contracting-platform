import { intlLocale, type Locale, type Numerals } from "@/i18n/config";

/** Wraps the first figure (with its sign) of a formatted amount in a left-to-right isolate (LRI … PDI). */
function isolateFigure(s: string, sign = ""): string {
  return s.replace(/\u200e?([-+\u2212]?)([0-9\u0660-\u0669][0-9\u0660-\u0669.,\u066b\u066c]*)/, (_, own: string, digits: string) => `\u2066${sign || own}${digits}\u2069`);
}

/**
 * An amount is one unbreakable piece (owner, Dec 2026: with a large font on his phone «ر.س.» split after «ر.»
 * and «+» stayed at a line's end without its figure): spaces become no-break, a dot that isn't a decimal point
 * and a sign are glued with a word joiner (U+2060) — invisible, no shaping change. A box too narrow for it
 * shrinks its font (`whitespace-nowrap` + a size in `cqi`), never breaks the amount.
 */
export function glue(s: string): string {
  return s
    .replace(/[ \u2009\u200a\u202f]/g, "\u00a0")
    .replace(/\./g, (dot, i: number) => (/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "") ? dot : "\u2060.\u2060"))
    .replace(/([+\-\u2212])(?!\u2060)/g, "$1\u2060");
}

/** Free text (the assistant's answer): an amount with its currency — «14,900 ر.س», «SAR 1,200» — is kept on one line. */
export function glueAmounts(text: string): string {
  return text
    .replace(/([+\-\u2212]?[\d\u0660-\u0669][\d\u0660-\u0669.,\u066b\u066c]*)[ \u00a0]+(ر\.س\.?|ريال|SAR)/g, (_, n: string, c: string) => glue(`${n} ${c}`))
    .replace(/(SAR)[ \u00a0]+([\d][\d.,]*)/g, (_, c: string, n: string) => glue(`${c} ${n}`))
    // a document number (C-2026-004) never breaks at its dashes
    .replace(/\b([A-Z]{1,3})-(\d{4})-(\d{3,})\b/g, "$1-\u2060$2-\u2060$3");
}

/** Formatting helpers that honour the user's numerals choice (٠١٢ or 012). */
export function createFormatter(locale: Locale, numerals: Numerals) {
  const tag = intlLocale(locale, numerals);
  const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
  const nf = (key: string, opts: Intl.NumberFormatOptions) => {
    if (!cache.has(key)) cache.set(key, new Intl.NumberFormat(tag, opts));
    return cache.get(key) as Intl.NumberFormat;
  };
  const df = (key: string, opts: Intl.DateTimeFormatOptions) => {
    if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(tag, { timeZone: "Asia/Riyadh", ...opts }));
    return cache.get(key) as Intl.DateTimeFormat;
  };
  return {
    number: (n: number, digits = 0) =>
      nf(`n${digits}`, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n),
    // a sign stays on its own number in Arabic: the figure is isolated left-to-right (Sara, Dec 2026 — «-190.00 ر.س.»
    // showed as «190.00 - ر.س.»); English is untouched
    money: (n: number) => {
      const s = nf("sar", { style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
      return glue(n < 0 && locale === "ar" ? isolateFigure(s) : s);
    },
    /** a headline figure (the home cards): whole riyals, no halalas — «12,000 ر.س.» reads at a glance on a narrow card */
    wholeMoney: (n: number) => {
      const s = nf("sar0", { style: "currency", currency: "SAR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
      return glue(n < 0 && locale === "ar" ? isolateFigure(s) : s);
    },
    /** a quantity that is a difference (m²): «+12.50» / «-4.00» the same way as signedMoney (Sara, Dec 2026) */
    signedNumber: (n: number, digits = 0) => {
      const s = nf(`n${digits}`, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(Math.abs(n));
      const sign = n > 0.004 ? "+" : n < -0.004 ? "-" : "";
      return locale === "ar" ? isolateFigure(s, sign) : `${sign}${s}`;
    },
    /** an amount that is a difference: «+450.00» / «-190.00», the sign always shown and kept on the figure */
    signedMoney: (n: number) => {
      const s = nf("sar", { style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
      const sign = n > 0.004 ? "+" : n < -0.004 ? "-" : "";
      return glue(locale === "ar" ? isolateFigure(s, sign) : `${sign}${s}`);
    },
    compactMoney: (n: number) =>
      glue(nf("csar", { style: "currency", currency: "SAR", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(n)),
    percent: (ratio: number, digits = 1) =>
      nf(`p${digits}`, { style: "percent", minimumFractionDigits: 0, maximumFractionDigits: digits }).format(ratio),
    date: (d: Date | string) => df("d", { day: "numeric", month: "short", year: "numeric" }).format(new Date(d)),
    dayMonth: (d: Date | string) => df("dm", { day: "numeric", month: "short" }).format(new Date(d)),
    monthYear: (d: Date | string) => df("my", { month: "long", year: "numeric" }).format(new Date(d)),
    /** a month's name (1 = January) */
    monthName: (m: number) => df("mn", { month: "long" }).format(new Date(Date.UTC(2026, m - 1, 15))),
    /** «3:05 م» (Riyadh) */
    time: (d: Date | string) => df("t", { hour: "numeric", minute: "2-digit" }).format(new Date(d)),
    weekday: (d: Date | string) => df("wd", { weekday: "short" }).format(new Date(d)),
    /** «الخميس 17 ديسمبر» — a payday (piece 4d) */
    payDay: (d: Date | string) =>
      df("pd", { weekday: "long", day: "numeric", month: "long" })
        .formatToParts(new Date(d))
        .map((p) => (p.type === "literal" && /^[،,]\s*$/.test(p.value) ? " " : p.value))
        .join(""),
    dateTime: (d: Date | string) =>
      df("dt", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(
        new Date(d),
      ),
    relative: (d: Date | string, now = new Date()) => {
      const diff = (new Date(d).getTime() - now.getTime()) / 1000;
      const rtf = new Intl.RelativeTimeFormat(tag, { numeric: "auto" });
      const units: [Intl.RelativeTimeFormatUnit, number][] = [
        ["year", 31536000],
        ["month", 2592000],
        ["week", 604800],
        ["day", 86400],
        ["hour", 3600],
        ["minute", 60],
      ];
      for (const [unit, secs] of units) {
        if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
      }
      return rtf.format(Math.round(diff), "second");
    },
    /** Document numbers / phone numbers: digits only re-mapped, layout kept LTR. */
    digits: (s: string) =>
      numerals === "arab" ? s.replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]) : s,
  };
}
export type Formatter = ReturnType<typeof createFormatter>;
