"use client";
import { readPlanRequest } from "@/lib/client/plan-read";
import { ArrowLeft, Copy, Hammer, PaintBucket, PaintRoller, Pencil, Plus, Ruler, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { SurveySiteCard, type ReadMapLink, type ReadPlace } from "@/components/clients/survey-site";
import { SurveyFacadeImport, useFacadeName } from "@/components/clients/survey-facade-import";
import { facadeArea, facadesTotal, type Facade } from "@/lib/survey/facade";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, str, useActionRunner, useListSep, useUnitText } from "@/components/forms/form-kit";
import { DocNo } from "@/components/doc-no";
import { Pills } from "./pills";
import { SurveyAiDraft } from "./survey-ai-draft";
import { SurveyBulkRooms } from "./survey-bulk-rooms";
import { SurveyPlanImport, type PlanReading } from "./survey-plan-import";
import { CeilingLevelsEditor } from "./ceiling-levels-editor";
import { RoomShapeEditor } from "./room-shape-editor";
import { isShaped } from "@/lib/survey/shape";
import { roomSize } from "@/lib/survey/plan";
import { Badge } from "@/components/ui/badge";
import { DECISION_TONE } from "@/lib/portal-flow";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import type { SurveyDetail } from "@/lib/data/clients";
import { DeleteRecord } from "@/components/forms/delete-record";
import { surveyDeleteBlock } from "@/lib/deletion";
import type { SurveyDraftResult } from "@/lib/survey/ai-draft";
import { PRESETS, type Quantities, type ServiceKind } from "@/lib/pricing";
import { roomCeiling, roomWalls, surveyGaps, surveyQuantities, type BoardType, type SurveyMode, type SurveyRoom, type SurveyTotals, type WallZone } from "@/lib/survey";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

type Act = (i: Record<string, unknown>) => Promise<ActionResult>;

/** rows of number fields that always fill the row (no field left alone on a line), labels lined up at the bottom */
const ROW3 = "field-row grid-cols-3 gap-x-2 gap-y-3 sm:gap-x-3";
const ROW4 = "field-row grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-4 sm:gap-x-3";

