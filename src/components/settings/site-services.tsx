"use client";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

export type SiteServiceRow = { code: string; name_ar: string; name_en: string | null; show_on_site: boolean };

/** Settings → Company: which services the company's website shows (and can be booked for). */
export function SiteServicesCard({ services, canEdit, onSave }: { services: SiteServiceRow[]; canEdit: boolean; onSave?: (input: { codes: string[] }) => Promise<ActionResult> }) {
  const t = useTranslations("siteServices");
  const locale = useLocale();
  const failure = useFailureText();
  const [shown, setShown] = React.useState(() => new Set(services.filter((s) => s.show_on_site).map((s) => s.code)));
  const [dirty, setDirty] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const toggle = (code: string, on: boolean) => {
    setShown((x) => {
      const n = new Set(x);
      if (on) n.add(code);
      else n.delete(code);
      return n;
    });
    setDirty(true);
  };
  const save = () => {
    if (!onSave) {
      toast(t("previewOnly"));
      return;
    }
    startTransition(async () => {
      const r = await settle(() => onSave({ codes: [...shown] }));
      if (r.ok) {
        setDirty(false);
        toast.success(t("saved"));
      } else toast.error(failure(r.error) ?? t("error"));
    });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("hint")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {services.map((s) => (
            <li key={s.code} className="flex min-h-14 items-center justify-between gap-4">
              <span className="text-[15px] font-semibold">{locale === "en" && s.name_en ? s.name_en : s.name_ar}</span>
              <Switch checked={shown.has(s.code)} disabled={!canEdit} onCheckedChange={(v) => toggle(s.code, v)} aria-label={t("showOn", { name: locale === "en" && s.name_en ? s.name_en : s.name_ar })} />
            </li>
          ))}
        </ul>
        {shown.size === 0 && <p className="mt-3 rounded-xl bg-warning-soft px-4 py-3 text-[14px]">{t("none")}</p>}
      </CardContent>
      {canEdit && (
        <CardFooter>
          <Button onClick={save} loading={pending} disabled={!dirty}>
            {t("save")}
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
