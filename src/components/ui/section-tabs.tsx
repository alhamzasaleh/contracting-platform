"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import { cn } from "@/lib/utils";
import { fadeMask, useMoreSides } from "@/components/ui/more-sides";

export type SectionTab = {
  href: string;
  label: string;
  exact?: boolean;
  key?: string;
  /** pages inside this tab, shown as a second row while it is open */
  sub?: SectionTab[];
  /** other paths that belong to this tab */
  match?: string[];
};

const opens = (t: SectionTab, rel: string) => (t.exact ? rel === t.href : rel === t.href || rel.startsWith(`${t.href}/`));

/** The tab of the page open: its own path, one of its pages, or a path listed in `match`. */
export function activeTab<T extends SectionTab>(tabs: T[], rel: string): T | null {
  return (
    tabs.find((t) => opens(t, rel) || (t.sub ?? []).some((s) => opens(s, rel)) || (t.match ?? []).some((m) => (m.endsWith("/") ? rel.startsWith(m) : rel === m || rel.startsWith(`${m}/`)))) ?? null
  );
}

/** Horizontal page-section tabs (scrolls on small screens); an open tab with pages shows them below. */
export function SectionTabs({ tabs, basePath = "", activeHref }: { tabs: SectionTab[]; basePath?: string; /** the page names its tab itself (a tab chosen by the address's query) */ activeHref?: string }) {
  const pathname = usePathname();
  const rel = basePath && pathname.startsWith(basePath) ? pathname.slice(basePath.length) || "/" : pathname;
  const open = (activeHref ? tabs.find((t) => t.href === activeHref) : null) ?? activeTab(tabs, rel);
  // more tabs than fit: a fade on the side holding them (Sara, Dec 2026: the fourth tab sat off screen)
  const strip = React.useRef<HTMLElement>(null);
  const more = useMoreSides(strip);
  // the open tab is always in view when the page opens (Sara, Dec 2026: «شركاء النجاح» opened off screen on a phone)
  React.useEffect(() => {
    const nav = strip.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    const n = nav.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    if (r.left < n.left) nav.scrollLeft -= n.left - r.left + 16;
    else if (r.right > n.right) nav.scrollLeft += r.right - n.right + 16;
  }, [open?.href]);
  const sub = open?.sub && open.sub.length > 1 ? open.sub : null;
  return (
    <>
      <nav ref={strip} style={fadeMask(more)} data-more={[more.start && "start", more.end && "end"].filter(Boolean).join(" ") || undefined} className={cn("scrollbar-none -mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0", sub ? "mb-3" : "mb-6")}>
        {tabs.map((t) => {
          const active = t === open;
          return (
            <Link
              key={t.href}
              href={`${basePath}${t.href}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-11 shrink-0 items-center px-3 text-[14px] whitespace-nowrap transition-colors",
                active
                  ? "font-bold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {sub && (
        <nav className="scrollbar-none mb-6 flex max-w-full gap-1 self-start overflow-x-auto rounded-xl border border-border bg-surface-sunken p-1 sm:inline-flex" data-testid="section-subtabs">
          {sub.map((s, i) => {
            // a page under the tab that none of its pages names (a service's own page) → its first page
            // a page reached through `match` that isn't one of the row (actual consumption before it is listed) lights none
            const listedElsewhere = (open?.match ?? []).some((m) => !m.endsWith("/") && (rel === m || rel.startsWith(`${m}/`)));
            const active = opens(s, rel) || (i === 0 && !listedElsewhere && !sub.some((o) => opens(o, rel)));
            return (
              <Link
                key={s.href}
                href={`${basePath}${s.href}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-9 shrink-0 items-center rounded-lg border px-3 text-sm font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11",
                  active ? "border-border bg-surface text-foreground shadow-sm" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {s.label}
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}
