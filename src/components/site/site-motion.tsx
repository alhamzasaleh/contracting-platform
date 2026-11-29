"use client";

import * as React from "react";

/**
 * The public site's motion (owner, Nov 2026): the top sections snap one screen at a time
 * (`[data-snap]`: hero, «why us», services; proximity — the booking form below scrolls freely) and every `[data-reveal]`
 * fades in once it comes into view. Only after this script runs (`html.site-motion`) is anything
 * hidden, so the page reads fine without JavaScript; «reduce motion» turns both off (CSS).
 */
export function SiteMotion() {
  React.useEffect(() => {
    const root = document.documentElement;
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    const show = (el: Element) => el.setAttribute("data-shown", "");
    // what is already on screen stays shown (no flash of the hero before the observer answers)
    const h = window.innerHeight;
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (r.top < h && r.bottom > 0) show(el);
    }
    root.classList.add("site-snap", "site-motion");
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
      root.classList.remove("site-snap", "site-motion");
    };
  }, []);
  return null;
}
