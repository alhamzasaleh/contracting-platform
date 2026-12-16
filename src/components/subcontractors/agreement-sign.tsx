"use client";
import { AlertTriangle, Check, FileText, Phone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { phoneForInput } from "@/lib/validation/client-phone";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { SubAgreementView } from "@/lib/data/subcontractors";
import { deviceLabel } from "@/lib/device-label";
import { endsAfterDelivery, signState } from "@/lib/subcontractors/agreement";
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
export function AgreementSignLine({ g, canManage, hasLink, base = "", actions, sub, project }: {
  g: SubAgreementView; canManage: boolean; hasLink: boolean; base?: string; actions?: AgreementSignActions;
  /** who signs it, for the WhatsApp / call next to a waiting agreement or his remark */
  sub?: { name: string; phone: string | null }; project?: string | null;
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
      if (unchanged) return setMsg(t("signNothingChanged"));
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

  const vatOpen = !!g.vat_review;
  const docHref = g.number ? `${base}/print/sub-agreements/${encodeURIComponent(g.number)}` : null;
  const waText = g.number && sub ? t("waAgreementSign", { name: sub.name, number: g.number, project: project ?? "" }) : "";
  // a signed agreement paid by the order's stages has no edit dialog (its price and payments come from the order):
  // its dates and materials change here and go back to him for signature (Sara م2)
  const stagesSigned = state === "signed" && g.schedule === "stages";
  const editing = state === "changed" || state === "edited" || stagesSigned;
  const readHref = docHref && (editing ? `${docHref}?draft=1` : docHref);
  const unchanged = stagesSigned && supplies === (g.supplies ?? "us") && starts === (g.starts_on ?? "") && ends === (g.ends_on ?? "");
  const changeValue = (field: string, value: unknown) =>
    value == null || value === ""
      ? "—"
      : field === "starts_on" || field === "ends_on"
        ? fmt.date(String(value))
        : field === "supplies"
          ? t(value === "sub" ? "signSupplies_sub" : "signSupplies_us")
          : field === "rate"
            ? fmt.money(Number(value))
            : field === "quantity_m2"
              ? fmt.number(Number(value))
              : typeof value === "boolean"
                ? t(value ? "signVal_inc" : "signVal_ex")
                : String(value);
  const sendLabel = stagesSigned ? t("signEditDates") : state === "changed" ? t("signSendEdit") : state === "edited" ? t("signSendAgain") : state === "sent" || state === "remark" ? t("signResend") : t("signSend");
  return (
    <div className="grid gap-1.5 text-[13px]" data-testid="agreement-sign">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {g.number && <span className="font-latin text-muted-foreground">{ltr(g.number)}</span>}
        {signed && (
          <span className="flex items-center gap-1 text-success" data-testid="agreement-signed" title={signed.user_agent ?? undefined}>
            <Check className="size-3.5 shrink-0" aria-hidden />
            {t("signSigned", { name: signed.signed_name ?? "", date: when(signed.signed_at!) })}
            {deviceLabel(signed.user_agent) && <> · <bdi>{deviceLabel(signed.user_agent)}</bdi></>}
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
          <span className="grid gap-0.5">
            <span>{t("signRemarkFrom", { date: when(waiting.remark_at ?? waiting.sent_at) })}</span>
            <span dir="auto" className="whitespace-pre-line font-semibold">«{waiting.remark}»</span>
          </span>
        </p>
      )}
      {state === "remark" && sub?.phone && (
        <p className="flex flex-wrap items-center gap-2" data-testid="agreement-remark-contact">
          <WhatsAppButton phone={sub.phone} text={t("waAgreementRemark", { name: sub.name, number: g.number ?? "" })} label={t("signRemarkReply")} />
          <a href={`tel:${phoneForInput(sub.phone)}`} className="inline-flex min-h-11 items-center gap-1 px-2 font-semibold text-primary hover:underline">
            <Phone className="size-3.5" aria-hidden /> {t("signCall")}
          </a>
        </p>
      )}
      <p className="flex flex-wrap items-center gap-2">
        {docHref && (
          <Link href={docHref} target="_blank" className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline" data-testid="agreement-doc">
            <FileText className="size-3.5" aria-hidden /> {t("signDoc")}
          </Link>
        )}
        {canManage && actions && (state !== "signed" || stagesSigned) && (
          <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={!hasLink || vatOpen} onClick={() => { setMsg(null); setOpen(true); }} data-testid="agreement-send">
            {sendLabel}
          </Button>
        )}
        {canManage && actions && waiting && (
          <Button type="button" size="sm" variant="ghost" className="min-h-11" loading={pending && !open} onClick={withdraw} data-testid="agreement-withdraw">
            {t("signWithdraw")}
          </Button>
        )}
        {canManage && actions && state === "sent" && waText && sub?.phone && <WhatsAppButton phone={sub.phone} text={waText} label={t("sendFromMine")} variant="ghost" />}
        {canManage && actions && state !== "signed" && vatOpen && <span className="text-muted-foreground" data-testid="agreement-vat-open">{t("signVatOpen")}</span>}
        {canManage && actions && state !== "signed" && !vatOpen && !hasLink && (
          <a href="#sub-link" className="inline-flex min-h-11 items-center text-primary hover:underline" data-testid="agreement-no-link">{t("signNoLink")}</a>
        )}
      </p>
      {msg && !open && <p role="alert" className="font-semibold text-danger">{msg}</p>}
      <FormDialog
        open={open}
        onOpenChange={(v) => !v && setOpen(false)}
        title={t(editing ? "signDialogTitleEdit" : "signDialogTitle", { number: ltr(g.number ?? "") })}
        description={t("signDialogBody")}
        pending={pending}
        submitLabel={t("signSend")}
        cancelLabel={t("signBack")}
        noAutoFocus
        onSubmit={send}
      >
        {readHref && (
          <Link href={readHref} target="_blank" className="inline-flex min-h-11 w-fit items-center gap-1 text-[13px] font-semibold text-primary hover:underline" data-testid="agreement-send-doc">
            <FileText className="size-3.5" aria-hidden /> {t("signDocRead")}
          </Link>
        )}
        {state === "changed" && (g.changed ?? []).length > 0 && (
          <div className="grid gap-1 rounded-2xl bg-muted px-4 py-2 text-[13px]" data-testid="agreement-send-changed">
            <p className="font-semibold">{t("signChangedList")}</p>
            <ul className="grid gap-0.5 ps-4">
              {(g.changed ?? []).map((c) => (
                <li key={c.field} className="list-disc">
                  {t("signChangeLine", { field: t(`signField_${c.field}`), from: changeValue(c.field, c.from), to: changeValue(c.field, c.to) })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-[13px] font-semibold">{t("signSupplies")}</legend>
          {(["us", "sub"] as const).map((v) => (
            <label key={v} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3", supplies === v ? "border-primary bg-primary/5" : "border-border")}>
              <input type="radio" className="size-4 accent-primary" name="supplies" value={v} checked={supplies === v} onChange={() => setSupplies(v)} data-testid={`agreement-supplies-${v}`} />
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
        {endsAfterDelivery(ends, g.delivery) && (
          <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="agreement-ends-late">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {t("signEndsLate", { date: fmt.date(g.delivery!) })}
          </p>
        )}
        {msg && <p role="alert" className="text-[13px] font-semibold text-danger">{msg}</p>}
      </FormDialog>
    </div>
  );
}
