"use client";

import * as React from "react";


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
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    // the bar's tallest height seen while it shows: Safari's bottom safe area may shrink while
    // scrolling, and following it would make the sections jump
    let barMax = 0;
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
      // the phones' fixed booking bar (0 where it is hidden: display none)
      const shown = bar?.offsetHeight ?? 0;
      barMax = shown > 0 ? Math.max(barMax, shown) : 0;
      const bottomBar = barMax;
      // the header's real height (taller on tablets, where its links wrap)
      const top = header?.offsetHeight ?? 57;
      root.style.setProperty("--site-header", `${top}px`);
      // the sections and the page's bottom space use the bar's real height (safe area included)
      root.style.setProperty("--site-bar", `${bottomBar}px`);
      for (const el of stack) el.style.setProperty("--stack-top", `${Math.min(top, window.innerHeight - bottomBar - el.offsetHeight)}px`);
    };
    place();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    stack.forEach((el) => ro?.observe(el));
    if (bar) ro?.observe(bar);
    if (header) ro?.observe(header);
    // a control reached by keyboard inside a section now covered by a later one: bring the page to
    // where that section really is (a stuck section reports its stuck place, so measure unstuck)
    const onFocus = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      const sec = target?.closest<HTMLElement>("[data-stack]");
      if (!target || !sec) return;
      const r = target.getBoundingClientRect();
      const top = document.elementFromPoint(Math.max(0, Math.min(window.innerWidth - 1, r.left + r.width / 2)), Math.max(0, Math.min(window.innerHeight - 1, r.top + r.height / 2)));
      if (top && (target === top || target.contains(top))) return;
      root.classList.remove("site-stack");
      const y = target.getBoundingClientRect().top + window.scrollY;
      root.classList.add("site-stack");
      window.scrollTo({ top: Math.max(0, y - window.innerHeight / 2) });
    };
    document.addEventListener("focusin", onFocus);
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
      document.removeEventListener("focusin", onFocus);
      stack.forEach((el) => el.style.removeProperty("--stack-top"));
      root.style.removeProperty("--site-bar");
      root.style.removeProperty("--site-header");
      root.classList.remove("site-stack", "site-motion");
    };
  }, []);
  return null;
}
