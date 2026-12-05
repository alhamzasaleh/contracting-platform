"use client";
import { CircleAlert, CircleCheck, FileScan, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NumberInput, useListSep } from "@/components/forms/form-kit";
import { Field } from "@/components/ui/field";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { runPool, type PoolOutcome } from "@/lib/pool";
import { canMerge, joinServing, markRepeats, mergeInto, mergeTargetIndex, planRoomName, roomSize, PLAN_MAX_BYTES, PLAN_PARALLEL, type PlanRoom, type cleanPlanDraft } from "@/lib/survey/plan";
import { roomArea, roomPerimeter } from "@/lib/survey/shape";
import { RoomShapeEditor } from "./room-shape-editor";
import { RoomSketch } from "./room-sketch";
import { cn } from "@/lib/utils";

export type PlanReading = ReturnType<typeof cleanPlanDraft>;
type Row = PlanRoom & { key: number; repeated: boolean; pick: boolean; saved?: boolean; area_m2?: number | null; perimeter_m?: number | null; /** bumped when a merge changes the parts (the shape editor starts again from them) */ version?: number; /** the reviewer opened a room the AI was sure of */ editing?: boolean };
type Floor = { floor: string; page: number; height: number | null; rows: Row[]; conflicts: string[] };
type Found = { page: number; title: string; rooms: number; pick: boolean };
type Step = { kind: "file" } | { kind: "sheets"; found: Found[]; pages: number } | { kind: "review"; floors: Floor[]; failed: number[] };

/**
 * «قراءة من المخطط»: the owner picks the architect's PDF (≤ 60 MB, opened on the device), ticks the
 * floor-plan sheets found in it, the AI reads each sheet's rooms, and he reviews the sizes floor by
 * floor (⚠ open spaces / sizes not found printed / a room repeated on another sheet) before adding them.
 */
