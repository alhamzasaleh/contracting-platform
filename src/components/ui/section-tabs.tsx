"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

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
export function SectionTabs({ tabs, basePath = "" }: { tabs: SectionTab[]; basePath?: string }) {
  const pathname = usePathname();
  const rel = basePath && pathname.startsWith(basePath) ? pathname.slice(basePath.length) || "/" : pathname;
  const open = activeTab(tabs, rel);
  const sub = open?.sub && open.sub.length > 1 ? open.sub : null;
  return (
    <>
      <nav className={cn("scrollbar-none -mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0", sub ? "mb-3" : "mb-6")}>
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
        <nav className="scrollbar-none -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-testid="section-subtabs">
          {sub.map((s, i) => {
            // a page under the tab that none of its pages names (a service's own page) → its first page
            const active = opens(s, rel) || (i === 0 && !sub.some((o) => opens(o, rel)));
            return (
              <Link
                key={s.href}
                href={`${basePath}${s.href}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 shrink-0 items-center rounded-full border px-4 text-[14px] whitespace-nowrap transition-colors pointer-fine:min-h-9",
                  active ? "border-foreground bg-foreground font-bold text-background" : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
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
