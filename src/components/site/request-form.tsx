"use client";
import { CalendarCheck, Check, LocateFixed, MapPin, MessageCircle } from "lucide-react";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { useClock } from "@/components/clients/requests-view";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { LatLng } from "@/lib/geo";
import { cityLabel, knownCityCenter } from "@/lib/saudi-cities";
import { availableSlots, serviceRequestSchema, type BookingConfig, type ServiceRequestInput, type SiteService } from "@/lib/site";
import { cn } from "@/lib/utils";

type Pin = { lat: number; lng: number; accuracy: number | null };

/** the whole country, when the city's centre isn't known (the visitor zooms to the spot) */
const SAUDI_VIEW = { lat: 23.9, lng: 45.1, zoom: 5 };

const SiteMap = dynamic(() => import("@/components/maps/site-map").then((m) => m.SiteMap), { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-2xl bg-surface-sunken" /> });

/** One numbered step of the form — a component of its own (never defined inside the form, or its fields would be re-created on every change). */
function Step({ n, title, children, error }: { n: string; title: string; children: React.ReactNode; error?: string }) {
  return (
    <fieldset className="grid gap-3 border-b border-border/70 py-5 first:pt-0 last:border-0 last:pb-0 sm:gap-4 sm:py-7">
      <legend className="contents">
        <span className="flex items-center gap-2.5 text-[15px] font-extrabold sm:gap-3 sm:text-[17px]">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-basalt font-latin text-[13px] text-gypsum sm:size-8 sm:text-[14px] dark:bg-gypsum dark:text-basalt">{n}</span>
          {title}
        </span>
      </legend>
      {children}
      {error && <p className="text-[13px] font-medium text-danger">{error}</p>}
    </fieldset>
  );
}

/**
 * «احجز معاينة» in four short steps: the service, where, an open day and time (only free
 * times are offered — a held or booked time is gone), then name and mobile. Checked with the
 * server's own rules before sending; everything typed stays when sending fails.
 */
export function RequestForm({
  services,
  booking,
  whatsappHref,
  onSubmit,
  onCityCenter,
}: {
  /** where the map opens for a city not in the built-in list (server lookup) */
  onCityCenter?: (input: { name: string }) => Promise<ActionResult<LatLng | null>>;
  services: SiteService[];
  booking: BookingConfig;
  whatsappHref: string | null;
  onSubmit?: (input: ServiceRequestInput) => Promise<ActionResult<{ number: string }>>;
}) {
  const t = useTranslations("site");
  const locale = useLocale();
  const { fmt } = useFormatter();
  const clock = useClock();
  const failure = useFailureText();
  const [pending, startTransition] = React.useTransition();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  // kept as codes / keys and turned into text when drawn, so switching the language changes them too
  const [formError, setFormError] = React.useState<string | null>(null);
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [day, setDay] = React.useState<string | null>(null);
  const [time, setTime] = React.useState<string | null>(null);
  const [pin, setPin] = React.useState<Pin | null>(null);
  const [locatingNow, setLocatingNow] = React.useState(false);
  // each locate / map pick bumps it: an answer from an older «my location» never overrides a later pick
  const locating = React.useRef(0);
  const [pinError, setPinError] = React.useState<"pinUnsupported" | "pinDenied" | null>(null);
  const formText = (code: string) =>
    code === "slotTaken" ? t("err_slotTaken") : (failure(code) ?? (code === "rateLimited" || code === "tooMany" ? t(`err_${code}`) : t("err_error")));
  const [sent, setSent] = React.useState<{ number: string; date: string; time: string } | null>(null);
  const [taken, setTaken] = React.useState<{ date: string; time: string }[]>([]);
  const [city, setCity] = React.useState("");
  // the map opens on the city the visitor picked: the built-in list, else one lookup on the server —
  // asked when the city is settled (picked from the list, or the typing field left), never per key
  const [lookedUp, setLookedUp] = React.useState<{ name: string; center: LatLng | null } | null>(null);
  const known = knownCityCenter(city);
  const center = known ?? (lookedUp && lookedUp.name === city.trim() ? lookedUp.center : null);
  const lookUp = (name: string) => {
    const n = name.trim();
    if (n.length < 2 || knownCityCenter(n) || !onCityCenter || lookedUp?.name === n) return;
    void settle(() => onCityCenter({ name: n })).then((r) => {
      if (r.ok) setLookedUp({ name: n, center: r.data ?? null });
    });
  };
  // a pin belongs to the city it was set in: another city starts without one
  const changeCity = (next: string) => {
    setCity(next);
    setPin(null);
    setPinError(null);
    locating.current += 1;
    setLocatingNow(false);
  };

  // computed in the browser from the settings + busy times; the server checks again
  const days = React.useMemo(() => availableSlots({ ...booking, busy: [...booking.busy, ...taken] }), [booking, taken]);
  const dayTimes = days.find((d) => d.date === day)?.times ?? [];

  const msg = (key?: string) => (key ? (t.has(`err_${key}`) ? t(`err_${key}`) : t("err_invalid")) : undefined);
  const toggle = (code: string) => setChosen((c) => (c.includes(code) ? c.filter((x) => x !== code) : [...c, code]));
  const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { ...opts, timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

  const locate = () => {
    setPinError(null);
    if (!("geolocation" in navigator)) {
      setPinError("pinUnsupported");
      return;
    }
    const ask = ++locating.current;
    setLocatingNow(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (ask !== locating.current) return;
        setLocatingNow(false);
        setPin({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      () => {
        if (ask !== locating.current) return;
        setLocatingNow(false);
        setPinError("pinDenied");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const submit = (fd: FormData) => {
    const input: ServiceRequestInput = {
      name: String(fd.get("name") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      city: String(fd.get("city") ?? ""),
      district: String(fd.get("district") ?? ""),
      services: chosen,
      latitude: pin?.lat ?? null,
      longitude: pin?.lng ?? null,
      date: day ?? "",
      time: time ?? "",
      notes: String(fd.get("notes") ?? ""),
      website: String(fd.get("website") ?? ""),
    };
    // the same rules as the server (which checks again)
    const check = serviceRequestSchema.safeParse(input);
    const issues: Record<string, string> = check.success ? {} : Object.fromEntries([...check.error.issues].reverse().map((i) => [String(i.path[0]), i.message]));
    if (booking.cities.length && input.city && !booking.cities.includes(input.city)) issues.city = "cityInvalid";
    if (issues.date || issues.time) issues.slot = "slotRequired";
    if (Object.keys(issues).length) {
      setErrors(issues);
      setFormError(null);
      return;
    }
    if (!onSubmit) {
      setSent({ number: "R-2026-001", date: input.date, time: input.time });
      return;
    }
    setFormError(null);
    startTransition(async () => {
      const r = await settle(() => onSubmit(input));
      if (r.ok) {
        setErrors({});
        setSent({ number: r.data?.number ?? "", date: input.date, time: input.time });
        return;
      }
      setErrors(r.fieldErrors ?? {});
      if (r.error === "slotTaken") {
        // someone took it a moment ago: take it off the list and ask for another
        setTaken((x) => [...x, { date: input.date, time: input.time }]);
        setTime(null);
        setFormError("slotTaken");
        return;
      }
      if (!r.fieldErrors) setFormError(r.error);
    });
  };

  if (sent) {
    return (
      <div role="status" className="flex flex-col items-center gap-4 rounded-[2rem] bg-surface p-8 text-center shadow-sm ring-1 ring-border sm:p-12">
        <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-8" />
        </span>
        <h3 className="text-2xl font-extrabold">{t("sentTitle")}</h3>
        <p className="text-[17px] font-semibold">
          {dayLabel(sent.date, { weekday: "long", day: "numeric", month: "long" })} — {clock(sent.time)}
        </p>
        <p className="max-w-md text-[15px] leading-relaxed text-muted-foreground">
          {t("sentBody")}
          {sent.number && (
            <>
              {" "}
              {t("sentNumber")} <DocNo className="font-bold text-foreground">{sent.number}</DocNo>
            </>
          )}
        </p>
        {whatsappHref && (
          <Button asChild variant="secondary">
            <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
              <MessageCircle /> {t("whatsapp")}
            </a>
          </Button>
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
      noValidate
      className="@container relative rounded-3xl bg-surface p-4 max-sm:[&_input:not([type=checkbox])]:h-11 max-sm:[&_select]:h-11 max-sm:[&_input]:text-[16px] max-sm:[&_select]:text-[16px] max-sm:[&_textarea]:text-[16px] shadow-[0_30px_60px_-30px_rgb(34_38_42/0.35)] ring-1 ring-border sm:rounded-[2rem] sm:p-9"
    >
      <Step n={fmt.number(1)} title={t("stepService")} error={msg(errors.services)}>
        <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
          {services.map((s) => {
            const on = chosen.includes(s.code);
            return (
              <button
                key={s.code}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(s.code)}
                className={cn(
                  "flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3.5 text-start text-[14px] font-bold transition-colors sm:min-h-14 sm:rounded-2xl sm:px-4 sm:text-[15px]",
                  on ? "border-primary bg-primary-soft text-foreground" : "border-border-strong bg-surface hover:bg-surface-2",
                )}
              >
                {locale === "en" && s.name_en ? s.name_en : s.name_ar}
                <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-border-strong")}>
                  {on && <Check className="size-4" />}
                </span>
              </button>
            );
          })}
        </div>
      </Step>

      <Step n={fmt.number(2)} title={t("stepPlace")}>
        <div className="field-row gap-x-4 gap-y-4 @xl:grid-cols-2">
          <Field id="site-city" label={t("city")} error={msg(errors.city)}>
            {booking.cities.length ? (
              <NativeSelect name="city" value={city} onChange={(e) => (changeCity(e.target.value), lookUp(e.target.value))} required>
                <option value="" disabled>
                  {t("cityPick")}
                </option>
                {booking.cities.map((c) => (
                  <option key={c} value={c}>
                    {cityLabel(c, locale)}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <Input name="city" value={city} onChange={(e) => changeCity(e.target.value)} onBlur={(e) => lookUp(e.target.value)} autoComplete="address-level2" maxLength={80} required />
            )}
          </Field>
          <Field id="site-district" label={t("district")} optional={t("optional")} error={msg(errors.district)}>
            <Input name="district" maxLength={80} />
          </Field>
        </div>
        {city.trim().length >= 2 && (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex min-w-0 items-center gap-2 text-[14px] font-semibold">
                <MapPin className="size-4 shrink-0 text-primary" /> {t("location")} <span className="font-normal text-subtle-foreground">({t("optional")})</span>
              </p>
              <Button type="button" variant="secondary" size="sm" onClick={locate} loading={locatingNow}>
                <LocateFixed /> {t("pinMine")}
              </Button>
            </div>
            <SiteMap
              pins={[]}
              center={center ? { ...center, zoom: 12 } : SAUDI_VIEW}
              pick={{ value: pin, onChange: (p) => ((locating.current += 1), setLocatingNow(false), setPin({ ...p, accuracy: null }), setPinError(null)) }}
              label={t("mapLabel")}
              layer="light"
              className="h-56 sm:h-72"
            />
            <p className="text-[13px] leading-relaxed text-muted-foreground" aria-live="polite">
              {(pinError && t(pinError)) ?? (!pin && !known && lookedUp?.name === city.trim() && !lookedUp.center ? t("cityNotFound") : pin ? (pin.accuracy != null ? t("pinSet", { m: fmt.number(Math.round(pin.accuracy)) }) : t("pinPicked")) : t("pinHint"))}
            </p>
          </div>
        )}
      </Step>

      <Step n={fmt.number(3)} title={t("stepTime")} error={errors.slot ? t("err_slotRequired") : undefined}>
        {days.length === 0 ? (
          <p className="rounded-2xl bg-surface-2 px-4 py-3 text-[14px]">{t("noSlots")}</p>
        ) : (
          <>
            <div role="radiogroup" aria-label={t("pickDay")} className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-2 [mask-image:linear-gradient(to_left,transparent,#000_20px,#000_calc(100%-20px),transparent)] sm:-mx-9 sm:scroll-px-9 sm:px-9">
              {days.map((d) => {
                const on = d.date === day;
                return (
                  <button
                    key={d.date}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => (setDay(d.date), setTime(null))}
                    className={cn(
                      "flex min-w-[3.75rem] shrink-0 snap-start flex-col items-center rounded-xl border px-2.5 py-1.5 transition-colors sm:min-w-[4.75rem] sm:gap-0.5 sm:rounded-2xl sm:px-3 sm:py-2.5",
                      on ? "border-basalt bg-basalt text-gypsum dark:border-gypsum dark:bg-gypsum dark:text-basalt" : "border-border-strong bg-surface hover:bg-surface-2",
                    )}
                  >
                    <span className="text-[11px] font-semibold opacity-80 sm:text-[12px]">{dayLabel(d.date, { weekday: "short" })}</span>
                    <span className="font-latin text-[17px] leading-tight font-extrabold sm:text-[20px]">{fmt.number(Number(d.date.slice(8)))}</span>
                    <span className="text-[11px] opacity-80 sm:text-[12px]">{dayLabel(d.date, { month: "short" })}</span>
                  </button>
                );
              })}
            </div>
            {day ? (
              <div role="radiogroup" aria-label={t("pickTime")} className="grid grid-cols-2 gap-2 @md:grid-cols-4">
                {dayTimes.map((tm) => {
                  const on = tm === time;
                  return (
                    <button
                      key={tm}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setTime(tm)}
                      className={cn(
                        "min-h-10 rounded-xl border text-[14px] font-bold transition-colors sm:min-h-12 sm:rounded-2xl sm:text-[15px]",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-surface hover:bg-surface-2",
                      )}
                    >
                      {clock(tm)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[14px] text-muted-foreground">{t("pickDayFirst")}</p>
            )}
          </>
        )}
      </Step>

      <Step n={fmt.number(4)} title={t("stepYou")}>
        <div className="field-row gap-x-4 gap-y-4 @xl:grid-cols-2">
          <Field id="site-name" label={t("name")} error={msg(errors.name)}>
            <Input name="name" autoComplete="name" maxLength={120} required />
          </Field>
          <Field id="site-phone" label={t("phone")} hint={t("phoneHint")} error={msg(errors.phone)}>
            <Input name="phone" inputMode="tel" autoComplete="tel" dir="ltr" className="font-latin rtl:text-right" placeholder="05xxxxxxxx" maxLength={20} required />
          </Field>
        </div>
        <Field id="site-notes" label={t("notes")} optional={t("optional")} error={msg(errors.notes)}>
          <Textarea name="notes" rows={2} maxLength={1000} placeholder={t("notesHint")} />
        </Field>
      </Step>

      {/* people never see this field; automated senders fill it */}
      <div aria-hidden className="absolute -start-[9999px] h-0 w-0 overflow-hidden">
        <label>
          {t("honeypot")}
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {formError && (
        <p role="alert" className="mt-6 rounded-xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {formText(formError)}
        </p>
      )}

      <div className="mt-7 grid gap-3">
        <Button type="submit" size="lg" loading={pending} className="w-full sm:min-h-14 sm:text-base">
          <CalendarCheck />
          {pending ? t("sending") : day && time ? t("sendAt", { day: dayLabel(day, { weekday: "long", day: "numeric", month: "long" }), time: clock(time) }) : t("send")}
        </Button>
        <p className="text-center text-[12px] leading-relaxed text-subtle-foreground">{t("privacy")}</p>
      </div>
    </form>
  );
}
