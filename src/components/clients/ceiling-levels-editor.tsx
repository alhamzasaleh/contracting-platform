"use client";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Coffer } from "@/lib/survey";
import { roomSize } from "@/lib/survey/plan";

/** `incomplete`: a coffer row the owner started but didn't finish (missing / out-of-range size or drop) — saving waits */
export type LevelsValue = { levels: Coffer[]; wall_cornice: boolean; frames_m: number; curtain_m: number; incomplete?: boolean };

type Row = { key: number; l: string; w: string; drop: string; cornice: boolean };
const text = (v: number | null | undefined) => (v == null || v === 0 ? "" : String(v));
export const MAX_COFFERS = 6;

/** a row's coffer, or null while its size / drop isn't a valid number (drop 5–150 cm, as the server checks) */
function rowValue(x: Row): Coffer | null {
  const l = roomSize(x.l, 200);
  const w = roomSize(x.w, 200);
  const cm = roomSize(x.drop, 150);
  return l == null || w == null || cm == null || cm < 5 ? null : { l, w, drop: Math.round(cm * 10) / 1000, cornice: x.cornice };
}
/** the usual drop (cm) a new coffer starts with — the owner's drawings use 20 cm */
const USUAL_DROP_CM = "20";

/**
 * A gypsum ceiling's levels and finishings (owner, Dec 2026): «مستويين» = a coffer recessed into the
 * ceiling whose edge drops (e.g. 20 cm); three levels = a coffer inside another. Each coffer: its size,
 * the drop and a cornice along it. Then a cornice along the walls, frames (براويز) and a curtain pocket
 * (بيت ستارة) in metres. The price per m² of the ceiling carries all of it.
 */
export function CeilingLevelsEditor({ length, width, value, onChange, error }: { length: number | null; width: number | null; value: LevelsValue; onChange: (v: LevelsValue) => void; error?: string }) {
  const t = useTranslations("survey");
  const { fmt } = useFormatter();
  const keyRef = React.useRef(value.levels.length);
  const [rows, setRows] = React.useState<Row[]>(() =>
    value.levels.map((c, i) => ({ key: i, l: text(c.l), w: text(c.w), drop: text(Math.round(c.drop * 1000) / 10), cornice: c.cornice })),
  );
  const [frames, setFrames] = React.useState(text(value.frames_m));
  const [curtain, setCurtain] = React.useState(text(value.curtain_m));

  const emit = (next: { rows?: Row[]; wall?: boolean; frames?: string; curtain?: string }) => {
    const parsed = (next.rows ?? rows).map(rowValue);
    onChange({
      levels: parsed.filter((c): c is Coffer => c != null),
      incomplete: parsed.some((c) => c == null),
      wall_cornice: next.wall ?? value.wall_cornice,
      frames_m: roomSize(next.frames ?? frames, 2000) ?? 0,
      curtain_m: roomSize(next.curtain ?? curtain, 2000) ?? 0,
    });
  };
  const setRow = (key: number, patch: Partial<Row>) => {
    const next = rows.map((x) => (x.key === key ? { ...x, ...patch } : x));
    setRows(next);
    emit({ rows: next });
  };
  const add = () => {
    const next = [...rows, { key: keyRef.current++, l: "", w: "", drop: USUAL_DROP_CM, cornice: false }];
    setRows(next);
    emit({ rows: next });
  };
  const remove = (key: number) => {
    const next = rows.filter((x) => x.key !== key);
    setRows(next);
    emit({ rows: next });
  };

  const bad = new Set(rows.filter((x) => rowValue(x) == null).map((x) => x.key));
  const big = Math.max(length ?? 0, width ?? 0);
  const small = Math.min(length ?? 0, width ?? 0);
  const tooBig = big > 0 && value.levels.some((c) => Math.max(c.l, c.w) > big + 1e-9 || Math.min(c.l, c.w) > small + 1e-9);
  const edge = value.levels.reduce((s, c) => s + 2 * (c.l + c.w), 0);

  return (
    <div className="grid gap-3 border-t border-border pt-3" data-testid="ceiling-levels">
      <div>
        <p className="text-[13px] font-bold">{t("levelsTitle")}</p>
        <p className="text-[12px] text-muted-foreground">{t("levelsHint")}</p>
      </div>
      {rows.map((x, i) => (
        <div key={x.key} className="grid gap-2 rounded-xl bg-surface p-3" data-testid="coffer">
          {bad.has(x.key) && (
            <p className="text-[12px] text-danger" data-testid="coffer-incomplete">
              {t("cofferIncomplete")}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-semibold">{t("cofferN", { n: i + 1 })}</p>
            <Button type="button" size="icon" variant="ghost" aria-label={t("cofferRemove", { n: i + 1 })} onClick={() => remove(x.key)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
          <div className="field-row grid grid-cols-2 gap-3 min-[400px]:grid-cols-3">
            <Field id={`cf-l-${x.key}`} label={t("cofferLength")}>
              <Input inputMode="decimal" dir="ltr" value={x.l} onChange={(e) => setRow(x.key, { l: e.target.value })} />
            </Field>
            <Field id={`cf-w-${x.key}`} label={t("cofferWidth")}>
              <Input inputMode="decimal" dir="ltr" value={x.w} onChange={(e) => setRow(x.key, { w: e.target.value })} />
            </Field>
            <Field id={`cf-d-${x.key}`} label={t("cofferDrop")}>
              <Input inputMode="decimal" dir="ltr" value={x.drop} onChange={(e) => setRow(x.key, { drop: e.target.value })} />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={`cf-c-${x.key}`} className="text-[13px]">
              {t("cofferCornice")}
            </label>
            <Switch id={`cf-c-${x.key}`} checked={x.cornice} onCheckedChange={(v) => setRow(x.key, { cornice: v })} />
          </div>
        </div>
      ))}
      <Button type="button" size="sm" variant="secondary" className="w-fit" disabled={rows.length >= MAX_COFFERS} onClick={add}>
        <Plus className="size-4" /> {t("addCoffer")}
      </Button>
      {edge > 0 && (
        <p className="text-[12px] text-muted-foreground" data-testid="levels-total">
          {t("levelsTotal", { edge: fmt.number(edge, 2) })}
        </p>
      )}
      {(tooBig || error) && (
        <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="coffer-too-big">
          {tooBig ? t("cofferTooBig") : error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="rm-wc" className="text-[14px]">
          {t("wallCornice")}
        </label>
        <Switch id="rm-wc" checked={value.wall_cornice} onCheckedChange={(v) => emit({ wall: v })} />
      </div>
      <div className="field-row grid grid-cols-2 gap-3">
        <Field id="rm-frames" label={t("framesM")} optional={t("optionalShort")}>
          <Input inputMode="decimal" dir="ltr" value={frames} onChange={(e) => (setFrames(e.target.value), emit({ frames: e.target.value }))} />
        </Field>
        <Field id="rm-curtain" label={t("curtainM")} optional={t("optionalShort")}>
          <Input inputMode="decimal" dir="ltr" value={curtain} onChange={(e) => (setCurtain(e.target.value), emit({ curtain: e.target.value }))} />
        </Field>
      </div>
    </div>
  );
}
