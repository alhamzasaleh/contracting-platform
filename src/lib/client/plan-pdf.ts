"use client";

import { cropBox, floorLabels, isFloorPlan, labelRegion, metresPerPoint, planScale, planTitle, tileGrid, PLAN_MAX_LINES, PLAN_SHEET_MAX_BYTES, PLAN_TILE_MAX_BYTES, type Box, type PlanSheet, type PlanToken } from "@/lib/survey/plan";
import { elevationRegions, elevationTitles, frameLines, lineInventory, materialsLegend, type Direction, type ElevationSheet } from "@/lib/survey/facade";

/**
 * Browser side of «قراءة من المخطط»: pdf.js opens the architect's PDF on the device (files of 30–60 MB
 * never travel), finds the floor-plan sheets from their text, and for a chosen sheet renders the
 * drawing around its room tags into JPEG tiles + the printed text in metres — what `/api/survey/plan` needs.
 */

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;
type PdfPage = import("pdfjs-dist").PDFPageProxy;

export type FoundSheet = { page: number; title: string; prefix: string; rooms: number; scale: number; width: number; height: number; tokens: PlanToken[] };

// the legacy build carries polyfills for older Safari (iPad) that the modern build expects natively
let lib: Promise<typeof import("pdfjs-dist")> | null = null;
function pdfjs() {
  lib ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    return m;
  });
  return lib;
}

/** A real PDF starts with «%PDF-». */
export async function looksLikePdf(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  return String.fromCharCode(...head) === "%PDF-";
}

/** Every text item as a token at its centre, in points from the page's top-left corner. */
async function pageTokens(page: PdfPage): Promise<{ tokens: PlanToken[]; text: string; width: number; height: number }> {
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const tokens: PlanToken[] = [];
  for (const item of content.items) {
    if (!("str" in item)) continue;
    const s = item.str.trim();
    if (!s) continue;
    const [a, b, , , e, f] = item.transform as number[];
    const len = Math.hypot(a, b) || 1;
    // centre of the run along its own direction (vertical dimensions are rotated text)
    const cx = e + (item.width / 2) * (a / len);
    const cy = f + (item.width / 2) * (b / len);
    const [x, y] = vp.convertToViewportPoint(cx, cy);
    tokens.push({ s: s.slice(0, 40), x, y });
  }
  return { tokens, text: tokens.map((t) => t.s).join(" "), width: vp.width, height: vp.height };
}

/** Open the file and list its floor-plan sheets (`progress` gets pages read / total). */
export async function findPlanSheets(file: File, progress?: (done: number, total: number) => void): Promise<{ doc: PdfDoc; pages: number; sheets: FoundSheet[] }> {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const sheets: FoundSheet[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { tokens, text, width, height } = await pageTokens(page);
    page.cleanup();
    progress?.(n, doc.numPages);
    if (!isFloorPlan(text, tokens)) continue;
    const f = floorLabels(tokens)!;
    sheets.push({ page: n, title: planTitle(text, f.prefix), prefix: f.prefix, rooms: new Set(f.labels.map((l) => l.s)).size, scale: planScale(text), width, height, tokens });
  }
  return { doc, pages: doc.numPages, sheets };
}

async function toJpeg(canvas: HTMLCanvasElement, budget: number): Promise<Blob> {
  for (const q of [0.82, 0.7, 0.55, 0.4, 0.3]) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", q));
    if (blob && blob.size <= budget) return blob;
  }
  throw new Error("tile too large");
}