export function SurveyView({
  detail,
  canManage,
  canQuote,
  actions,
  base = "",
  aiSample,
  planSample,
  siteActions,
  facadeSample,
}: {
  /** design preview only: what the façade reading shows */
  facadeSample?: Facade[];
  /** design preview only: the site card's actions (the rest of the page stays in preview mode) */
  siteActions?: { saveSite?: Act; readLink?: ReadMapLink; readPlace?: ReadPlace };
  /** design preview only: what the plan reading shows */
  planSample?: (PlanReading & { page: number })[];
  /** design preview only: what the AI draft dialog shows */
  aiSample?: SurveyDraftResult;
  base?: string;
  detail: SurveyDetail;
  canManage: boolean;
  canQuote: boolean;
  /** deleteSurvey: owner only (detail.canDelete) */
  actions?: { saveSurvey: Act; saveRoom: Act; deleteRoom: Act; draftAi?: (fd: FormData) => Promise<ActionResult<SurveyDraftResult>>; readPlan?: boolean; bulkRooms?: (input: Record<string, unknown>) => Promise<ActionResult<{ n: number }>>; deleteSurvey?: Act; saveSite?: Act; readLink?: ReadMapLink; readPlace?: ReadPlace; readFacade?: (fd: FormData) => Promise<ActionResult<Facade>>; saveFacades?: (input: { id: string; facades: Facade[] | null }) => Promise<ActionResult<{ facade: number }>> };
}) {
  const unitText = useUnitText();
  const t = useTranslations("survey");
  const listSep = useListSep();
  const td = useTranslations("deletion");
  const tc = useTranslations("common");
  const tq = useTranslations("quotes");
  const { fmt } = useFormatter();
  const router = useRouter();
  const { run, pending, fieldText } = useActionRunner();
  const { survey, client, rooms } = detail;

  const [mode, setMode] = React.useState<SurveyMode>(survey.mode);
  const [totals, setTotals] = React.useState<SurveyTotals>(survey.totals);
  // façades approved from the elevations (kept for review; their paint area = the façade total)
  const [facades, setFacades] = React.useState<Facade[] | null>(survey.facades ?? null);
  const [meta, setMeta] = React.useState({ title: survey.title ?? "", visit_date: survey.visit_date ?? "", visit_time: survey.visit_time?.slice(0, 5) ?? "", notes: survey.notes ?? "" });
  const [dirty, setDirty] = React.useState(false);
  const [room, setRoom] = React.useState<Partial<SurveyRoom> | null>(null);
  // «+ تجويف 1.30 × 0.55 · ركن مقصوص · مفتوح 1.50 م»: what makes a room more than its rectangle
  const shapeSummary = (r: SurveyRoom) =>
    [
      ...(r.parts ?? []).map((p) => t(p.kind === "add" ? "shapeAdd" : "shapeCut", { l: fmt.number(p.length, 2), w: fmt.number(p.width, 2) })),
      ...((r.open_m ?? 0) > 0 ? [t("shapeOpen", { m: fmt.number(r.open_m!, 2) })] : []),
      ...(r.area_m2 != null || r.perimeter_m != null ? [t("shapeOwn")] : []),
    ].join(" · ");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  // re-mounts the totals inputs when the AI draft fills them
  const [totalsKey, setTotalsKey] = React.useState(0);
  const aiDraft = canManage && (
    <SurveyAiDraft
      surveyId={survey.id}
      draft={actions?.draftAi}
      addRoom={actions?.saveRoom}
      preview={!actions}
      sample={aiSample}
      onTotals={
        mode === "total"
          ? (x) => {
              setTotals((s) => ({ ...s, ...x }));
              setDirty(true);
              setTotalsKey((k) => k + 1);
            }
          : undefined
      }
    />
  );

  const setTotal = (k: keyof SurveyTotals) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const n = toNumber(e.target.value);
    setTotals((s) => ({ ...s, [k]: typeof n === "number" && n >= 0 ? n : undefined }));
    setDirty(true);
  };
  const tot = (k: Exclude<keyof SurveyTotals, "hatches" | "gypsumRooms">, label: string, suffix?: string, integer?: boolean) => (
    <Field id={`t-${k}`} label={label}>
      <NumberInput id={`t-${k}`} defaultValue={(totals[k] as number | undefined) ?? ""} onChange={setTotal(k)} suffix={suffix} disabled={!canManage} inputMode={integer ? "numeric" : "decimal"} />
    </Field>
  );

  const saveSurvey = () =>
    run(
      actions &&
        (() =>
          actions.saveSurvey({
            id: survey.id,
            title: meta.title || null,
            mode,
            visit_date: meta.visit_date || null,
            visit_time: meta.visit_time || null,
            notes: meta.notes || null,
            totals: Object.fromEntries(Object.entries(totals).filter(([, v]) => v !== undefined && v !== null)),
          })),
      { onSuccess: () => setDirty(false) },
    );

  const quantities: Record<ServiceKind, Quantities> = {
    gypsum: surveyQuantities("gypsum", mode, rooms, totals),
    interior: surveyQuantities("interior", mode, rooms, totals),
    exterior: surveyQuantities("exterior", mode, rooms, totals),
  };

  function roomDialog() {
    const r = room!;
    return (
      <FormDialog
        open
        onOpenChange={(v) => !v && (setRoom(null), setErrors({}))}
        title={r.id ? t("editRoom") : t("newRoom")}
        pending={pending}
        onSubmit={(fd) => {
          // a coffer row left half-typed is said, never dropped silently
          if (r.gypsum_ceiling && (r as { incomplete?: boolean }).incomplete) return setErrors({ levels: "cofferIncomplete" });
          return run(
            actions &&
              (() =>
                actions.saveRoom({
                  ...(r.id ? { id: r.id } : {}),
                  survey_id: survey.id,
                  name: str(fd, "name"),
                  unit_label: str(fd, "unit_label") || null,
                  length_m: str(fd, "length_m"),
                  width_m: str(fd, "width_m"),
                  height_m: str(fd, "height_m"),
                  openings_m2: str(fd, "openings_m2") || "0",
                  gypsum_ceiling: !!r.gypsum_ceiling,
                  ceiling_board: r.ceiling_board ?? "normal",
                  paint_walls: r.paint_walls ?? true,
                  paint_ceiling: r.paint_ceiling ?? true,
                  wall_zone: r.wall_zone ?? "normal",
                  c_along: r.gypsum_ceiling ? (r.c_along ?? null) : null,
                  parts: r.parts ?? [],
                  open_m: r.open_m ?? 0,
                  area_m2: r.area_m2 ?? null,
                  perimeter_m: r.perimeter_m ?? null,
                  levels: r.levels ?? [],
                  wall_cornice: !!r.wall_cornice,
                  frames_m: r.frames_m ?? 0,
                  curtain_m: r.curtain_m ?? 0,
                  sort_order: r.id ? undefined : rooms.length,
                })),
            {
              // a coffer's own field (levels.0.drop) is said on the coffers' block
              onFieldErrors: (e) => setErrors(Object.fromEntries(Object.entries(e).map(([k, v]) => [k.startsWith("levels.") ? "levels" : k, v]))),
              onSuccess: () => (setRoom(null), setErrors({})),
            },
          );
        }}
      >
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <Field id="rm-name" label={t("roomName")} error={fieldText(errors.name)}>
            <Input name="name" defaultValue={r.name ?? ""} placeholder={t("roomNamePh")} autoFocus />
          </Field>
          <Field id="rm-unit" label={t("unitLabel")} optional={tc("optional")}>
            <Input name="unit_label" defaultValue={r.unit_label ?? ""} placeholder={t("unitLabelPh")} />
          </Field>
        </div>
        <div className="field-row grid grid-cols-3 gap-3">
          <Field id="rm-l" label={t("length")} error={fieldText(errors.length_m)}>
            <NumberInput name="length_m" defaultValue={r.length_m ?? ""} suffix="m" onChange={(e) => setRoom({ ...r, length_m: roomSize(e.currentTarget.value, 200) ?? undefined })} />
          </Field>
          <Field id="rm-w" label={t("width")} error={fieldText(errors.width_m)}>
            <NumberInput name="width_m" defaultValue={r.width_m ?? ""} suffix="m" onChange={(e) => setRoom({ ...r, width_m: roomSize(e.currentTarget.value, 200) ?? undefined })} />
          </Field>
          <Field id="rm-h" label={t("height")} error={fieldText(errors.height_m)}>
            <NumberInput name="height_m" defaultValue={r.height_m ?? 3} suffix="m" />
          </Field>
        </div>
        <Field id="rm-o" label={t("openings")} hint={t("openingsHint")} error={fieldText(errors.openings_m2)}>
          <NumberInput name="openings_m2" defaultValue={r.openings_m2 ?? ""} suffix="m²" />
        </Field>
        <RoomShapeEditor
          length={r.length_m ?? null}
          width={r.width_m ?? null}
          value={{ parts: r.parts ?? [], open_m: r.open_m ?? 0, area_m2: r.area_m2 ?? null, perimeter_m: r.perimeter_m ?? null }}
          onChange={(v) => setRoom({ ...r, ...v })}
        />

        <div className="grid gap-3 rounded-2xl bg-surface-sunken/70 p-4">
          <p className="text-[13px] font-bold">{t("appliesHere")}</p>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="rm-g" className="text-[14px]">
              {t("gypsumCeiling")}
            </label>
            <Switch id="rm-g" checked={!!r.gypsum_ceiling} onCheckedChange={(v) => setRoom({ ...r, gypsum_ceiling: v })} />
          </div>
          {r.gypsum_ceiling && (
            <>
              <Pills label={t("boardType")} value={(r.ceiling_board ?? "normal") as BoardType} options={["normal", "moisture", "fire"] as const} render={(b) => t(`board_${b}`)} onChange={(b) => setRoom({ ...r, ceiling_board: b })} />
              <p className="text-[13px] font-semibold">{t("cAlong")}</p>
              <Pills label={t("cAlong")} value={r.c_along ?? "auto"} options={["auto", "length", "width"] as const} render={(d) => t(`cAlong_${d}`)} onChange={(d) => setRoom({ ...r, c_along: d === "auto" ? null : d })} />
              <p className="text-[12px] text-muted-foreground">{t("cAlongHint")}</p>
              <CeilingLevelsEditor
                length={r.length_m ?? null}
                width={r.width_m ?? null}
                value={{ levels: r.levels ?? [], wall_cornice: !!r.wall_cornice, frames_m: r.frames_m ?? 0, curtain_m: r.curtain_m ?? 0 }}
                onChange={(v) => setRoom({ ...r, ...v })}
                error={fieldText(errors.levels)}
              />
            </>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <label htmlFor="rm-pw" className="text-[14px]">
              {t("paintWalls")}
            </label>
            <Switch id="rm-pw" checked={r.paint_walls ?? true} onCheckedChange={(v) => setRoom({ ...r, paint_walls: v })} />
          </div>
          {(r.paint_walls ?? true) && (
            <Pills label={t("wallZone")} value={(r.wall_zone ?? "normal") as WallZone} options={["normal", "wet", "decorative"] as const} render={(z) => t(`zone_${z}`)} onChange={(z) => setRoom({ ...r, wall_zone: z })} />
          )}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <label htmlFor="rm-pc" className="text-[14px]">
              {t("paintCeiling")}
            </label>
            <Switch id="rm-pc" checked={r.paint_ceiling ?? true} onCheckedChange={(v) => setRoom({ ...r, paint_ceiling: v })} />
          </div>
        </div>
      </FormDialog>
    );
  }

  const SERVICES: { kind: ServiceKind; icon: React.ReactNode }[] = [
    { kind: "gypsum", icon: <Hammer className="size-4" /> },
    { kind: "interior", icon: <PaintRoller className="size-4" /> },
    { kind: "exterior", icon: <PaintBucket className="size-4" /> },
  ];

  return (
    <div className="grid gap-6">
      <Link href={`${base}/clients/${client.number}`} className="inline-flex w-fit items-center gap-1.5 text-[14px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:rotate-180" /> {client.name}
      </Link>

      <section className="grid gap-4 rounded-3xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-latin text-[12px] text-muted-foreground"><bdi dir="ltr" className="whitespace-nowrap">{survey.number}</bdi></p>
            {detail.canDelete && (
              <DeleteRecord
                label={td("deleteSurvey")}
                title={td("surveyTitle", { number: ltr(survey.number) })}
                body={td("surveyBody", { rooms: rooms.length })}
                block={surveyDeleteBlock({ quotes: detail.quotes ?? 0 })}
                action={actions?.deleteSurvey && (() => actions.deleteSurvey!({ id: survey.id }))}
                to={`${base}/clients/${client.number}`}
              />
            )}
          </div>
          <Segmented
            name={t("mode")}
            value={mode}
            onChange={(m) => (setMode(m), setDirty(true))}
            options={[
              { value: "rooms", label: t("modeRooms") },
              { value: "total", label: t("modeTotal") },
            ]}
          />
        </div>
        <div className="field-row grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(11rem,14rem)_minmax(9rem,11rem)]">
          <Field id="sv-title" label={t("title")} optional={tc("optional")} className="sm:col-span-2 xl:col-span-1">
            <Input value={meta.title} onChange={(e) => (setMeta({ ...meta, title: e.target.value }), setDirty(true))} placeholder={t("titlePh")} disabled={!canManage} />
          </Field>
          <Field id="sv-date" label={t("visitDate")}>
            <Input type="date" value={meta.visit_date} onChange={(e) => (setMeta({ ...meta, visit_date: e.target.value }), setDirty(true))} disabled={!canManage} />
          </Field>
          <Field id="sv-time" label={t("visitTime")}>
            <Input type="time" value={meta.visit_time} onChange={(e) => (setMeta({ ...meta, visit_time: e.target.value }), setDirty(true))} disabled={!canManage} />
          </Field>
        </div>
      </section>

      {detail.request && (
        <p className="rounded-2xl bg-primary-soft/60 px-4 py-3 text-[14px] leading-relaxed">
          {t("fromRequest")}{" "}
          <Link href={`${base}/clients/requests?r=${detail.request.number}`} className="font-semibold text-primary hover:underline">
            <DocNo>{detail.request.number}</DocNo>
          </Link>
          {" — "}
          {detail.request.services.map((s) => detail.request!.serviceNames[s] ?? s).join(listSep)}
        </p>
      )}

      <SurveySiteCard survey={survey} client={client} project={detail.project} canOpenProject={detail.canOpenProject} sentContract={detail.sentContract} canOpenContract={detail.canOpenContract} base={base} canManage={canManage} save={(actions ?? siteActions)?.saveSite} readLink={(actions ?? siteActions)?.readLink} readPlace={(actions ?? siteActions)?.readPlace} />

      {mode === "rooms" && (
        <section className="grid gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-[17px] font-bold">
              <Ruler className="size-5 text-muted-foreground" /> {t("rooms")}
            </h3>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <SurveyPlanImport surveyId={survey.id} readPlan={actions?.readPlan ? readPlanRequest : undefined} addRoom={actions?.saveRoom} usualHeight={rooms.at(-1)?.height_m ?? null} preview={!actions} sample={planSample} />
                {aiDraft}
                <SurveyBulkRooms surveyId={survey.id} rooms={rooms} bulk={actions?.bulkRooms} />
                <Button size="sm" onClick={() => setRoom({ height_m: rooms.at(-1)?.height_m ?? 3, paint_walls: true, paint_ceiling: true })}>
                  <Plus /> {t("addRoom")}
                </Button>
              </div>
            )}
          </div>
          {rooms.length === 0 && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground">{t("noRooms")}</p>}
          <ul className="grid gap-2 md:grid-cols-2">
            {rooms.map((r) => (
              <li key={r.id} className="grid gap-2 rounded-2xl border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[15px] font-bold">
                      {r.name}
                      {r.unit_label && <span className="ms-2 text-[12px] font-normal text-muted-foreground">{r.unit_label}</span>}
                    </p>
                    <p className="font-latin text-[13px] text-muted-foreground" dir="ltr">
                      {fmt.number(r.length_m, 2)} × {fmt.number(r.width_m, 2)} × {fmt.number(r.height_m, 2)} m
                    </p>
                    {isShaped(r) && <p className="text-[12px] text-muted-foreground" data-testid="room-shaped">{shapeSummary(r)}</p>}
                  </div>
                  {canManage && (
                    <div className="flex">
                      <Button variant="ghost" size="icon-sm" aria-label={t("editRoom")} onClick={() => setRoom(r)}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={t("duplicateRoom")} onClick={() => setRoom({ ...r, id: undefined, name: `${r.name} 2` })}>
                        <Copy />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={t("deleteRoom")} onClick={() => run(actions && (() => actions.deleteRoom({ id: r.id })))}>
                        <Trash2 />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {r.gypsum_ceiling && <Badge tone="primary">{t("gypsumBadge", { type: t(`board_${r.ceiling_board}`) })}</Badge>}
                  {r.gypsum_ceiling && r.c_along && <Badge>{t("cAlongBadge", { dir: t(`cAlong_${r.c_along}`) })}</Badge>}
                  {r.gypsum_ceiling && (r.levels?.length ?? 0) > 0 && <Badge>{t("levelsBadge", { n: r.levels!.length })}</Badge>}
                  {r.gypsum_ceiling && (r.wall_cornice || r.levels?.some((c) => c.cornice)) && <Badge>{t("corniceBadge")}</Badge>}
                  {r.gypsum_ceiling && (r.frames_m ?? 0) > 0 && <Badge>{t("framesBadge", { m: fmt.number(r.frames_m!, 1) })}</Badge>}
                  {r.gypsum_ceiling && (r.curtain_m ?? 0) > 0 && <Badge>{t("curtainBadge", { m: fmt.number(r.curtain_m!, 1) })}</Badge>}
                  {r.paint_walls && <Badge tone={r.wall_zone === "normal" ? "neutral" : "info"}>{t("wallsBadge", { area: fmt.number(roomWalls(r), 1), zone: t(`zone_${r.wall_zone}`) })}</Badge>}
                  {r.paint_ceiling && <Badge>{t("ceilingBadge", { area: fmt.number(roomCeiling(r), 1) })}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section key={totalsKey} className="grid gap-4 rounded-3xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[17px] font-bold">{mode === "rooms" ? t("extrasTitle") : t("totalsTitle")}</h3>
          {mode === "total" && aiDraft}
        </div>
        {/* one block per service, stacked; inside, fields flow in columns wide enough to read a whole number */}
        <div className="grid gap-5 divide-y divide-border/60 [&>*:not(:first-child)]:pt-5">
          <div className="grid gap-3">
            <p className="flex items-center gap-2 text-[14px] font-bold"><Hammer className="size-4" /> {t("svc_gypsum")}</p>
            {mode === "total" && (
              <div className={ROW3}>
                {tot("ceilNormal", t("board_normal"), "m²")}
                {tot("ceilMoisture", t("board_moisture"), "m²")}
                {tot("ceilFire", t("board_fire"), "m²")}
              </div>
            )}
            <div className={ROW3}>
              {tot("partitions", t("partitions"), "m²")}
              {tot("troughM", t("trough"), "m")}
              {tot("shadowM", t("shadow"), "m")}
              {tot("levelEdgeM", t("levelEdgeTotal"), "m")}
              <Field id="t-levelDrop" label={t("levelDropTotal")} error={(totals.levelEdgeM ?? 0) > 0 && !(totals.levelDrop ?? 0) ? fieldText("levelDropNeeded") : undefined}>
                <NumberInput
                  id="t-levelDrop"
                  defaultValue={totals.levelDrop ? Math.round(totals.levelDrop * 1000) / 10 : ""}
                  suffix="cm"
                  disabled={!canManage}
                  onChange={(e) => {
                    // typed in cm (as on the room), kept in metres (≤ 1.5 m)
                    const n = toNumber(e.target.value);
                    setTotals((x) => ({ ...x, levelDrop: typeof n === "number" && n > 0 ? Math.min(150, n) / 100 : undefined }));
                    setDirty(true);
                  }}
                />
              </Field>
              {tot("corniceM", t("corniceTotal"), "m")}
              {tot("frameM", t("framesM"), "m")}
              {tot("curtainM", t("curtainM"), "m")}
            </div>
            <p className="text-[13px] text-muted-foreground">{t("hatches")}</p>
            <div className="field-row grid-cols-5 gap-x-1.5 sm:gap-x-3">
              {PRESETS.hatches.map((h) => (
                <Field key={h} id={`h-${h}`} label={<span className="font-latin">{h.replace("x", "×")}</span>}>
                  <NumberInput
                    id={`h-${h}`}
                    defaultValue={totals.hatches?.[h] || ""}
                    disabled={!canManage}
                    inputMode="numeric"
                    onChange={(e) => {
                      const v = toNumber(e.target.value);
                      setTotals((s) => ({ ...s, hatches: { ...(s.hatches ?? {}), [h]: typeof v === "number" ? Math.max(0, Math.round(v)) : 0 } }));
                      setDirty(true);
                    }}
                  />
                </Field>
              ))}
            </div>
          </div>
          <div className="grid gap-3">
            <p className="flex items-center gap-2 text-[14px] font-bold"><PaintRoller className="size-4" /> {t("svc_interior")}</p>
            {mode === "total" && (
              <div className={ROW4}>
                {tot("walls", t("walls"), "m²")}
                {tot("ceilings", t("ceilings"), "m²")}
                {tot("wet", t("wet"), "m²")}
                {tot("decorative", t("decorative"), "m²")}
              </div>
            )}
            <div className={ROW3}>
              {tot("colours", t("colours"), undefined, true)}
              {tot("ceilingColours", t("ceilingColours"), undefined, true)}
              {tot("crackM", t("cracks"), "m")}
            </div>
          </div>
          <div className="grid gap-3">
            <p className="flex items-center gap-2 text-[14px] font-bold"><PaintBucket className="size-4" /> {t("svc_exterior")}</p>
            <div className={ROW3}>
              {tot("facade", t("facade"), "m²")}
              {tot("extColours", t("colours"), undefined, true)}
              {tot("scaffoldDays", t("scaffoldDays"), undefined, true)}
            </div>
            {canManage && (
              <SurveyFacadeImport
                surveyId={survey.id}
                readFacade={actions?.readFacade}
                save={actions?.saveFacades}
                saved={facades}
                preview={!actions}
                sample={facadeSample}
                onSaved={(area, list) => {
                  // the page's own state follows, so a later «حفظ» keeps the approved area
                  // (removing the reading keeps the typed area)
                  if (area != null) {
                    setTotals((s) => ({ ...s, facade: area }));
                    setTotalsKey((k) => k + 1);
                  }
                  setFacades(list);
                }}
              />
            )}
            {!!facades?.length && <FacadeSummary facades={facades} typed={totals.facade} frozen={detail.project ?? detail.sentContract ?? null} />}
          </div>
        </div>
        <Field id="sv-notes" label={t("notes")} optional={tc("optional")}>
          <Textarea value={meta.notes} onChange={(e) => (setMeta({ ...meta, notes: e.target.value }), setDirty(true))} rows={2} disabled={!canManage} />
        </Field>
        {canManage && (
          <div className="flex items-center gap-3">
            <Button loading={pending} onClick={saveSurvey} disabled={!dirty}>
              {t("save")}
            </Button>
            {dirty && <span className="text-[13px] text-warning">{t("unsaved")}</span>}
          </div>
        )}
      </section>

      <section className="grid gap-3">
        <h3 className="text-[17px] font-bold">{t("summary")}</h3>
        <div className="grid gap-3 md:grid-cols-3">
          {SERVICES.map(({ kind, icon }) => {
            const q = quantities[kind];
            const gaps = surveyGaps(kind, q);
            const rows: [string, number, string][] =
              kind === "gypsum"
                ? [[t("board_normal"), q.ceilNormal, "m²"], [t("board_moisture"), q.ceilMoisture, "m²"], [t("board_fire"), q.ceilFire, "m²"], [t("partitions"), q.partitions, "m²"]]
                : kind === "interior"
                  ? [[t("walls"), q.walls, "m²"], [t("ceilings"), q.ceilings, "m²"], [t("wet"), q.wet, "m²"], [t("decorative"), q.decorative, "m²"]]
                  : [[t("facade"), q.facade, "m²"]];
            return (
              <div key={kind} className={cn("grid content-start gap-2 rounded-2xl border bg-surface p-4", gaps.length ? "border-border opacity-70" : "border-primary/30")}>
                <p className="flex items-center gap-2 text-[15px] font-bold">
                  {icon} {t(`svc_${kind}`)}
                </p>
                <dl className="grid gap-1 text-[13px]">
                  {rows.map(([label, v, u]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-latin tabular-nums">
                        {fmt.number(v, 1)} {unitText(u)}
                      </dd>
                    </div>
                  ))}
                </dl>
                {canQuote && !gaps.length && (
                  <Button
                    size="sm"
                    variant={(detail.builtQuotes ?? []).some((q) => q.service === kind) ? "secondary" : "primary"}
                    className="mt-1"
                    disabled={dirty}
                    title={dirty ? t("saveFirst") : undefined}
                    onClick={() => router.push(`${base}/quotations/new?survey=${survey.number}&service=${kind}`)}
                  >
                    {(detail.builtQuotes ?? []).some((q) => q.service === kind) ? t("priceAgain", { service: t(`svc_${kind}`) }) : t("priceIt", { service: t(`svc_${kind}`) })}
                  </Button>
                )}
                {gaps.length > 0 && <p className="text-[12px] text-muted-foreground">{t(`gap_${gaps[0]}`)}</p>}
              </div>
            );
          })}
        </div>
        {(detail.builtQuotes ?? []).length > 0 && (
          // quotes already priced from this survey (quotes.view): open them before making another
          <div className="grid gap-1.5 rounded-2xl border border-border bg-surface p-4 text-[13px]">
            <p className="text-[12px] text-muted-foreground">{t("builtQuotes")}</p>
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
              {detail.builtQuotes!.map((q) => (
                <li key={q.number} data-testid={`survey-quotes-${q.service}`}>
                  <Link href={`${base}/quotations/${q.number}`} className="flex flex-wrap items-center gap-1.5 hover:text-primary">
                    <span className="font-bold">{t(`svc_${q.service}`)}</span>
                    <DocNo>{q.number}</DocNo>
                    <span className="text-muted-foreground">{tq(`status_${q.status}`)}</span>
                    {q.clientDecision && <Badge tone={DECISION_TONE[q.clientDecision]}>{tq(`decision_${q.clientDecision}`)}</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {room && roomDialog()}
    </div>
  );
}

/** The approved façades under the exterior totals: each one's paint area; a typed total that differs is said. */
function FacadeSummary({ facades, typed, frozen }: { facades: Facade[]; typed: number | undefined; frozen: string | null }) {
  const t = useTranslations("survey");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const facadeName = useFacadeName();
  const total = facadesTotal(facades);
  return (
    <div className="grid gap-1 rounded-xl bg-surface-sunken/60 px-3 py-2 text-[13px]" data-testid="facade-summary">
      <p className="font-semibold">{t("facadeFromPlan")}</p>
      <ul className="grid gap-0.5">
        {facades.filter((f) => f.include).map((f) => (
          <li key={f.code} className="flex justify-between gap-3">
            <span>{facadeName(f)}</span>
            <span className="font-latin tabular-nums">
              {fmt.number(facadeArea(f).paint, 2)} {unitText("m2")}
            </span>
          </li>
        ))}
      </ul>
      {typed != null && Math.abs(typed - total) > 0.01 && <p className="text-warning">{t("facadeManualDiff", { area: fmt.number(total, 2) })}</p>}
      {/* a quote / contract already sent keeps the area it was priced with until it is priced again */}
      {frozen && <p className="text-muted-foreground">{t("facadeFrozen", { number: ltr(frozen) })}</p>}
    </div>
  );
}