export function SurveyPlanImport({
  surveyId,
  readPlan,
  addRoom,
  usualHeight,
  preview,
  sample,
}: {
  surveyId: string;
  readPlan?: (fd: FormData, signal?: AbortSignal) => Promise<ActionResult<PlanReading>>;
  addRoom?: (room: Record<string, unknown>) => Promise<ActionResult>;
  usualHeight: number | null;
  preview?: boolean;
  /** design preview: the review step with sample sheets */
  sample?: (PlanReading & { page: number })[];
}) {
  const t = useTranslations("survey");
  const tErr = useTranslations("errors");
  const failure = useFailureText();
  const sep = useListSep();
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState(false);
  const [step, setStep] = React.useState<Step>({ kind: "file" });
  const [busy, setBusy] = React.useState<string | null>(null);
  const doc = React.useRef<{ doc: import("pdfjs-dist").PDFDocumentProxy; sheets: import("@/lib/client/plan-pdf").FoundSheet[] } | null>(null);

  // one open PDF at a time (a 60 MB plan is heavy on an iPad): freed on close, on a new file and on leaving the page
  // stops waiting for sheets still being read when the dialog is left or another file is opened
  const reading = React.useRef<AbortController | null>(null);
  // the plan around each room, drawn once per file and one at a time (an iPad renders slowly)
  const crops = React.useRef<{ queue: Promise<unknown>; urls: Map<string, Promise<string | null>> }>({ queue: Promise.resolve(), urls: new Map() });
  const dropDoc = () => {
    reading.current?.abort();
    reading.current = null;
    for (const u of crops.current.urls.values()) void u.then((x) => x && URL.revokeObjectURL(x));
    crops.current = { queue: Promise.resolve(), urls: new Map() };
    void doc.current?.doc.loadingTask.destroy();
    doc.current = null;
  };
  React.useEffect(() => dropDoc, []);
  const close = () => {
    setOpen(false);
    setStep({ kind: "file" });
    dropDoc();
  };

  const toFloors = (readings: (PlanReading & { page: number })[]): Floor[] =>
    markRepeats(readings.map((r) => r.rooms)).map((rooms, i) => ({
      floor: readings[i].floor,
      page: readings[i].page,
      // the floor's usual height until the owner changes it (3 m when the survey has no room yet)
      height: usualHeight ?? 3,
      conflicts: readings[i].conflicts,
      // the room's own key (rows are merged / edited); never painted (lift shaft) or read twice → not ticked
      rows: rooms.map((r, j) => ({ ...r, key: i * 1000 + j, pick: !r.repeated && r.finish && r.length_m != null && r.width_m != null })),
    }));

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    if (preview) {
      setStep({ kind: "review", floors: toFloors(sample ?? []), failed: [] });
      return;
    }
    if (file.size > PLAN_MAX_BYTES) return toast.error(t("planTooBig"));
    const { findPlanSheets, looksLikePdf } = await import("@/lib/client/plan-pdf");
    if (!(await looksLikePdf(file))) return toast.error(t("planNotPdf"));
    dropDoc();
    setBusy(t("planOpening", { done: 0, total: "…" }));
    try {
      const found = await findPlanSheets(file, (done, total) => setBusy(t("planOpening", { done, total })));
      doc.current = { doc: found.doc, sheets: found.sheets };
      setStep({ kind: "sheets", pages: found.pages, found: found.sheets.map((s) => ({ page: s.page, title: s.title, rooms: s.rooms, pick: true })) });
    } catch {
      toast.error(t("planOpenFailed"));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Read the given pages, up to `PLAN_PARALLEL` at once (one by one took several minutes per floor).
   * The device prepares one sheet at a time (rendering several at once is heavy on an iPad) while
   * the others are being read on the server. A sheet the AI failed to read is tried once more by
   * itself before it counts as not read; a stop for every sheet (offline, hourly limit, AI off, no
   * access) lets the sheets already sent finish, keeps what was read and lists the rest as not read.
   */
  const readPages = async (pages: number[]): Promise<{ readings: (PlanReading & { page: number })[]; failed: number[] } | null> => {
    if (!readPlan || !doc.current) return { readings: [], failed: pages };
    const { sheetPayload } = await import("@/lib/client/plan-pdf");
    const abort = new AbortController();
    reading.current?.abort();
    reading.current = abort;
    let done = 0;
    const progress = () => setBusy(t("planReading", { done, n: pages.length, parallel: Math.min(PLAN_PARALLEL, pages.length) }));
    progress();
    let preparing: Promise<unknown> = Promise.resolve();
    const { results, stop } = await runPool(pages, PLAN_PARALLEL, async (page): Promise<PoolOutcome<PlanReading>> => {
      if (!doc.current || abort.signal.aborted) return { kind: "stop", reason: "" }; // the dialog was left while reading
      const current = doc.current;
      const sheet = current.sheets.find((s) => s.page === page)!;
      // one sheet rendered at a time
      const prepared = preparing.then(() => sheetPayload(current.doc, sheet, surveyId));
      preparing = prepared.catch(() => undefined);
      let fd: FormData;
      try {
        const { meta, tiles } = await prepared;
        fd = new FormData();
        fd.set("meta", JSON.stringify(meta));
        tiles.forEach((b, j) => fd.append("tiles", b, `tile-${j + 1}.jpg`));
      } catch {
        return { kind: "failed" };
      }
      let r = await settle(() => readPlan(fd, abort.signal));
      // only a failure the server answered is retried: after a dropped connection the first read
      // may still be running there, and a second one would only double the cost
      if (!r.ok && r.error === "aiFailed" && !abort.signal.aborted) {
        await new Promise((res) => setTimeout(res, 3000));
        if (abort.signal.aborted) return { kind: "stop", reason: "" };
        r = await settle(() => readPlan(fd, abort.signal));
      }
      if (abort.signal.aborted) return { kind: "stop", reason: "" };
      const halt = !r.ok ? failure(r.error) ?? (["rateLimited", "aiNotConfigured"].includes(r.error) ? t(`ai_${r.error}`) : r.error === "noAccess" ? tErr("noAccess") : null) : null;
      if (halt) return { kind: "stop", reason: halt };
      done++;
      progress();
      return r.ok && r.data ? { kind: "ok", value: r.data } : { kind: "failed" };
    });
    if (reading.current === abort) reading.current = null;
    setBusy(null);
    // the dialog was left (or another file opened): nothing to show
    if (abort.signal.aborted) return null;
    if (stop) toast.error(stop);
    const readings = results.flatMap((r, i) => (r.kind === "ok" ? [{ ...r.value, page: pages[i] }] : []));
    return { readings, failed: pages.filter((_, i) => results[i].kind !== "ok") };
  };

  const read = async (found: Found[]) => {
    const got = await readPages(found.filter((f) => f.pick).map((f) => f.page));
    if (!got) return;
    const { readings, failed } = got;
    setStep({ kind: "review", floors: toFloors(readings), failed });
  };

  /** Read only the pages that failed; the floors already reviewed (and edited) stay as they are. */
  const retryFailed = async () => {
    if (step.kind !== "review") return;
    const got = await readPages(step.failed);
    if (!got) return;
    const { readings, failed } = got;
    setStep((s) => {
      if (s.kind !== "review") return s;
      // a tag already read — as a row or folded into one — is a repeat
      const tags = (r: PlanRoom) => [r.label, ...(r.includes ?? []).map((x) => x.label)];
      const seen = new Set(s.floors.flatMap((f) => f.rows.flatMap(tags)));
      const added = toFloors(readings).map((f) => ({ ...f, rows: f.rows.map((r) => (tags(r).some((l) => seen.has(l)) ? { ...r, repeated: true, pick: false } : r)) }));
      return { ...s, floors: [...s.floors, ...added].sort((a, b) => a.page - b.page), failed };
    });
  };

  const back = () => {
    if (step.kind === "review" && doc.current) {
      // back to the sheets of the same file: the pages not read are ticked to try them again
      const failed = new Set(step.failed);
      const sheets = doc.current.sheets;
      return setStep({ kind: "sheets", pages: doc.current.doc.numPages, found: sheets.map((x) => ({ page: x.page, title: x.title, rooms: x.rooms, pick: failed.size ? failed.has(x.page) : true })) });
    }
    dropDoc();
    setStep({ kind: "file" });
  };

  const floors = step.kind === "review" ? step.floors : [];
  const setFloor = (fi: number, patch: Partial<Floor>) =>
    setStep((s) => (s.kind === "review" ? { ...s, floors: s.floors.map((f, j) => (j === fi ? { ...f, ...patch } : f)) } : s));
  const setRow = (fi: number, ri: number, patch: Partial<Row>) => setFloor(fi, { rows: floors[fi].rows.map((r, j) => (j === ri ? { ...r, ...patch } : r)) });
  /** «ادمجها مع …»: the row becomes a part of the first row with its tag (or the row above it) */
  const merge = (fi: number, ri: number) => {
    const rows = floors[fi].rows;
    const into = mergeTarget(rows, ri);
    if (into < 0) return;
    const merged = { ...mergeInto(rows[into], rows[ri]), version: (rows[into].version ?? 0) + 1 };
    // the other rows sharing the tag are no longer two
    const left = rows.filter((x) => x.label === rows[ri].label).length - 1;
    setFloor(fi, { rows: rows.flatMap((x, j) => (j === ri ? [] : j === into ? [{ ...merged, doubts: left > 1 ? merged.doubts : merged.doubts.filter((d) => d !== "sameTag") }] : left <= 1 && x.label === rows[ri].label ? [{ ...x, doubts: x.doubts.filter((d) => d !== "sameTag") }] : [x])) });
  };

  /** the plan around a row (its tag and the tags folded into it); null without the file or the tag. Refs are read only when it loads. */
  const cropOf = (page: number, r: Row) => (): Promise<string | null> => {
    const file = doc.current;
    const sheet = file?.sheets.find((x) => x.page === page);
    if (!file || !sheet || !r.label) return Promise.resolve(null);
    const labels = [r.label, ...(r.includes ?? []).map((x) => x.label)];
    const reach = Math.max(r.length_m ?? 0, r.width_m ?? 0, ...r.parts.map((p) => Math.max(p.length, p.width))) + 1.5;
    const key = `${page}|${labels.join(",")}|${reach}`;
    const c = crops.current;
    let url = c.urls.get(key);
    if (!url) {
      url = c.queue
        .then(async () => {
          const { roomCrop } = await import("@/lib/client/plan-pdf");
          const blob = await roomCrop(file.doc, sheet, labels, reach);
          return blob ? URL.createObjectURL(blob) : null;
        })
        .catch(() => null);
      c.queue = url;
      c.urls.set(key, url);
    }
    return url;
  };

  /** a space that belongs to a room but couldn't fold (its size typed now): the room to join, else -1 */
  const joinTarget = (rows: Row[], ri: number) => {
    const r = rows[ri];
    if (!r.belongs_to || !r.doubts.includes("notJoined") || r.saved || r.length_m == null || r.width_m == null) return -1;
    return rows.findIndex((x, j) => j !== ri && x.label === r.belongs_to!.label && !x.saved && x.finish && x.length_m != null && x.width_m != null && canMerge(x, r));
  };
  /** «ادمجها مع …» for a space that belongs to a room: behind a wall with a door, like the automatic fold */
  const join = (fi: number, ri: number) => {
    const rows = floors[fi].rows;
    const into = joinTarget(rows, ri);
    if (into < 0) return;
    const joined = { ...joinServing(rows[into], rows[ri]), version: (rows[into].version ?? 0) + 1 };
    setFloor(fi, { rows: rows.flatMap((x, j) => (j === ri ? [] : j === into ? [joined] : [x])) });
  };

  /** the room a row merges into: another unsaved row with its tag that can take it whole (never just the row above) */
  const mergeTarget = (rows: Row[], ri: number) => mergeTargetIndex(rows, ri);
  const shapeOf = (r: Row) => ({ length_m: r.length_m ?? 0, width_m: r.width_m ?? 0, parts: r.parts, open_m: r.open_m, area_m2: r.area_m2 ?? null, perimeter_m: r.perimeter_m ?? null });
  const ready = (f: Floor, r: Row) => r.pick && r.length_m != null && r.width_m != null && f.height != null;
  const chosen = floors.flatMap((f) => f.rows.filter((r) => ready(f, r)).map((r) => ({ f, r })));
  const area = (rows: Row[]) => rows.reduce((s, r) => s + (r.pick && r.length_m && r.width_m ? roomArea(shapeOf(r)) : 0), 0);
  const walls = (f: Floor, rows: Row[]) => (f.height == null ? null : rows.reduce((s, r) => s + (r.pick && r.length_m && r.width_m ? roomPerimeter(shapeOf(r)) * f.height! : 0), 0));
  const total = floors.reduce((n, f) => n + f.rows.length, 0);
  const doubtful = floors.reduce((n, f) => n + f.rows.filter((r) => r.doubts.length > 0).length, 0);

  const add = async () => {
    if (preview || !addRoom) {
      toast(t("aiAdded", { n: chosen.length }));
      return close();
    }
    setBusy(t("planAdding"));
    let added = 0;
    let lost: string | null = null;
    const saved = new Set<Row>();
    for (const { f, r } of chosen) {
      const res = await settle(() =>
        addRoom({
          survey_id: surveyId, name: planRoomName(r), unit_label: f.floor || null, length_m: String(r.length_m), width_m: String(r.width_m), height_m: String(f.height),
          openings_m2: "0", gypsum_ceiling: false, ceiling_board: "normal", paint_walls: true, paint_ceiling: true, wall_zone: "normal",
          // its shape: parts, open sides and, for a curved room, the figures the owner typed
          parts: r.parts, open_m: r.open_m, area_m2: r.area_m2 ?? null, perimeter_m: r.perimeter_m ?? null,
        }),
      );
      if (res.ok) {
        added++;
        saved.add(r);
      } else if ((lost = failure(res.error))) break;
    }
    setBusy(null);
    if (added === chosen.length) {
      toast.success(t("aiAdded", { n: added }));
      return close();
    }
    // keep the dialog on what is left: rooms already saved are unticked, so pressing «إضافة» again never adds them twice
    setStep((s) => (s.kind === "review" ? { ...s, floors: s.floors.map((fl) => ({ ...fl, rows: fl.rows.map((x) => (saved.has(x) ? { ...x, pick: false, saved: true } : x)) })) } : s));
    toast.error(lost ? `${t("aiAddedSome", { n: added, total: chosen.length })} ${lost}` : t("aiAddedSome", { n: added, total: chosen.length }));
  };

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          // design preview: straight to the review step with the sample sheets
          if (preview && sample) setStep({ kind: "review", floors: toFloors(sample), failed: [10] }); // a failed page too, so its button is checked
          setOpen(true);
        }}
      >
        <FileScan /> {t("planButton")}
      </Button>
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : busy ? undefined : close())}>
        <DialogContent className="max-w-3xl" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{t("planTitle")}</DialogTitle>
            <DialogDescription>{t("planHint")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            {busy && <p className="rounded-2xl bg-surface-2 p-3 text-[14px]" role="status">{busy}</p>}
            {step.kind === "file" && !busy && (
              <div className="grid gap-2">
                <Button type="button" variant="secondary" className="justify-self-start" asChild>
                  <label className="cursor-pointer">
                    <Upload /> {t("planPick")}
                    <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
                  </label>
                </Button>
                <p className="text-[12px] text-muted-foreground">{t("planPrivacy")}</p>
              </div>
            )}
            {step.kind === "sheets" && !busy && (
              <div className="grid gap-2">
                <p className="text-[14px]">{step.found.length ? t("planFound", { n: step.found.length, total: step.pages }) : t("planNone")}</p>
                <ul className="grid gap-2">
                  {step.found.map((f, i) => (
                    <li key={f.page}>
                      <label className={cn("flex items-center gap-2 rounded-2xl border p-3 text-[14px]", f.pick ? "border-primary/50 bg-primary/5" : "border-border")}>
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--primary)]"
                          checked={f.pick}
                          onChange={() => setStep({ ...step, found: step.found.map((x, j) => (j === i ? { ...x, pick: !x.pick } : x)) })}
                        />
                        <span className="font-semibold" dir="ltr">{f.title}</span>
                        <span className="text-muted-foreground">· {t("planSheetInfo", { page: f.page, rooms: f.rooms })}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {step.kind === "review" && !busy && (
              <div className="grid gap-4">
                {step.failed.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-warning-soft p-3 text-[13px]">
                    <span>{t("planFailedPages", { pages: step.failed.join(sep) })}</span>
                    {(
                      <Button size="sm" variant="secondary" disabled={!!busy} onClick={preview ? () => toast(t("planRetryFailed", { n: step.failed.length })) : retryFailed}>
                        <FileScan /> {t("planRetryFailed", { n: step.failed.length })}
                      </Button>
                    )}
                  </div>
                )}
                {floors.length === 0 && <p className="text-sm text-muted-foreground">{t("aiNoRooms")}</p>}
                {total > 0 && (
                  // only what the AI isn't sure of asks for a look (owner, Dec 2026)
                  <p className={cn("rounded-2xl p-3 text-[14px] font-bold", doubtful ? "bg-warning-soft" : "bg-success-soft")} data-testid="plan-summary">
                    {doubtful ? t("planSummary", { n: total, m: doubtful }) : t("planSummarySure", { n: total })}
                  </p>
                )}
                {floors.map((f, fi) => (
                  <section key={`${f.page}-${fi}`} className="grid gap-2 rounded-2xl border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="field-row grid w-full grid-cols-1 gap-x-3 min-[360px]:grid-cols-[minmax(0,1fr)_6rem] sm:grid-cols-[minmax(0,16rem)_7rem] sm:justify-between">
                        <Field id={`pf-${fi}`} label={t("planFloorName")} hint={walls(f, f.rows) != null ? t("planFloorTotals", { c: fmt.number(area(f.rows), 1), w: fmt.number(walls(f, f.rows)!, 1), page: f.page }) : t("planFloorArea", { area: fmt.number(area(f.rows), 1), page: f.page })}>
                          <Input id={`pf-${fi}`} value={f.floor} maxLength={60} onChange={(e) => setFloor(fi, { floor: e.target.value })} className="font-bold" />
                        </Field>
                        <Field id={`ph-${fi}`} label={t("height")}>
                          <NumberInput
                            id={`ph-${fi}`}
                            suffix="m"
                            className={cn(f.height == null && "border-warning")}
                            defaultValue={f.height ?? ""}
                            onChange={(e) => setFloor(fi, { height: roomSize(e.target.value, 30) })}
                          />
                        </Field>
                      </div>
                    </div>
                    <ul className="grid gap-1.5">
                      {f.rows.map((r, ri) => {
                        const doubt = r.doubts.length > 0 && !r.saved;
                        const open = doubt || r.editing;
                        // a size to type (missing, or a curved room's own figures) opens the fields at once
                        const editing = !!r.editing || (doubt && (r.doubts.includes("missingSize") || r.doubts.includes("curved")));
                        const shape = shapeOf(r);
                        const sized = r.length_m != null && r.width_m != null;
                        // merge is offered whenever another row shares the tag (open to review, doubt or not)
                        const into = open && !r.saved ? mergeTarget(f.rows, ri) : -1;
                        const joinInto = open ? joinTarget(f.rows, ri) : -1;
                        // a wet space tied to its room sits under it
                        const tied = !!r.belongs_to && !r.doubts.includes("notJoined");
                        return (
                          <li key={r.key} data-testid={doubt ? "plan-doubt" : "plan-sure"} className={cn("grid gap-2 rounded-xl border p-2", tied && "ms-4", doubt ? "border-warning bg-warning-soft/40" : r.pick ? "border-primary/40 bg-primary/5" : "border-border")}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex min-w-0 flex-wrap items-center gap-2 text-[14px] font-semibold">
                                <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={r.pick} disabled={r.saved} onChange={() => setRow(fi, ri, { pick: !r.pick })} />
                                {r.name}
                                <bdi dir="ltr" className="font-latin text-[12px] font-normal text-muted-foreground">{r.label}</bdi>
                                {r.saved && <Badge tone="success"><CircleCheck className="size-3.5" /> {t("planSaved")}</Badge>}
                                {!r.finish && !r.saved && <Badge>{t("planNoFinish")}</Badge>}
                              </label>
                              <span className="flex items-center gap-2 text-[13px] tabular-nums text-muted-foreground" data-testid="plan-room-total">
                                {sized
                                  ? f.height != null
                                    ? t("roomTotals", { c: fmt.number(roomArea(shape), 1), w: fmt.number(roomPerimeter(shape) * f.height, 1) })
                                    : t("roomCeilingOnly", { c: fmt.number(roomArea(shape), 1) })
                                  : "—"}
                                {!open && !r.saved && (
                                  <Button size="sm" variant="ghost" onClick={() => setRow(fi, ri, { editing: true })}>
                                    {t("planEdit")}
                                  </Button>
                                )}
                              </span>
                            </div>
                            {doubt && (
                              <div className="flex flex-wrap gap-1.5">
                                {r.doubts.map((d) => (
                                  <Badge key={d} tone="warning"><CircleAlert className="size-3.5" /> {t(`doubt_${d}`)}</Badge>
                                ))}
                              </div>
                            )}
                            {(r.includes?.length ?? 0) > 0 && (
                              <p className="text-[12px] text-muted-foreground" data-testid="plan-includes">
                                {t("planIncludes", { list: r.includes!.map((x) => `${x.name} (${x.label})`).join(sep) })}
                              </p>
                            )}
                            {tied && <p className="text-[12px] text-muted-foreground" data-testid="plan-serves">{t("planServes", { name: `${r.belongs_to!.name} (${r.belongs_to!.label})` })}</p>}
                            {doubt && r.doubts.includes("notJoined") && r.belongs_to && (
                              <p className="text-[12px] text-warning-foreground">{t("planBelongsTo", { name: `${r.belongs_to.name} (${r.belongs_to.label})` })}</p>
                            )}
                            {open && r.notes.length > 0 && <p className="text-[12px] text-muted-foreground">{r.notes.join(" · ")}</p>}
                            {/* the real drawing around the room (doors, walls); the sketch only without the file; the fields only when the owner chooses to edit (or a size must be typed) */}
                            {open && !editing && (
                              <PlanCrop key={`c-${r.key}`} load={cropOf(f.page, r)} alt={r.name}>
                                {sized && (r.parts.length > 0 || r.open_m > 0) ? <RoomSketch length={r.length_m!} width={r.width_m!} parts={r.parts} label={r.name} /> : null}
                              </PlanCrop>
                            )}
                            {editing && (
                              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                                <div className="grid gap-2">
                                  <div className="field-row grid grid-cols-2 gap-2">
                                    {(["length_m", "width_m"] as const).map((k) => (
                                      <Field key={k} id={`pr-${r.key}-${k}`} label={t(`ai_${k}`)}>
                                        <Input
                                          inputMode="decimal"
                                          dir="ltr"
                                          defaultValue={r[k] ?? ""}
                                          onChange={(e) => setRow(fi, ri, { [k]: roomSize(e.target.value, 200) })}
                                          className={cn("h-9 font-latin", r[k] == null && "border-warning")}
                                        />
                                      </Field>
                                    ))}
                                  </div>
                                  <RoomShapeEditor
                                    key={`${r.key}-${r.version ?? 0}`}
                                    length={r.length_m}
                                    width={r.width_m}
                                    value={{ parts: r.parts, open_m: r.open_m, area_m2: r.area_m2 ?? null, perimeter_m: r.perimeter_m ?? null }}
                                    onChange={(v) => setRow(fi, ri, { parts: v.parts ?? [], open_m: v.open_m ?? 0, area_m2: v.area_m2 ?? null, perimeter_m: v.perimeter_m ?? null })}
                                  />
                                </div>
                                <div className="grid content-start gap-2">
                                  <PlanCrop key={`e-${r.key}`} load={cropOf(f.page, r)} alt={r.name}>{null}</PlanCrop>
                                  {sized && <RoomSketch length={r.length_m!} width={r.width_m!} parts={r.parts} label={r.name} />}
                                </div>
                              </div>
                            )}
                            {open && (
                              <div className="flex flex-wrap gap-2">
                                {joinInto >= 0 && (
                                  <Button size="sm" variant="secondary" onClick={() => join(fi, ri)}>
                                    {t("planMerge", { name: f.rows[joinInto].name })}
                                  </Button>
                                )}
                                {into >= 0 && joinInto < 0 && (
                                  <Button size="sm" variant="secondary" onClick={() => merge(fi, ri)}>
                                    {t("planMerge", { name: f.rows[into].name })}
                                  </Button>
                                )}
                                {!editing && (
                                  <Button size="sm" variant="ghost" onClick={() => setRow(fi, ri, { editing: true })}>
                                    {t("planEdit")}
                                  </Button>
                                )}
                                {/* a shaft is never painted and a room read twice is never added twice */}
                                <Button size="sm" variant="secondary" disabled={!sized} onClick={() => setRow(fi, ri, { doubts: [], editing: false, pick: r.finish && !r.repeated })}>
                                  <CircleCheck /> {t("planLooksRight")}
                                </Button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {f.conflicts.length > 0 && (
                      <ul className="grid list-disc gap-1 rounded-xl bg-warning-soft px-6 py-2 text-[12px]">
                        {f.conflicts.map((c, i) => <li key={i}>{c}</li>)}
                      </ul>
                    )}
                  </section>
                ))}
                {floors.length > 0 && (
                  <p className="text-[14px] font-bold">{t("planTotal", { area: fmt.number(floors.reduce((s, f) => s + area(f.rows), 0), 1) })}</p>
                )}
                <p className="text-[12px] text-muted-foreground">{t("planReview")}</p>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            {step.kind === "sheets" && (
              <Button onClick={() => read(step.found)} loading={!!busy} disabled={!step.found.some((f) => f.pick)}>
                <FileScan /> {t("planRead", { n: step.found.filter((f) => f.pick).length })}
              </Button>
            )}
            {step.kind === "review" && (
              <Button onClick={add} loading={!!busy} disabled={chosen.length === 0}>
                {t("aiAdd", { n: chosen.length })}
              </Button>
            )}
            {step.kind !== "file" && (
              <Button variant="ghost" onClick={back} disabled={!!busy}>
                {t("aiBack")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The real plan around a room, drawn on the device; `children` (a sketch) when there is no file to draw from. */
function PlanCrop({ load, alt, children }: { load: () => Promise<string | null>; alt: string; children: React.ReactNode }) {
  const t = useTranslations("survey");
  const [url, setUrl] = React.useState<string | null | undefined>(undefined);
  // the first loader is kept: the row's key changes when its shape does
  const [get] = React.useState(() => load);
  React.useEffect(() => {
    let live = true;
    void get().then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [get]);
  if (url === null) return <>{children}</>;
  return (
    <figure className="m-0 grid gap-1" data-testid="plan-crop">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a blob drawn on the device, never a remote image
        <img src={url} alt={alt} className="max-h-72 w-auto max-w-full rounded-lg border border-border bg-white object-contain" />
      ) : (
        <div className="h-40 w-full max-w-xs animate-pulse rounded-lg bg-muted" aria-label={t("planOnPlanLoading")} />
      )}
      <figcaption className="text-[11px] text-muted-foreground">{t("planOnPlan")}</figcaption>
    </figure>
  );
}
