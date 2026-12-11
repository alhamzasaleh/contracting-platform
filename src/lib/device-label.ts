/**
 * A person-readable name for a stored browser signature ("iPhone · Safari"): the contract's acceptance card shows
 * this, not the raw «Mozilla/5.0 (iPhone…)» (Sara, Dec 2026). The full text stays as the line's tooltip (evidence).
 */
export function deviceLabel(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const os = /iPad/.test(ua) ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  const browser = /Edg\/|EdgiOS|EdgA\//.test(ua) ? "Edge" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const parts = [os, browser].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
