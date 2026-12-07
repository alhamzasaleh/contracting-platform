"use client";
import { Check, Copy, Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useActionRunner } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";

/**
 * «رابط لغير العميل — هذا المشروع بس» (owner, Dec 2026): a view-only link to this one project for
 * someone else (the client's engineer, an agent). Shown once; a new one replaces the earlier one,
 * never the client's own link.
 */
export function ShareProjectLink({ input, share }: { input: { quote: string } | { contract: string }; share?: (i: Record<string, unknown>) => Promise<ActionResult<{ url: string }>> }) {
  const t = useTranslations("portal");
  const { run, pending } = useActionRunner();
  const [url, setUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  if (!share) return null;
  return (
    <div className="grid gap-2 border-t border-border pt-3" data-testid="share-link">
      <p className="text-[12px] text-muted-foreground">{t("shareHint")}</p>
      {url ? (
        <div className="grid gap-2 rounded-2xl bg-surface-sunken p-3">
          <p className="text-[12px] text-warning">{t("shareOnce")}</p>
          <p className="break-all font-latin text-[12px]" dir="ltr" data-testid="share-url">{url}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false)); }}>
              {copied ? <Check /> : <Copy />} {copied ? t("shareCopied") : t("shareCopy")}
            </Button>
            <Button asChild size="sm" variant="ghost">
              <a href={`https://wa.me/?text=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer"><Share2 /> {t("shareWhatsapp")}</a>
            </Button>
          </div>
        </div>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        loading={pending}
        onClick={() => run(() => share(input), { onSuccess: (r) => { if (r.ok && r.data) { setUrl(r.data.url); setCopied(false); } } })}
      >
        <Share2 /> {url ? t("shareRenew") : t("shareIssue")}
      </Button>
    </div>
  );
}
