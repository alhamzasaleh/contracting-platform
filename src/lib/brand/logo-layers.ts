/**
 * The logo in two layers (owner, Nov 2026 — Last Coat): an approved SVG whose letters are one
 * colour and whose accent (the bar over the T) is clay #B5653E. BrandLogo paints the letters with
 * the surface's colour (gypsum on dark, basalt on light) and the accent always clay. Anything
 * else (a one-colour SVG, an uploaded PNG, a URL) stays one layer, as before.
 */
const CLAY = /fill="#b5653e"/i;

const decode = (b64: string) => {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};
const encode = (svg: string) => {
  const bytes = new TextEncoder().encode(svg);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
};

export function logoLayers(src: string): { base: string; accent: string | null } {
  const m = /^data:image\/svg\+xml;base64,(.+)$/.exec(src);
  if (!m) return { base: src, accent: null };
  let svg: string;
  try {
    svg = decode(m[1]);
  } catch {
    return { base: src, accent: null };
  }
  const fills = svg.match(/fill="[^"]*"/g) ?? [];
  // split only a drawing it reads safely: every shape has its own fill, no outlines
  const shapes = svg.match(/<(path|rect|circle|ellipse|polygon|polyline|line|text)\b[^>]*>/g) ?? [];
  const safe = !/\bstroke=/.test(svg) && shapes.every((el) => /\bfill="/.test(el));
  if (!safe || !CLAY.test(svg) || !fills.some((f) => !CLAY.test(f) && f !== 'fill="none"')) return { base: src, accent: null };
  const base = svg.replace(/fill="#b5653e"/gi, 'fill="none"');
  const accent = svg.replace(/fill="[^"]*"/g, (f) => (CLAY.test(f) ? f : 'fill="none"'));
  return { base: encode(base), accent: encode(accent) };
}
