"use client";
import "leaflet/dist/leaflet.css";
import "maplibre-gl/dist/maplibre-gl.css";
import type * as Leaflet from "leaflet";
import * as React from "react";
import type { LatLng } from "@/lib/geo";
import { cn } from "@/lib/utils";
import { useLocale, useTranslations } from "next-intl";
import { PIN_TONE, type PinTone } from "./map-tones";
import { localStyle, MAP_LAYERS, shownLayer, storedLayer, TILE_LAYERS, VECTOR_STYLES, type MapLayer } from "./tiles";

/**
 * Map (owner, Nov 2026): OpenFreeMap street / quiet maps or satellite (`tiles.ts`) drawn with Leaflet (+ MapLibre
 * for the vector maps, falling back to OpenStreetMap images when they can't load) — no account, no key. Pins are
 * coloured dots (no image files); labels and links are set as text (never HTML), so a client's or
 * project's name can't inject anything. `pick` turns it into a picker: tap the map or drag the pin.
 */
export type MapPin = LatLng & { id: string; tone: PinTone; label?: string; href?: string };
const TONE = PIN_TONE;
const RIYADH: LatLng = { lat: 24.7136, lng: 46.6753 };

export function SiteMap({
  pins,
  circle,
  pick,
  center,
  className,
  label,
  openLabel,
  layer: fixedLayer,
}: {
  /** open on this background and don't remember switches (the public site's booking map: «هادئة») */
  layer?: MapLayer;
  /** where to look when there is nothing to show yet (e.g. the city the visitor picked) */
  center?: LatLng & { zoom?: number };
  pins: MapPin[];
  circle?: LatLng & { radius: number };
  /** picker: the chosen point (draggable) and what to do when it moves */
  pick?: { value: LatLng | null; onChange: (p: LatLng) => void };
  className?: string;
  /** accessible name of the map */
  label: string;
  /** text of a pin's link («فتح المشروع») */
  openLabel?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<Leaflet.Map | null>(null);
  const layer = React.useRef<Leaflet.LayerGroup | null>(null);
  const lib = React.useRef<typeof Leaflet | null>(null);
  const onPick = React.useRef(pick?.onChange);
  // the latest picker callback, for Leaflet's events (set after render)
  React.useEffect(() => {
    onPick.current = pick?.onChange;
  });
  const [ready, setReady] = React.useState(false);
  const t = useTranslations("maps");
  const locale = useLocale();
  const background = React.useRef<Leaflet.Layer | null>(null);
  // a vector map that couldn't load this visit → the OpenStreetMap images instead
  const [vectorDown, setVectorDown] = React.useState(false);
  // the chosen background is remembered on this device (a convenience only)
  const [bg, setBg] = React.useState<MapLayer>(() => {
    if (fixedLayer) return fixedLayer;
    try {
      return typeof window !== "undefined" ? storedLayer(window.localStorage.getItem("map-layer")) : "map";
    } catch {
      return "map";
    }
  });

  // create the map once (Leaflet touches window: loaded in the browser only)
  React.useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      const L = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet);
      if (cancelled || !box.current || map.current) return;
      lib.current = L;
      const m = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false }).setView([RIYADH.lat, RIYADH.lng], 11);
      m.attributionControl.setPrefix(false);
      m.on("click", (e: Leaflet.LeafletMouseEvent) => onPick.current?.({ lat: round6(e.latlng.lat), lng: round6(e.latlng.lng) }));
      layer.current = L.layerGroup().addTo(m);
      map.current = m;
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
      background.current = null;
    };
  }, []);

  // the background: vector street / quiet map (OpenFreeMap), or satellite / OpenStreetMap images
  React.useEffect(() => {
    const L = lib.current;
    const m = map.current;
    if (!ready || !L || !m) return;
    let stop = false;
    const put = (next: Leaflet.Layer) => {
      background.current?.remove();
      background.current = null;
      next.addTo(m);
      background.current = next;
      (next as Leaflet.TileLayer).bringToBack?.();
    };
    const raster = (k: "map" | "satellite") => {
      const cfg = TILE_LAYERS[k];
      put(L.tileLayer(cfg.url, { maxZoom: cfg.maxZoom, attribution: cfg.attribution }));
    };
    const vector = VECTOR_STYLES[bg];
    if (!vector || vectorDown || !webglOk()) raster(bg === "satellite" ? "satellite" : "map");
    else
      void vectorLayer(L, vector.style, vector.attribution, locale).then(
        (layer) => {
          if (stop) return;
          try {
            put(layer);
          } catch {
            // the GPU refused the map: take the half-added layer out of Leaflet, then the images
            dropBroken(m, L, layer);
            setVectorDown(true);
            return;
          }
          watchVector(layer, () => {
            if (stop) return;
            if (background.current === layer) {
              background.current = null;
              dropBroken(m, L, layer);
            }
            setVectorDown(true);
          });
        },
        () => !stop && setVectorDown(true),
      );
    try {
      if (!fixedLayer) window.localStorage.setItem("map-layer", bg);
    } catch {
      /* private mode */
    }
    return () => {
      stop = true;
    };
  }, [ready, bg, vectorDown, locale, fixedLayer]);

  // draw pins / circle / picker, and fit the view
  const key = JSON.stringify([pins, circle, pick?.value ?? null, center ?? null]);
  React.useEffect(() => {
    const L = lib.current;
    const m = map.current;
    const g = layer.current;
    if (!ready || !L || !m || !g) return;
    g.clearLayers();
    const points: Leaflet.LatLngExpression[] = [];
    let ring: Leaflet.Circle | null = null;
    if (circle) {
      ring = L.circle([circle.lat, circle.lng], { radius: circle.radius, color: "#C62828", weight: 1.5, dashArray: "6 6", fillOpacity: 0.06 });
      g.addLayer(ring);
    }
    for (const p of pins) {
      const dot = L.circleMarker([p.lat, p.lng], { radius: p.tone === "site" ? 9 : 7, color: "#FFFFFF", weight: 2, fillColor: TONE[p.tone], fillOpacity: 1 });
      if (p.label || p.href) dot.bindPopup(popup(p, openLabel));
      if (p.label) dot.bindTooltip(text(p.label));
      g.addLayer(dot);
      points.push([p.lat, p.lng]);
    }
    if (pick) {
      if (pick.value) {
        const marker = L.marker([pick.value.lat, pick.value.lng], {
          draggable: true,
          icon: L.divIcon({ className: "", html: `<span style="display:block;width:22px;height:22px;border-radius:9999px;background:${TONE.site};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>`, iconSize: [22, 22], iconAnchor: [11, 11] }),
          keyboard: true,
        });
        marker.on("dragend", () => {
          const ll = marker.getLatLng();
          onPick.current?.({ lat: round6(ll.lat), lng: round6(ll.lng) });
        });
        g.addLayer(marker);
        points.push([pick.value.lat, pick.value.lng]);
      }
    }
    // the whole ring stays in view (the 300 m around the site), else all the pins
    if (ring) m.fitBounds(ring.getBounds().extend(L.latLngBounds(points.length ? points : [ring.getLatLng()])), { padding: [20, 20], maxZoom: 17 });
    else if (points.length === 1) m.setView(points[0], Math.max(m.getZoom(), 16));
    else if (points.length > 1) m.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom: 17 });
    else if (center) m.setView([center.lat, center.lng], center.zoom ?? 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds every input
  }, [ready, key, openLabel]);

  return (
    <div dir="ltr" className={cn("@container relative isolate z-0 overflow-hidden rounded-2xl border border-border bg-surface-sunken", className ?? "h-72")}>
      <div ref={box} role="region" aria-label={label} className="size-full" />
      {/* a narrow map: the switch goes to the lower corner, clear of the zoom buttons (large font, Dec 2026) and above the map's two-line credit (CI, Dec 2026) */}
      <div className="absolute end-2 top-2 z-[1000] flex overflow-hidden rounded-full @max-[22rem]:top-auto @max-[22rem]:bottom-11 @max-[22rem]:end-auto @max-[22rem]:start-2 border border-border bg-surface text-[12px] font-semibold shadow-sm">
        {MAP_LAYERS.map((l) => (
          <button
            key={l}
            type="button"
            // a quiet map that can't load here is drawn as the plain map: say so on the switch
            aria-pressed={shownLayer(bg, vectorDown) === l}
            // «هادئة» exists only as a vector map: when those can't load here it's off, with the reason
            disabled={l === "light" && vectorDown}
            title={l === "light" && vectorDown ? t("layerLightDown") : undefined}
            onClick={() => setBg(l)}
            className={cn("min-h-8 px-3 pointer-coarse:min-h-11 disabled:opacity-50", shownLayer(bg, vectorDown) === l ? "bg-foreground text-background" : "text-foreground hover:bg-surface-sunken")}
          >
            {l === "map" ? t("layerMap") : l === "light" ? t("layerLight") : t("layerSatellite")}
          </button>
        ))}
      </div>
    </div>
  );
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** WebGL is needed for the vector maps (very old devices: the image map instead). */
function webglOk(): boolean {
  try {
    // MapLibre 6 draws with WebGL2 only; the test context is freed at once (browsers cap live contexts)
    const g = document.createElement("canvas").getContext("webgl2");
    g?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!g;
  } catch {
    return false;
  }
}