/** Render the sheet's drawing (around its room tags) into tiles + the text in metres from the drawing's corner. */
export async function sheetPayload(doc: PdfDoc, sheet: FoundSheet, surveyId: string): Promise<{ meta: PlanSheet; tiles: Blob[] }> {
  const page = await doc.getPage(sheet.page);
  const f = floorLabels(sheet.tokens)!;
  const region = labelRegion(f.labels, sheet.scale, sheet);
  // ~3.5 px per point keeps 4–5 pt dimension text readable; the grid lowers it for huge sheets
  const { zoom, tiles } = tileGrid(region, 3.5);
  const mpp = metresPerPoint(sheet.scale);
  const toM = (t: PlanToken) => ({ s: t.s, x: round((t.x - region.x0) * mpp), y: round((t.y - region.y0) * mpp) });
  const inside = (t: PlanToken) => t.x >= region.x0 && t.x <= region.x1 && t.y >= region.y0 && t.y <= region.y1;
  const blobs: Blob[] = [];
  // each tile gets its share of the request budget (the server refuses a bigger sheet)
  const budget = Math.min(PLAN_TILE_MAX_BYTES, Math.floor(PLAN_SHEET_MAX_BYTES / tiles.length));
  for (const tile of tiles) blobs.push(await renderTile(page, tile, zoom, budget));
  // the drawing's own lines (walls are pairs of them): exact positions, so sizes are measured, not guessed
  const lines = lineInventory(await pageSegments(page), region, mpp, PLAN_MAX_LINES);
  page.cleanup();
  const box = (b: Box) => ({ x0: round((b.x0 - region.x0) * mpp), y0: round((b.y0 - region.y0) * mpp), x1: round((b.x1 - region.x0) * mpp), y1: round((b.y1 - region.y0) * mpp) });
  return {
    meta: {
      survey_id: surveyId,
      page: sheet.page,
      title: sheet.title.slice(0, 80),
      scale: sheet.scale,
      labels: f.labels.map(toM).slice(0, 200),
      words: sheet.tokens.filter(inside).map(toM).slice(0, 3000),
      tiles: tiles.map(box),
      lines,
    },
    tiles: blobs,
  };
}

const round = (v: number) => Math.round(v * 100) / 100;

async function renderTile(page: PdfPage, tile: Box, zoom: number, budget: number): Promise<Blob> {
  const w = Math.ceil((tile.x1 - tile.x0) * zoom);
  const h = Math.ceil((tile.y1 - tile.y0) * zoom);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  const viewport = page.getViewport({ scale: zoom, offsetX: -tile.x0 * zoom, offsetY: -tile.y0 * zoom });
  await page.render({ canvas, canvasContext: ctx, viewport, background: "#ffffff" }).promise;
  const blob = await toJpeg(canvas, budget);
  canvas.width = canvas.height = 0; // free the memory at once (iPad)
  return blob;
}

/**
 * The plan around one room for the reviewer (owner, Dec 2026: «rooms drawn without their doors —
 * I see squares»): the real drawing (walls, doors, fixtures) within `reachM` metres of the room's
 * tags (its own and the spaces folded into it), its tag ringed in clay. A JPEG on the device only.
 */
export async function roomCrop(doc: PdfDoc, sheet: FoundSheet, labels: string[], reachM: number, maxPx = 900): Promise<Blob | null> {
  const box = cropBox(sheet, labels, reachM);
  if (!box) return null;
  const page = await doc.getPage(sheet.page);
  const zoom = Math.min(4, maxPx / Math.max(box.x1 - box.x0, box.y1 - box.y0));
  const w = Math.ceil((box.x1 - box.x0) * zoom);
  const h = Math.ceil((box.y1 - box.y0) * zoom);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  const viewport = page.getViewport({ scale: zoom, offsetX: -box.x0 * zoom, offsetY: -box.y0 * zoom });
  await page.render({ canvas, canvasContext: ctx, viewport, background: "#ffffff" }).promise;
  page.cleanup();
  // ring the tags so the eye finds the room at once
  ctx.strokeStyle = "#B5653E";
  ctx.lineWidth = Math.max(3, w / 220);
  for (const t of sheet.tokens.filter((x) => labels.includes(x.s.trim()))) {
    ctx.beginPath();
    ctx.arc((t.x - box.x0) * zoom, (t.y - box.y0) * zoom, Math.max(18, w / 28), 0, Math.PI * 2);
    ctx.stroke();
  }
  const blob = await toJpeg(canvas, 600_000).catch(() => null);
  canvas.width = canvas.height = 0;
  return blob;
}

// --- elevations (exterior paint) -----------------------------------------------------------------

/**
 * Every straight segment drawn on the page, in points from its top-left corner — the PDF's own
 * vectors, so widths and heights are exact (pdf.js operator list: constructPath with moveTo/lineTo).
 */
