"use client";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useClock } from "@/components/clients/requests-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { useFormatter } from "@/components/formatter-provider";
import { bookingSettingsSchema, daySlots, type BookingConfig } from "@/lib/site";
import { cn } from "@/lib/utils";

export type BookingSettingsValues = Omit<BookingConfig, "busy">;

/** Saturday first, as the week reads in Saudi Arabia (0 = Sunday … 6 = Saturday). */
const WEEK = [6, 0, 1, 2, 3, 4, 5] as const;
const GAPS = [60, 90, 120, 150, 180] as const;

/**
 * Settings → «الحجز من الموقع»: the cities the company serves (the site's drop-down), the
 * survey days and hours, and the gap between two visits. A live preview shows the day's slots.
 */
export function BookingSettingsForm({
  values,
  canEdit,
  onSave,
}: {
  values: BookingSettingsValues;
  canEdit: boolean;
  onSave?: (input: BookingSettingsValues) => Promise<ActionResult>;
}) {
  const t = useTranslations("booking");
  const { fmt } = useFormatter();
  const clock = useClock();
  const failure = useFailureText();
  const [v, setV] = React.useState(values);
  const [city, setCity] = React.useState("");
  const [dirty, setDirty] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const set = (patch: Partial<BookingSettingsValues>) => {
    setV((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const check = bookingSettingsSchema.safeParse(v);
  const slots = check.success ? daySlots(v) : [];

  const addCity = () => {
    const c = city.trim();
    if (c.length < 2 || v.cities.includes(c)) return;
    set({ cities: [...v.cities, c] });
    setCity("");
  };

  const save = () => {
    if (!check.success || !onSave) {
      if (!onSave) toast(t("previewOnly"));
      return;
    }
    startTransition(async () => {
      const r = await settle(() => onSave(v));
      if (r.ok) {
        setDirty(false);
        toast.success(t("saved"));
      } else toast.error(failure(r.error) ?? t("error"));
    });
  };

  return (
    <div className="grid gap-5">
      <Card>
        <CardHeader>
          <CardTitle>{t("citiesTitle")}</CardTitle>
          <CardDescription>{t("citiesHint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {v.cities.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {v.cities.map((c) => (
                <li key={c} className="inline-flex min-h-10 items-center gap-1 rounded-full bg-surface-2 ps-4 pe-1 text-[14px] font-semibold">
                  {c}
                  {canEdit && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={t("removeCity", { city: c })} onClick={() => set({ cities: v.cities.filter((x) => x !== c) })}>
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl bg-warning-soft px-4 py-3 text-[14px]">{t("noCities")}</p>
          )}
          {canEdit && (
            <div className="flex flex-wrap items-end gap-2">
              <Field id="booking-city" label={t("addCity")} className="min-w-0 flex-1">
                <Input value={city} onChange={(e) => setCity(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addCity())} maxLength={80} />
              </Field>
              <Button type="button" variant="secondary" onClick={addCity} disabled={city.trim().length < 2}>
                <Plus /> {t("add")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="@container">
        <CardHeader>
          <CardTitle>{t("hoursTitle")}</CardTitle>
          <CardDescription>{t("hoursHint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{t("days")}</legend>
            <div className="flex flex-wrap gap-2">
              {WEEK.map((d) => {
                const on = v.work_days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={!canEdit}
                    aria-pressed={on}
                    onClick={() => set({ work_days: on ? v.work_days.filter((x) => x !== d) : [...v.work_days, d] })}
                    className={cn("min-h-11 rounded-full border px-4 text-[14px] font-semibold", on ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-surface")}
                  >
                    {t(`day_${d}`)}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="field-row gap-x-5 gap-y-5 @xl:grid-cols-3">
            <Field id="booking-start" label={t("from")}>
              <Input type="time" value={v.day_start} disabled={!canEdit} onChange={(e) => set({ day_start: e.target.value })} dir="ltr" className="font-latin rtl:text-right" />
            </Field>
            <Field id="booking-end" label={t("to")} hint={t("toHint")} error={check.success ? undefined : check.error.issues.some((i) => i.path[0] === "day_end") ? t("endBeforeStart") : undefined}>
              <Input type="time" value={v.day_end} disabled={!canEdit} onChange={(e) => set({ day_end: e.target.value })} dir="ltr" className="font-latin rtl:text-right" />
            </Field>
            <Field id="booking-gap" label={t("gap")} error={check.success ? undefined : check.error.issues.some((i) => i.path[0] === "slot_minutes") ? t("noSlot") : undefined}>
              <NativeSelect value={String(v.slot_minutes)} disabled={!canEdit} onChange={(e) => set({ slot_minutes: Number(e.target.value) })}>
                {(GAPS.includes(v.slot_minutes as (typeof GAPS)[number]) ? GAPS : [...GAPS, v.slot_minutes].sort((a, b) => a - b)).map((g) => (
                  <option key={g} value={g}>
                    {t("minutes", { n: fmt.number(g) })}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="booking-ahead" label={t("ahead")}>
              <NativeSelect value={String(v.days_ahead)} disabled={!canEdit} onChange={(e) => set({ days_ahead: Number(e.target.value) })}>
                {[7, 14, 30, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {t("daysN", { n: fmt.number(n) })}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="rounded-2xl bg-surface-2 p-4">
            <p className="text-sm font-semibold">{t("previewSlots")}</p>
            <p className="mt-2 flex flex-wrap gap-2 text-[14px]">
              {slots.length ? slots.map((s) => <span key={s} className="rounded-full bg-surface px-3 py-1 ring-1 ring-border">{clock(s)}</span>) : t("noSlotsDay")}
            </p>
          </div>
        </CardContent>
      </Card>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} loading={pending} disabled={!dirty || !check.success}>
            {t("save")}
          </Button>
          {dirty && <span className="text-[13px] text-muted-foreground">{t("unsaved")}</span>}
        </div>
      )}
    </div>
  );
}
