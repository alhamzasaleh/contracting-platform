"use client";
import { CalendarCheck, Check, LocateFixed, MapPin, MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { dateAllowed, dateRange, PERIODS, serviceRequestSchema, type Period, type ServiceRequestInput, type SiteService } from "@/lib/site";
import { cn } from "@/lib/utils";

type Pin = { lat: number; lng: number; accuracy: number };

/**
 * «طلب خدمة»: who, where, which services, and a suggested day for the survey visit.
 * Everything a visitor types stays in the form when sending fails.
 */
export function RequestForm({
  services,
  whatsappHref,
  onSubmit,
}: {
  services: SiteService[];
  whatsappHref: string | null;
  onSubmit?: (input: ServiceRequestInput) => Promise<ActionResult<{ number: string }>>;
}) {
  const t = useTranslations("site");
  const locale = useLocale();
  const { fmt } = useFormatter();
  const failure = useFailureText();
  const [pending, startTransition] = React.useTransition();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [period, setPeriod] = React.useState<Period | "any">("any");
  const [pin, setPin] = React.useState<Pin | null>(null);
  const [locating, setLocating] = React.useState(false);
  const [pinError, setPinError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState<string | null>(null);
  const range = React.useMemo(() => dateRange(), []);

  const msg = (key?: string) => (key ? (t.has(`err_${key}`) ? t(`err_${key}`) : t("err_invalid")) : undefined);

  const toggle = (code: string) => setChosen((c) => (c.includes(code) ? c.filter((x) => x !== code) : [...c, code]));

  const locate = () => {
    setPinError(null);
    if (!("geolocation" in navigator)) {
      setPinError(t("pinUnsupported"));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        setPin({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      () => {
        setLocating(false);
        setPinError(t("pinDenied"));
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
      date: String(fd.get("date") ?? ""),
      period: period === "any" ? null : period,
      notes: String(fd.get("notes") ?? ""),
      website: String(fd.get("website") ?? ""),
    };
    // the same rules as the server (which checks again)
    const check = serviceRequestSchema.safeParse(input);
    const issues: Record<string, string> = check.success ? {} : Object.fromEntries([...check.error.issues].reverse().map((i) => [String(i.path[0]), i.message]));
    if (check.success && !dateAllowed(check.data.date)) issues.date = "dateInvalid";
    if (Object.keys(issues).length) {
      setErrors(issues);
      setFormError(null);
      return;
    }
    if (!onSubmit) {
      setSent("R-2026-001");
      return;
    }
    setFormError(null);
    startTransition(async () => {
      const r = await settle(() => onSubmit(input));
      if (r.ok) {
        setErrors({});
        setSent(r.data?.number ?? "");
        return;
      }
      setErrors(r.fieldErrors ?? {});
      if (!r.fieldErrors) setFormError(failure(r.error) ?? (r.error === "rateLimited" || r.error === "tooMany" ? t(`err_${r.error}`) : t("err_error")));
    });
  };

  if (sent !== null) {
    return (
      <div role="status" className="flex flex-col items-center gap-4 rounded-3xl bg-surface p-8 text-center shadow-sm ring-1 ring-border">
        <span className="flex size-14 items-center justify-center rounded-full bg-primary-soft text-primary">
          <Check className="size-7" />
        </span>
        <h3 className="text-xl font-extrabold">{t("sentTitle")}</h3>
        <p className="max-w-md text-[15px] leading-relaxed text-muted-foreground">
          {t("sentBody")}
          {sent && (
            <>
              {" "}
              {t("sentNumber")} <DocNo className="font-bold text-foreground">{sent}</DocNo>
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
      className="@container relative rounded-3xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-8"
    >
      <div className="field-row gap-x-5 gap-y-5 @xl:grid-cols-2">
        <Field id="site-name" label={t("name")} error={msg(errors.name)}>
          <Input name="name" autoComplete="name" maxLength={120} required />
        </Field>
        <Field id="site-phone" label={t("phone")} hint={t("phoneHint")} error={msg(errors.phone)}>
          <Input name="phone" inputMode="tel" autoComplete="tel" dir="ltr" className="font-latin rtl:text-right" placeholder="05xxxxxxxx" maxLength={20} required />
        </Field>
        <Field id="site-city" label={t("city")} error={msg(errors.city)}>
          <Input name="city" autoComplete="address-level2" maxLength={80} required />
        </Field>
        <Field id="site-district" label={t("district")} optional={t("optional")} error={msg(errors.district)}>
          <Input name="district" maxLength={80} />
        </Field>
      </div>

      <fieldset className="mt-6">
        <legend className="mb-3 text-sm font-semibold">{t("services")}</legend>
        <div className="flex flex-wrap gap-2">
          {services.map((s) => {
            const on = chosen.includes(s.code);
            return (
              <button
                key={s.code}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(s.code)}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[14px] font-semibold transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-surface hover:bg-surface-2",
                )}
              >
                {on && <Check className="size-4" />}
                {locale === "en" && s.name_en ? s.name_en : s.name_ar}
              </button>
            );
          })}
        </div>
        {errors.services && <p className="mt-2 text-[13px] font-medium text-danger">{msg(errors.services)}</p>}
      </fieldset>

      <div className="mt-6 rounded-2xl bg-surface-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <MapPin className="size-4 text-primary" /> {t("location")} <span className="font-normal text-subtle-foreground">({t("optional")})</span>
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={locate} loading={locating}>
            <LocateFixed /> {pin ? t("pinAgain") : t("pinMine")}
          </Button>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground" aria-live="polite">
          {pinError ?? (pin ? t("pinSet", { m: fmt.number(Math.round(pin.accuracy)) }) : t("pinHint"))}
        </p>
      </div>

      <div className="mt-6 field-row gap-x-5 gap-y-5 @xl:grid-cols-2">
        <Field id="site-date" label={t("date")} hint={t("dateHint")} optional={t("optional")} error={msg(errors.date)}>
          <Input name="date" type="date" min={range.min} max={range.max} dir="ltr" className="font-latin rtl:text-right" />
        </Field>
        <Field id="site-period" label={t("period")} className="@xl:col-span-2">
          <div role="group" aria-label={t("period")}>
            <Segmented
              name="site-period"
              value={period}
              onChange={setPeriod}
              options={[{ value: "any" as const, label: t("periodAny") }, ...PERIODS.map((p) => ({ value: p, label: t(`period_${p}`) }))]}
            />
          </div>
        </Field>
      </div>

      <div className="mt-6">
        <Field id="site-notes" label={t("notes")} optional={t("optional")} hint={t("notesHint")} error={msg(errors.notes)}>
          <Textarea name="notes" rows={3} maxLength={1000} />
        </Field>
      </div>

      {/* people never see this field; automated senders fill it */}
      <div aria-hidden className="absolute -start-[9999px] h-0 w-0 overflow-hidden">
        <label>
          {t("honeypot")}
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {formError && (
        <p role="alert" className="mt-5 rounded-xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {formError}
        </p>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[12px] leading-relaxed text-subtle-foreground">{t("privacy")}</p>
        <Button type="submit" size="lg" loading={pending} className="shrink-0">
          <CalendarCheck /> {pending ? t("sending") : t("send")}
        </Button>
      </div>
    </form>
  );
}
