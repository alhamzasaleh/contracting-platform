"use client";
import { useTranslations } from "next-intl";
import type { RoomPart } from "@/lib/survey/shape";

/**
 * A quick top view of a room's shape for the reviewer (owner, Dec 2026): the main rectangle, its added
 * parts along one side and its cut corners. The plan's file stays on the device, so where each part
 * joins is drawn schematically — enough to see whether the AI understood the room.
 */
export function RoomSketch({ length, width, parts, label }: { length: number; width: number; parts: RoomPart[]; label: string }) {
  const t = useTranslations("survey");
  const adds = parts.filter((p) => p.kind === "add");
  const cuts = parts.filter((p) => p.kind === "cut");
  const depth = Math.max(0, ...adds.map((p) => Math.min(p.length, p.width)));
  const run = adds.reduce((s, p) => s + Math.max(p.length, p.width), 0);
  const spanX = Math.max(length, run);
  const spanY = width + depth;
  const S = Math.min(220 / spanX, 140 / spanY);
  const P = 8;
  const X = (m: number) => P + m * S;
  const Y = (m: number) => P + m * S;
  // cut corners: from the top-right corner inwards
  const cut = cuts[0];
  const main = cut
    ? `${X(0)},${Y(0)} ${X(length - cut.length)},${Y(0)} ${X(length)},${Y(Math.min(cut.width, width))} ${X(length)},${Y(width)} ${X(0)},${Y(width)}`
    : `${X(0)},${Y(0)} ${X(length)},${Y(0)} ${X(length)},${Y(width)} ${X(0)},${Y(width)}`;
  // where each added part starts along the bottom side
  const starts = adds.map((_, i) => adds.slice(0, i).reduce((s, p) => s + Math.max(p.length, p.width), 0));
  return (
    <figure className="m-0 grid justify-items-start gap-1" data-testid="room-sketch">
      <svg viewBox={`0 0 ${X(spanX) + P} ${Y(spanY) + P}`} className="h-auto max-h-28 w-full max-w-[180px]" role="img" aria-label={label}>
        <polygon points={main} fill="var(--surface-2, transparent)" stroke="currentColor" strokeWidth="2.5" />
        {adds.map((p, i) => {
          const along = Math.max(p.length, p.width);
          const d = Math.min(p.length, p.width);
          const x = starts[i];
          const open = Math.min(p.open, along);
          return (
            <g key={i}>
              <rect x={X(x)} y={Y(width)} width={along * S} height={d * S} fill="var(--surface-2, transparent)" stroke="currentColor" strokeWidth="2.5" />
              {/* the open stretch: no wall between the part and the room */}
              {open > 0 && (
                <>
                  <line x1={X(x) + 1.5} y1={Y(width)} x2={X(x + open) - 1.5} y2={Y(width)} stroke="var(--surface, #fff)" strokeWidth="4" />
                  <line x1={X(x)} y1={Y(width)} x2={X(x + open)} y2={Y(width)} stroke="var(--clay)" strokeWidth="2" strokeDasharray="5 4" />
                </>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="text-[11px] text-muted-foreground">{t("sketchNote")}</figcaption>
    </figure>
  );
}
