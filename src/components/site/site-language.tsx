"use client";

import * as React from "react";
import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";
import { toast } from "sonner";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

/**
 * The public site's language switch (owner, Nov 2026: «the site in both languages, like the
 * system»): Arabic by default; a visitor picks English (or back) and the choice is kept in the
 * same language cookie the system uses. Labelled with the language it switches to.
 */
export function SiteLanguage({ onSwitch }: { onSwitch: (input: { locale: "ar" | "en" }) => Promise<ActionResult> }) {
  const t = useTranslations("site");
  const locale = useLocale();
  const router = useRouter();
  const failure = useFailureText();
  const tc = useTranslations("common");
  const [pending, start] = React.useTransition();
  const next = locale === "ar" ? "en" : "ar";
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={pending}
      lang={next}
      aria-label={t("langSwitch")}
      title={t("langSwitchHint")}
      onClick={() =>
        start(async () => {
          const r = await settle(() => onSwitch({ locale: next }));
          if (!r.ok) return void toast.error(failure(r.error) ?? tc("error"));
          router.refresh();
        })
      }
    >
      {!pending && <Languages />}
      {t("langSwitch")}
    </Button>
  );
}