async function pageSegments(page: PdfPage): Promise<number[][]> {
  const m = await pdfjs();
  const OPS = m.OPS;
  const vp = page.getViewport({ scale: 1 });
  const list = await page.getOperatorList();
  type M = [number, number, number, number, number, number];
  const mul = (a: M, b: number[]): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const segs: number[][] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args as number[]);
    // a drawing placed as a block (Form XObject) carries its own matrix, like pdf.js's own renderer
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const matrix = args?.[0] as number[] | null | undefined;
      if (Array.isArray(matrix) || ArrayBuffer.isView(matrix)) ctm = mul(ctm, Array.from(matrix as ArrayLike<number>));
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.constructPath) {
      const path = (args?.[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!path || typeof path.length !== "number") continue;
      const T = (x: number, y: number) => vp.convertToViewportPoint(ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]) as number[];
      let cur: number[] | null = null;
      let start: number[] | null = null;
      for (let k = 0; k < path.length; ) {
        const op = path[k];
        if (op === 0) {
          cur = start = T(path[k + 1], path[k + 2]);
          k += 3;
        } else if (op === 1) {
          const p = T(path[k + 1], path[k + 2]);
          if (cur) segs.push([cur[0], cur[1], p[0], p[1]]);
          cur = p;
          k += 3;
        } else if (op === 2) {
          cur = T(path[k + 5], path[k + 6]);
          k += 7;
        } else if (op === 3) {
          cur = T(path[k + 3], path[k + 4]);
          k += 5;
        } else if (op === 4) {
          if (cur && start) segs.push([cur[0], cur[1], start[0], start[1]]);
          cur = start;
          k += 1;
        } else k += 1;
      }
    }
  }
  return segs;
}

export type FoundElevation = { page: number; code: string; dir: Direction | null; scale: number; region: Box; width: number; height: number; tokens: PlanToken[] };

/** Open the file and list its titled elevations («EAST ELEVATION (E01)»…), each with its drawing area. */
export async function findElevations(file: File, progress?: (done: number, total: number) => void): Promise<{ doc: PdfDoc; pages: number; elevations: FoundElevation[] }> {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const elevations: FoundElevation[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { tokens, text, width, height } = await pageTokens(page);
    progress?.(n, doc.numPages);
    if (elevationTitles(tokens).length) {
      const frames = frameLines(await pageSegments(page), { height });
      for (const e of elevationRegions(tokens, { width, height }, frames)) elevations.push({ page: n, code: e.code, dir: e.dir, scale: planScale(text), region: e.region, width, height, tokens });
    }
    page.cleanup();
  }
  return { doc, pages: doc.numPages, elevations };
}

/** One elevation → its tiles, printed text and line positions in metres from its corner. */
export async function elevationPayload(doc: PdfDoc, el: FoundElevation, surveyId: string): Promise<{ meta: ElevationSheet; tiles: Blob[] }> {
  const page = await doc.getPage(el.page);
  const region = el.region;
  const { zoom, tiles } = tileGrid(region, 3.2);
  const mpp = metresPerPoint(el.scale);
  const toM = (t: PlanToken) => ({ s: t.s.slice(0, 60), x: round((t.x - region.x0) * mpp), y: round((t.y - region.y0) * mpp) });
  const inside = (t: PlanToken) => t.x >= region.x0 && t.x <= region.x1 && t.y >= region.y0 && t.y <= region.y1;
  const budget = Math.min(PLAN_TILE_MAX_BYTES, Math.floor(PLAN_SHEET_MAX_BYTES / tiles.length));
  const blobs: Blob[] = [];
  for (const tile of tiles) blobs.push(await renderTile(page, tile, zoom, budget));
  const lines = lineInventory(await pageSegments(page), region, mpp, 120);
  page.cleanup();
  const box = (b: Box) => ({ x0: round((b.x0 - region.x0) * mpp), y0: round((b.y0 - region.y0) * mpp), x1: round((b.x1 - region.x0) * mpp), y1: round((b.y1 - region.y0) * mpp) });
  return {
    meta: {
      survey_id: surveyId,
      page: el.page,
      code: el.code,
      direction: el.dir,
      scale: el.scale,
      words: el.tokens.filter(inside).map(toM).slice(0, 1500),
      legend: materialsLegend(el.tokens),
      lines,
      tiles: tiles.map(box),
    },
    tiles: blobs,
  };
}
