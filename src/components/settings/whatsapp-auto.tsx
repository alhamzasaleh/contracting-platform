"use client";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

/**
 * Settings → Company: automatic WhatsApp messages from the company's number (owner, Dec 2026).
 * Off by default; switched on once Meta approved the templates. The ready «send from my WhatsApp»
 * buttons stay on every page either way.
 */
export function WhatsAppAutoCard({ on, connected, canEdit, onSave }: { on: boolean; connected: boolean; canEdit: boolean; onSave?: (input: { on: boolean }) => Promise<ActionResult> }) {
  const t = useTranslations("waAuto");
  const failure = useFailureText();
  const [value, setValue] = React.useState(on);
  const [pending, startTransition] = React.useTransition();
  const change = (v: boolean) => {
    if (!onSave) {
      toast(t("previewOnly"));
      return;
    }
    setValue(v);
    startTransition(async () => {
      const r = await settle(() => onSave({ on: v }));
      if (r.ok) toast.success(v ? t("savedOn") : t("savedOff"));
      else {
        setValue(!v);
        toast.error(failure(r.error) ?? t("error"));
      }
    });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {t("title")}
          <Badge tone={connected ? "success" : "warning"}>{connected ? t("connected") : t("notConnected")}</Badge>
        </CardTitle>
        <CardDescription>{t("hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <label className="flex min-h-14 items-center justify-between gap-4">
          <span className="text-[15px] font-semibold">{t("switch")}</span>
          <Switch checked={value} disabled={!canEdit || pending || (!connected && !value)} onCheckedChange={change} aria-label={t("switch")} />
        </label>
        <ul className="grid list-disc gap-1 ps-5 text-[13px] text-muted-foreground">
          <li>{t("covers")}</li>
          <li>{t("buttonsStay")}</li>
          <li>{t("approval")}</li>
        </ul>
        {!connected && <p className="rounded-xl bg-warning-soft px-4 py-3 text-[13px]">{t("notConnectedHint")}</p>}
      </CardContent>
    </Card>
  );
}