/**
 * The vector map can still fail after it was added: its map data doesn't load (an error from a
 * tile source before any tile arrived, or nothing within 12 s), or the GPU drops it later.
 */
function watchVector(layer: Leaflet.MaplibreGL, down: () => void) {
  const gl = layer.getMaplibreMap();
  if (!gl) return down();
  let tiles = false;
  let done = false;
  const fail = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    down();
  };
  const hasSources = () => Object.keys(gl.getStyle()?.sources ?? {}).length > 0;
  gl.on("sourcedata", (e) => {
    if ((e as { tile?: unknown }).tile) tiles = true;
  });
  gl.on("error", (e) => {
    if ((e as { sourceId?: string }).sourceId && !tiles) fail();
  });
  gl.getCanvas().addEventListener("webglcontextlost", fail);
  const timer = setTimeout(() => !tiles && hasSources() && fail(), 12_000);
  gl.once("remove", () => {
    done = true;
    clearTimeout(timer);
  });
}

/** Take a vector layer out of Leaflet when MapLibre itself is broken (its own remove would throw). */
function dropBroken(m: Leaflet.Map, L: typeof Leaflet, layer: Leaflet.MaplibreGL) {
  const raw = layer as unknown as { _glMap?: { remove(): void }; getEvents?: () => Record<string, Leaflet.LeafletEventHandlerFn>; _container?: HTMLElement };
  try {
    if (raw._glMap) raw._glMap.remove();
  } catch {
    /* already broken */
  }
  raw._glMap = { remove() {} } as never;
  try {
    m.removeLayer(layer);
  } catch {
    // Leaflet may have stopped half-way: undo what it did by hand
    if (raw.getEvents) (m.off as (events: object, ctx: unknown) => void)(raw.getEvents(), layer);
    delete (m as unknown as { _layers: Record<number, unknown> })._layers[L.stamp(layer)];
  }
  raw._container?.remove();
}

