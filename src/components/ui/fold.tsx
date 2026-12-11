import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A section folded under a summary line (owner, Dec 2026: the project file's tabs showed every card at once).
 * Not folded = its children as they are. Nothing inside → nothing; folded with a count of 0 → nothing. `hideTitle` hides the inner
 * card's own first title line (the summary already says it).
 */
export function Fold({ folded, title, count, testId, id, hideTitle = false, children }: {
  folded: boolean; title: string; count?: number; testId?: string; hideTitle?: boolean; children: React.ReactNode;
  /** an anchor a link opens (the folded box opens first) */
  id?: string;
}) {
  const kids = React.Children.toArray(children).filter(Boolean);
  if (!kids.length) return null;
  if (!folded) return <>{kids}</>;
  if (count === 0) return null;
  return (
    <details id={id} className="group scroll-mt-32 rounded-3xl border border-border bg-surface" data-testid={testId}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-5 text-[15px] font-bold [&::-webkit-details-marker]:hidden">
        <span>
          {title}
          {count != null && <span className="ms-2 font-latin text-[13px] font-normal text-muted-foreground tabular-nums">({count})</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className={cn("grid gap-3 px-2 pb-2 [&>section]:border-0", hideTitle && "[&>section>p:first-child]:hidden")}>{kids}</div>
    </details>
  );
}
