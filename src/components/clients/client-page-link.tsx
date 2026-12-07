"use client";
import { Check, Copy, LayoutList, Send, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { useActionRunner } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { WhatsAppButton } from "@/components/whatsapp-button";
import type { ActionResult } from "@/lib/actions";
import { lastValidDay } from "@/lib/contracts";

export type ClientPageLinkState = { active: boolean; expires_at: string | null; first_seen_at: string | null } | null;
type Act<T = undefined> = (i: Record<string, unknown>) => Promise<ActionResult<T>>;
export type ClientPageActions = { issue: Act<{ url: string }>; revoke: Act };

/**
 * «صفحة العميل» on the client's file (owner, Dec 2026, choice «ب»): one link to a page listing all
 * his projects; each opens its own page with the same link. Shown once (only its hash is kept); a
 * new link replaces the old one. Only for staff who see all his projects (the database checks it).
 */
export function ClientPageLink({ clientId, name, phone, link, actions, allowed }: { clientId: string; name: string; phone: string | null; link: ClientPageLinkState; actions?: ClientPageActions; allowed: boolean }) {
  const t = useTranslations("clients");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [url, setUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const active = !!link?.active;
  return (
    <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5" data-testid="client-page-link">
      <h3 className="flex items-center gap-2 text-[17px] font-bold">
        <LayoutList className="size-5 text-primary" /> {t("pageTitle")}
      </h3>
      <p className="text-[13px] text-muted-foreground">{t("pageHint")}</p>
      <p className="text-[13px]">
        {active && link?.expires_at
          ? t("pageActive", { date: fmt.date(lastValidDay(link.expires_at)) })
          : t("pageNone")}
        {active && link?.first_seen_at && <span className="text-muted-foreground"> · {t("pageSeen", { date: fmt.date(link.first_seen_at) })}</span>}
      </p>
      {!allowed ? (
        <p className="text-[12px] text-muted-foreground">{t("pageNotAllowed")}</p>
      ) : (
        <>
          {url && (
            <div className="grid gap-2 rounded-2xl bg-surface-sunken p-3">
              <p className="text-[12px] text-warning">{t("pageOnce")}</p>
              <p className="break-all font-latin text-[12px]" dir="ltr" data-testid="client-page-url">
                {url}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                  }}
                >
                  {copied ? <Check /> : <Copy />} {copied ? t("pageCopied") : t("pageCopy")}
                </Button>
                <WhatsAppButton phone={phone} text={t("pageWa", { name, url })} label={t("pageSend")} variant="primary" />
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={pending}
              variant={active ? "secondary" : "primary"}
              onClick={() =>
                run(actions && (() => actions.issue({ id: clientId })), {
                  onSuccess: (r) => {
                    if (r.ok && r.data) {
                      setUrl(r.data.url);
                      setCopied(false);
                    }
                  },
                })
              }
            >
              <Send /> {active ? t("pageRenew") : t("pageIssue")}
            </Button>
            {active && (
              <Button size="sm" variant="ghost" loading={pending} onClick={() => run(actions && (() => actions.revoke({ id: clientId })), { onSuccess: () => setUrl(null) })}>
                <XCircle /> {t("pageRevoke")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