const styles = new Map<string, Promise<unknown>>();
/** The style, labels in the user's language — fetched once per visit; no answer within 8 s = not available. */
function loadStyle(url: string, locale: string): Promise<unknown> {
  const key = `${url}|${locale}`;
  let p = styles.get(key);
  if (!p) {
    p = fetch(url, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: { layers?: [] }) => localStyle(json, locale));
    p.catch(() => styles.delete(key));
    styles.set(key, p);
  }
  return p;
}

/** A Leaflet layer drawing an OpenFreeMap vector style (MapLibre loaded only when needed). */
async function vectorLayer(L: typeof Leaflet, styleUrl: string, attribution: string, locale: string): Promise<Leaflet.MaplibreGL> {
  const [style, gl] = await Promise.all([loadStyle(styleUrl, locale), import("maplibre-gl")]);
  // the worker comes from our own origin (public/maplibre), same file as the installed library
  gl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
  await import("@maplibre/maplibre-gl-leaflet");
  // the credit line goes to Leaflet's (the plugin reads `customAttribution`)
  return L.maplibreGL({ style: style as never, attributionControl: { customAttribution: attribution } });
}

/** A text node (never HTML). */
function text(s: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = s;
  return el;
}

/** The pin's popup: its label and, for in-app links only, a link. */
function popup(p: MapPin, openLabel?: string): HTMLElement {
  const el = document.createElement("div");
  el.dir = document.documentElement.dir || "rtl";
  if (p.label) {
    const b = document.createElement("strong");
    b.textContent = p.label;
    el.appendChild(b);
  }
  if (p.href && p.href.startsWith("/")) {
    const a = document.createElement("a");
    a.href = p.href;
    a.textContent = openLabel ?? p.href;
    a.style.display = "block";
    el.appendChild(a);
  }
  return el;
}
