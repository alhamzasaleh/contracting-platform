import { logoLayers } from "@/lib/brand/logo-layers";
import { cn } from "@/lib/utils";

const maskStyle = (src: string): React.CSSProperties => {
  const url = `url("${src.replace(/["\\\n]/g, "")}")`;
  return {
    maskImage: url,
    WebkitMaskImage: url,
    maskSize: "contain",
    WebkitMaskSize: "contain",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
    printColorAdjust: "exact",
    WebkitPrintColorAdjust: "exact",
  };
};

/**
 * The company logo (§6.1), painted through CSS masks: its letters take `currentColor` — gypsum
 * on dark surfaces, basalt on light ones — and, for the approved two-colour SVG (Last Coat: the
 * bar over the T), its clay accent stays clay on every surface (`logoLayers()`). Size it with
 * `fit` (classes for the logo box): a width that follows the screen plus a height cap, e.g.
 * "w-[min(120px,32vw)] h-auto max-h-9". The logo is drawn "contained" in that box, so it keeps
 * its proportions for any file (PNG or SVG, wide or tall). Never framed, stretched or recoloured
 * beyond the identity colours.
 */
export function BrandLogo({ src, label, className, fit = "h-auto w-full" }: { src: string; label: string; className?: string; fit?: string }) {
  const { base, accent } = logoLayers(src);
  return (
    <span role="img" aria-label={label} data-brand-logo className={cn("relative inline-block shrink-0 align-middle", className)}>
      {/* invisible copy only gives the box the logo's proportions */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" aria-hidden className={cn("invisible block object-contain", fit)} />
      <span aria-hidden className="absolute inset-0 bg-current" style={maskStyle(base)} />
      {accent && <span aria-hidden data-logo-accent className="absolute inset-0 bg-[var(--clay)]" style={maskStyle(accent)} />}
    </span>
  );
}
