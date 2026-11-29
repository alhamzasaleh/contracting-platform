"use client";

import * as React from "react";

const HEADER = 57;

/**
 * The public site's motion (owner, Nov 2026: «the next part replaces the one before»): the hero,
 * «why us» and services are `[data-stack]` — sticky, so each next section slides up over the one
 * before, like coats of paint; a section taller than the screen scrolls to its end first, then
 * holds (`--stack-top`). The booking form and everything after scroll normally, over the stack.
 * Every `[data-reveal]` fades in once in view. Only after this script runs (`html.site-stack`,
 * `html.site-motion`) does anything stick or hide, so the page reads fine without JavaScript;
 * «reduce motion» turns both off (CSS).
 */
export function SiteMotion() {
  React.useEffect(() => {
    const root = document.documentElement;
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    const stack = Array.from(document.querySelectorAll<HTMLElement>("[data-stack]"));
    const bar = document.querySelector<HTMLElement>("[data-site-bar]");
    const show = (el: Element) => el.setAttribute("data-shown", "");
    // what is already on screen stays shown (no flash of the hero before the observer answers)
    const h = window.innerHeight;
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (r.top < h && r.bottom > 0) show(el);
    }
    // where each stacked section holds: under the header, or — when taller than the screen — with
    // its end at the bottom (above the phones' booking bar)
    const place = () => {
      const bottomBar = bar && bar.offsetParent !== null ? bar.offsetHeight : 0;
      for (const el of stack) el.style.setProperty("--stack-top", `${Math.min(HEADER, window.innerHeight - bottomBar - el.offsetHeight)}px`);
    };
    place();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    stack.forEach((el) => ro?.observe(el));
    window.addEventListener("resize", place);
    root.classList.add("site-stack", "site-motion");

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === "undefined") items.forEach(show);
    else {
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            show(e.target);
            io?.unobserve(e.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
      );
      items.filter((el) => !el.hasAttribute("data-shown")).forEach((el) => io?.observe(el));
    }
    return () => {
      io?.disconnect();
      ro?.disconnect();
      window.removeEventListener("resize", place);
      stack.forEach((el) => el.style.removeProperty("--stack-top"));
      root.classList.remove("site-stack", "site-motion");
    };
  }, []);
  return null;
}
