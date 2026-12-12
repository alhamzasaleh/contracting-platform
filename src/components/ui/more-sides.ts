"use client";
import * as React from "react";

/** Which sides of a sideways-scrolling strip hold more (RTL-aware: scrollLeft is ≤ 0 there). */
export function useMoreSides(ref: React.RefObject<HTMLElement | null>) {
  const [more, setMore] = React.useState({ start: false, end: false });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const pos = Math.abs(el.scrollLeft);
      const room = el.scrollWidth - el.clientWidth;
      const next = { start: room > 1 && pos > 2, end: room > 1 && pos < room - 2 };
      setMore((m) => (m.start === next.start && m.end === next.end ? m : next));
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    // the strip and each tab: a badge or a tab added later changes what fits without resizing the strip
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    ro?.observe(el);
    for (const child of el.children) ro?.observe(child);
    window.addEventListener("resize", check);
    return () => {
      el.removeEventListener("scroll", check);
      ro?.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [ref]);
  return more;
}

/** A fade on the side(s) that hold more tabs; the strip's own direction decides which edge is «start». */
export function fadeMask(more: { start: boolean; end: boolean }): React.CSSProperties | undefined {
  if (!more.start && !more.end) return undefined;
  const toEnd = typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "left" : "right";
  const image = `linear-gradient(to ${toEnd}, ${more.start ? "transparent, black 2.5rem" : "black"}, ${more.end ? "black calc(100% - 2.5rem), transparent" : "black"})`;
  return { maskImage: image, WebkitMaskImage: image };
}

