"use client";
import { AlertTriangle, Check, FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { SubAgreementView } from "@/lib/data/subcontractors";
import { deviceLabel } from "@/lib/device-label";
import { signState } from "@/lib/subcontractors/agreement";
import { keepTime } from "@/lib/subcontractors/receipt";
import { cn, ltr } from "@/lib/utils";

export type AgreementSignActions = {
  send: (i: { id: string; supplies: "us" | "sub"; starts_on: string; ends_on: string }) => Promise<ActionResult<{ version: number }>>;
  withdraw: (i: { id: string }) => Promise<ActionResult>;
};

/**
 * Piece 5ب, his card: where his signature on this agreement stands, the document, and «إرسال للتوقيع» — the
 * dialog shows the materials side and the dates first (part of what he signs).
 */
export function AgreementSignLine({ g, canManage, hasLink, base = "", actions }: {
  g: SubAgreementView; canManage: boolean; hasLink: boolean; base?: string; actions?: AgreementSignActions;
}) {
  const t = useTranslations("subs");
  const te = useTranslations("errors");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const failure = useFailureText();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [supplies, setSupplies] = React.useState<"us" | "sub">(g.supplies ?? "us");
  const [starts, setStarts] = React.useState(g.starts_on ?? "");
  const [ends, setEnds] = React.useState(g.ends_on ?? "");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const { state, pending: waiting, signed } = signState(g.versions ?? [], g.changed ?? []);
  const when = (d: string) => keepTime(fmt.dateTime(d));
  const errText = (e: string | undefined) => failure(e ?? "error") ?? (te.has(e ?? "") ? te(e!) : tc("error"));

  const send = () =>
    start(async () => {
      setMsg(null);
      if (!starts || !ends || ends < starts) return setMsg(te("agreementDates"));
      if (!actions) return setOpen(false);
      const r = await settle(() => actions.send({ id: g.id, supplies, starts_on: starts, ends_on: ends }));
      if (r.ok) {
        setOpen(false);
        router.refresh();
      } else setMsg(errText(r.error));
    });
  const withdraw = () =>
    start(async () => {
      if (!actions) return;
      const r = await settle(() => actions.withdraw({ id: g.id }));
      if (r.ok) router.refresh();
      else setMsg(errText(r.error));
    });

  const sendLabel = state === "changed" ? t("signSendEdit") : state === "edited" ? t("signSendAgain") : state === "sent" || state === "remark" ? t("signResend") : t("signSend");
  return (
    <div className="grid gap-1.5 text-[13px]" data-testid="agreement-sign">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {g.number && <span className="font-latin text-muted-foreground">{ltr(g.number)}</span>}
        {signed && (
          <span className="flex items-center gap-1 text-success" data-testid="agreement-signed" title={signed.user_agent ?? undefined}>
            <Check className="size-3.5 shrink-0" aria-hidden />
            {t("signSigned", { name: signed.signed_name ?? "", date: when(signed.signed_at!) })}
            {deviceLabel(signed.user_agent) && <> · {deviceLabel(signed.user_agent)}</>}
          </span>
        )}
        {state === "changed" && <span className="font-semibold text-warning" data-testid="agreement-changed">{t("signChanged")}</span>}
        {(state === "sent" || state === "remark") && waiting && (
          <span className="text-muted-foreground" data-testid="agreement-waiting">{t("signWaiting", { date: fmt.date(waiting.sent_at) })}</span>
        )}
        {state === "edited" && <span className="font-semibold text-warning" data-testid="agreement-edited">{t("signEdited")}</span>}
        {state === "unsigned" && <span className="text-muted-foreground" data-testid="agreement-unsigned">{t("signNone")}</span>}
      </p>
      {state === "remark" && waiting?.remark && (
        <p className="flex items-start gap-1.5 rounded-xl bg-warning-soft px-3 py-2" data-testid="agreement-remark">
          <AlertTriangle className="mt-1 size-3.5 shrink-0" aria-hidden />
          <span dir="auto">{t("signRemark", { text: waiting.remark })}</span>
        </p>
      )}
      <p className="flex flex-wrap items-center gap-2">
        {g.number && (
          <Link href={`${base}/print/sub-agreements/${encodeURIComponent(g.number)}`} target="_blank" className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline" data-testid="agreement-doc">
            <FileText className="size-3.5" aria-hidden /> {t("signDoc")}
          </Link>
        )}
        {canManage && actions && state !== "signed" && (
          <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={!hasLink} onClick={() => { setMsg(null); setOpen(true); }} data-testid="agreement-send">
            {sendLabel}
          </Button>
        )}
        {canManage && actions && waiting && (
          <Button type="button" size="sm" variant="ghost" className="min-h-11" loading={pending && !open} onClick={withdraw} data-testid="agreement-withdraw">
            {t("signWithdraw")}
          </Button>
        )}
        {canManage && actions && state !== "signed" && !hasLink && <span className="text-muted-foreground" data-testid="agreement-no-link">{t("signNoLink")}</span>}
      </p>
      {msg && !open && <p role="alert" className="font-semibold text-danger">{msg}</p>}
      <FormDialog
        open={open}
        onOpenChange={(v) => !v && setOpen(false)}
        title={t("signDialogTitle", { number: ltr(g.number ?? "") })}
        description={t("signDialogBody")}
        pending={pending}
        submitLabel={t("signSend")}
        cancelLabel={t("signBack")}
        noAutoFocus
        onSubmit={send}
      >
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-[13px] font-semibold">{t("signSupplies")}</legend>
          {(["us", "sub"] as const).map((v) => (
            <label key={v} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3", supplies === v ? "border-primary bg-primary/5" : "border-border")}>
              <input type="radio" name="supplies" value={v} checked={supplies === v} onChange={() => setSupplies(v)} data-testid={`agreement-supplies-${v}`} />
              <span>{t(`signSupplies_${v}`)}</span>
            </label>
          ))}
        </fieldset>
        <div className="field-row grid gap-3 sm:grid-cols-2">
          <Field id={`starts-${g.id}`} label={t("signStarts")}>
            <Input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} data-testid="agreement-starts" />
          </Field>
          <Field id={`ends-${g.id}`} label={t("signEnds")}>
            <Input type="date" value={ends} min={starts || undefined} onChange={(e) => setEnds(e.target.value)} data-testid="agreement-ends" />
          </Field>
        </div>
        {/* his end after the project's delivery: said, never blocked (ق2) */}
        {g.delivery && ends && ends > g.delivery && (
          <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="agreement-ends-late">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {t("signEndsLate", { date: fmt.date(g.delivery) })}
          </p>
        )}
        {msg && <p role="alert" className="text-[13px] font-semibold text-danger">{msg}</p>}
      </FormDialog>
    </div>
  );
}
