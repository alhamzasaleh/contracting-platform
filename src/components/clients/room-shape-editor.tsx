"use client";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { roomSize } from "@/lib/survey/plan";
import { MAX_PARTS, partsFit, roomArea, roomPerimeter, type RoomPart, type RoomShape } from "@/lib/survey/shape";
import { Pills } from "./pills";

export type ShapeValue = Pick<RoomShape, "parts" | "open_m" | "area_m2" | "perimeter_m">;

type Row = { key: number; kind: RoomPart["kind"]; length: string; width: string; open: string; openTouched: boolean };

const text = (v: number | null | undefined) => (v == null || v === 0 ? "" : String(v));

/**
 * A room that isn't a plain rectangle (owner, Dec 2026): its parts — a recess, an L leg, an open
 * dressing area (`add`, with the metres of its side on the room that have no wall) or a corner cut at
 * an angle (`cut`) —, the metres of its sides open to another space, and for a curved room the
 * owner's own area and wall length. The ceiling and wall length follow live.
 */
export function RoomShapeEditor({ length, width, value, onChange }: { length: number | null; width: number | null; value: ShapeValue; onChange: (v: ShapeValue) => void }) {
  const t = useTranslations("survey");
  const { fmt } = useFormatter();
  // row keys: the saved parts take 0…n−1, new rows count on from there
  const keyRef = React.useRef((value.parts ?? []).length);
  const [rows, setRows] = React.useState<Row[]>(() =>
    (value.parts ?? []).map((p, i) => ({ key: i, kind: p.kind, length: text(p.length), width: text(p.width), open: text(p.open), openTouched: true })),
  );
  const [openM, setOpenM] = React.useState(text(value.open_m));
  const [area, setArea] = React.useState(text(value.area_m2));
  const [perimeter, setPerimeter] = React.useState(text(value.perimeter_m));
  const [curved, setCurved] = React.useState(value.area_m2 != null || value.perimeter_m != null);

  const emit = (next: { rows?: Row[]; openM?: string; area?: string; perimeter?: string; curved?: boolean }) => {
    const r = next.rows ?? rows;
    const c = next.curved ?? curved;
    const parts: RoomPart[] = r.flatMap((x) => {
      const l = roomSize(x.length, 200);
      const w = roomSize(x.width, 200);
      if (l == null || w == null) return [];
      const o = x.kind === "add" ? (roomSize(x.open, 200) ?? 0) : 0;
      return [{ kind: x.kind, length: l, width: w, open: Math.min(o, Math.max(l, w)) }];
    });
    onChange({
      parts,
      open_m: roomSize(next.openM ?? openM, 400) ?? 0,
      area_m2: c ? roomSize(next.area ?? area, 40000) : null,
      perimeter_m: c ? roomSize(next.perimeter ?? perimeter, 4000) : null,
    });
  };
  const setRow = (key: number, patch: Partial<Row>) => {
    const next = rows.map((x) => {
      if (x.key !== key) return x;
      const y = { ...x, ...patch };
      // an added part joins the room by its length unless the owner says otherwise
      if (!y.openTouched && y.kind === "add" && patch.length !== undefined) y.open = patch.length;
      return y;
    });
    setRows(next);
    emit({ rows: next });
  };
  const add = (kind: RoomPart["kind"]) => {
    const next = [...rows, { key: keyRef.current++, kind, length: "", width: "", open: "", openTouched: false }];
    setRows(next);
    emit({ rows: next });
  };
  const remove = (key: number) => {
    const next = rows.filter((x) => x.key !== key);
    setRows(next);
    emit({ rows: next });
  };

  const shape = length && width ? { length_m: length, width_m: width, ...value } : null;
  const tooBig = !!shape && !partsFit(shape);

  return (
    <div className="grid gap-3 rounded-2xl border border-border p-4" data-testid="room-shape">
      <div>
        <p className="text-[13px] font-bold">{t("shapeTitle")}</p>
        <p className="text-[12px] text-muted-foreground">{t("shapeHint")}</p>
      </div>
      {rows.map((x, i) => (
        <div key={x.key} className="grid gap-2 rounded-xl bg-surface-sunken/70 p-3" data-testid="shape-part">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pills label={t("partKind")} value={x.kind} options={["add", "cut"] as const} render={(k) => t(`part_${k}`)} onChange={(k) => setRow(x.key, { kind: k })} />
            <Button type="button" size="icon" variant="ghost" aria-label={t("partRemove", { n: i + 1 })} onClick={() => remove(x.key)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
          <div className="field-row grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field id={`sp-l-${x.key}`} label={t(x.kind === "cut" ? "cutLegA" : "partLength")}>
              <Input inputMode="decimal" dir="ltr" value={x.length} onChange={(e) => setRow(x.key, { length: e.target.value })} />
            </Field>
            <Field id={`sp-w-${x.key}`} label={t(x.kind === "cut" ? "cutLegB" : "partWidth")}>
              <Input inputMode="decimal" dir="ltr" value={x.width} onChange={(e) => setRow(x.key, { width: e.target.value })} />
            </Field>
            {x.kind === "add" && (
              <Field id={`sp-o-${x.key}`} label={t("partOpen")} hint={t("partOpenHint")}>
                <Input inputMode="decimal" dir="ltr" value={x.open} onChange={(e) => setRow(x.key, { open: e.target.value, openTouched: true })} />
              </Field>
            )}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={rows.length >= MAX_PARTS} onClick={() => add("add")}>
          <Plus className="size-4" /> {t("addPart")}
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={rows.length >= MAX_PARTS} onClick={() => add("cut")}>
          <Plus className="size-4" /> {t("addCut")}
        </Button>
      </div>
      <Field id="sp-open" label={t("openSides")} hint={t("openSidesHint")} optional={t("optionalShort")}>
        <Input inputMode="decimal" dir="ltr" value={openM} onChange={(e) => (setOpenM(e.target.value), emit({ openM: e.target.value }))} />
      </Field>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={curved} onChange={(e) => (setCurved(e.target.checked), emit({ curved: e.target.checked }))} />
        {t("curvedRoom")}
      </label>
      {curved && (
        <div className="field-row grid grid-cols-2 gap-3">
          <Field id="sp-area" label={t("ownArea")}>
            <Input inputMode="decimal" dir="ltr" value={area} onChange={(e) => (setArea(e.target.value), emit({ area: e.target.value }))} />
          </Field>
          <Field id="sp-per" label={t("ownPerimeter")}>
            <Input inputMode="decimal" dir="ltr" value={perimeter} onChange={(e) => (setPerimeter(e.target.value), emit({ perimeter: e.target.value }))} />
          </Field>
        </div>
      )}
      {tooBig && (
        <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="shape-too-big">
          {t("partsTooBig")}
        </p>
      )}
      {shape && (
        <p className="text-[13px] text-muted-foreground" data-testid="shape-total">
          {t("shapeTotal", { area: fmt.number(roomArea(shape), 2), perimeter: fmt.number(roomPerimeter(shape), 2) })}
        </p>
      )}
    </div>
  );
}
