"use client";
import { ArrowDown, Check, FileSignature } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { Field } from "@/components/ui/field";
import { IdNumberField } from "@/components/portal/id-number-field";
import { SignaturePad } from "@/components/portal/portal-view";
import { PrintButton } from "@/components/quotes/print-button";
import { Rights } from "@/components/rights";
import { SubAgreementDocument } from "@/components/subcontractors/agreement-document";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { SignedTerm, TermChange } from "@/lib/subcontractors/agreement";
import { m2Digits } from "@/lib/subcontractors/portal";
import { keepTime } from "@/lib/subcontractors/receipt";
import type { SubPortalAgreementDoc } from "@/lib/sub-portal";
import { cn, ltr } from "@/lib/utils";
import { idDigits } from "@/lib/validation/national-id";

export type SubAgreementSignAction = (i: unknown) => Promise<ActionResult<{ status: "sent" | "signed"; signed_at: string | null; signed_name: string | null; remark?: string | null; remark_at?: string | null }>>;

/** the agreement's state on his page list (piece 5ب): nothing before it was sent to him */
export type PortalSign = { status: "sent" | "signed"; version: number; sent_at: string; signed_at: string | null; signed_name: string | null; remarked: boolean } | null;

/** «السعر: 12.00 ← 13.00»: a term staff changed after he signed, in words he reads */
export function useTermChangeText() {
  const t = useTranslations("subPage");
  const { fmt } = useFormatter();
  const val = (field: SignedTerm, v: unknown): string => {
    if (v == null || v === "") return t("agVal_none");
    switch (field) {
      case "rate":
        return fmt.number(Number(v), 2);
      case "quantity_m2":
        return `${fmt.number(Number(v), m2Digits(Number(v)))} m²`;
      case "starts_on":
      case "ends_on":
        return fmt.date(String(v));
      case "price_includes_vat":
        return t(v === true || v === "true" ? "agVal_inc" : "agVal_ex");
      case "basis":
      case "schedule":
      case "supplies":
        return t(`agVal_${String(v)}` as "agVal_lump");
      default:
        return String(v);
    }
  };
  return (c: TermChange) => t("agChange", { field: t(`agField_${c.field}` as "agField_rate"), from: val(c.field, c.from), to: val(c.field, c.to) });
}

function TermChanges({ changed }: { changed: TermChange[] }) {
  const t = useTranslations("subPage");
  const text = useTermChangeText();
  if (!changed.length) return null;
  return (
    <div className="grid gap-0.5 text-[13px] text-warning" data-testid="agreement-changed-list">
      <p className="font-semibold">{t("agChanged")}</p>
      {changed.map((c) => (
        <p key={c.field}>{text(c)}</p>
      ))}
    </div>
  );
}

/** One agreement's line on his page: waiting for his signature, his remark, or signed (with what changed after) */
export function AgreementPortalLine({ number, sign, changed, base, primary }: { number?: string | null; sign: PortalSign | undefined; changed?: TermChange[]; base: string; primary: boolean }) {
  const t = useTranslations("subPage");
  const { fmt } = useFormatter();
  if (!sign || !number) return null;
  const href = `${base}/agreement/${encodeURIComponent(number)}`;
  if (sign.status === "signed") {
    return (
      <div className="grid gap-1.5" data-testid="agreement-portal-signed">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <Check className="size-4 shrink-0 text-success" aria-hidden />
          <span>{t("agSigned", { number: ltr(number), date: fmt.date(sign.signed_at ?? sign.sent_at) })}</span>
          <Link href={href} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="agreement-portal-open">
            {t("agOpen")}
          </Link>
        </p>
        <TermChanges changed={changed ?? []} />
      </div>
    );
  }
  return (
    <div className={cn("grid gap-2 rounded-2xl px-4 py-3 text-[13px]", sign.remarked ? "bg-muted" : "bg-warning-soft")} data-testid="agreement-portal-sent">
      <p className="flex items-start gap-1.5 font-semibold">
        <FileSignature className="mt-0.5 size-4 shrink-0" aria-hidden />
        {sign.remarked ? t("agRemarked", { number: ltr(number) }) : t("agSent", { number: ltr(number) })}
      </p>
      {!sign.remarked && <p className="text-muted-foreground">{t("agSentHint", { date: fmt.date(sign.sent_at) })}</p>}
      <Link href={href} className={cn(buttonVariants({ variant: primary && !sign.remarked ? "primary" : "secondary", size: "sm" }), "min-h-11 w-full justify-center sm:w-fit")} data-testid="agreement-portal-review">
        {t("agReview")}
      </Link>
    </div>
  );
}

/**
 * His agreement page (/s/<SC>/<token>/agreement/<SA>): the whole text first, the signature at its end
 * («read first» as on the client's page). A signed one is his copy, with what changed after it.
 */
export function SubAgreementPortalView({ number, token, agreement, doc, logoUrl, action }: {
  number: string; token: string; agreement: string; doc: SubPortalAgreementDoc; logoUrl: string | null; action?: SubAgreementSignAction;
}) {
  const t = useTranslations("subPage");
  const { fmt } = useFormatter();
  const base = `/s/${encodeURIComponent(number)}/${token}`;
  const [state, setState] = React.useState<{ status: "sent" | "signed"; signed_at: string | null; signed_name: string | null; signature: string | null; remark: string | null; remark_at: string | null }>({
    status: doc.status, signed_at: doc.signed_at, signed_name: doc.signed_name, signature: doc.signature, remark: doc.remark, remark_at: doc.remark_at,
  });
  const signed = state.status === "signed";
  const docVersion = { version: doc.version, status: state.status, sent_at: doc.sent_at, signed_at: state.signed_at, signed_name: state.signed_name, signature: state.signature, id_number: doc.id_number ?? null };
  return (
    <main className="mx-auto grid max-w-[860px] gap-4 px-4 py-6 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={base} className="inline-flex min-h-11 items-center text-[14px] text-primary hover:underline">
          {t("agBack")}
        </Link>
        {signed && <PrintButton pdfHref={`${base}/pdf/${encodeURIComponent(agreement)}`} />}
      </div>
      {signed ? (
        <div className="grid gap-2 print:hidden">
          <p className="flex items-center gap-1.5 rounded-2xl bg-success-soft px-4 py-3 text-[14px] font-semibold" data-testid="agreement-signed-banner">
            <Check className="size-4 shrink-0 text-success" aria-hidden /> {t("agSignedDone", { date: keepTime(fmt.dateTime(state.signed_at ?? doc.sent_at)) })}
          </p>
          <TermChanges changed={doc.changed} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[14px] print:hidden">
          <span>{t("agReadFirst")}</span>
          <a href="#sign" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "gap-1")} data-testid="agreement-go-sign">
            <ArrowDown className="size-4" aria-hidden /> {t("agGoSign")}
          </a>
        </div>
      )}
      {/* a phone reads the text at its own size; the sheet from sm and on paper */}
      <div className="sm:hidden print:hidden">
        <SubAgreementDocument natural terms={doc.terms} logoUrl={logoUrl} version={docVersion} />
      </div>
      <div className="hidden sm:block print:block">
        <SubAgreementDocument terms={doc.terms} logoUrl={logoUrl} version={docVersion} />
      </div>
      {!signed && (
        <SignForm
          number={number}
          token={token}
          agreement={agreement}
          version={doc.version}
          idNeeded={doc.id_needed}
          remark={state.remark}
          remarkAt={state.remark_at}
          action={action}
          onDone={(r, signature) => {
            setState((s) => ({ ...s, ...r, signature: signature ?? s.signature, remark: r.remark ?? s.remark, remark_at: r.remark_at ?? s.remark_at }));
            // signed: back to the top, where the page now says so (Sara, 5ب)
            if (r.status === "signed") window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
      <footer className="pt-2 text-center text-[12px] print:hidden">
        <Rights className="text-subtle-foreground" />
      </footer>
    </main>
  );
}

function SignForm({ number, token, agreement, version, idNeeded, remark, remarkAt, action, onDone }: {
  number: string; token: string; agreement: string; version: number; idNeeded: boolean; remark: string | null; remarkAt: string | null;
  action?: SubAgreementSignAction;
  onDone: (r: { status: "sent" | "signed"; signed_at: string | null; signed_name: string | null; remark?: string | null; remark_at?: string | null }, signature?: string | null) => void;
}) {
  const t = useTranslations("subPage");
  const te = useTranslations("errors");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const failure = useFailureText({ clientPage: true });
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [signature, setSignature] = React.useState<string | null>(null);
  const [id, setId] = React.useState("");
  const [mode, setMode] = React.useState<"sign" | "remark">("sign");
  const [text, setText] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [changed, setChanged] = React.useState(false);
  const [pending, start] = React.useTransition();

  const send = (kind: "sign" | "remark") =>
    start(async () => {
      setMsg(null);
      const idNo = String(idDigits(id));
      if (kind === "sign") {
        if (name.trim().length < 2) return setMsg(te("subAgreementName"));
        if (!signature) return setMsg(te("subAgreementSignature"));
        if (idNeeded && !/^\d{10}$/.test(idNo)) return setMsg(te("subAgreementId"));
      } else if (text.trim().length < 3) return setMsg(te("subAgreementRemark"));
      if (!action) {
        // the preview: the page as it would be after the answer
        const now = new Date().toISOString();
        if (kind === "remark") { setMode("sign"); setText(""); }
        return onDone(kind === "sign" ? { status: "signed", signed_at: now, signed_name: name.trim() } : { status: "sent", signed_at: null, signed_name: null, remark: text.trim(), remark_at: now }, kind === "sign" ? signature : null);
      }
      const r = await settle(() =>
        action({
          number, token, agreement, version, action: kind,
          name: kind === "sign" ? name.trim() : null,
          signature: kind === "sign" ? signature : null,
          id_number: kind === "sign" && idNeeded ? idNo : null,
          remark: kind === "remark" ? text.trim() : null,
        }),
      );
      if (r.ok && r.data) {
        onDone(r.data, kind === "sign" ? signature : null);
        if (kind === "remark") { setMode("sign"); setText(""); }
        router.refresh();
      } else if (!r.ok) {
        if (r.error === "subAgreementChanged") setChanged(true);
        setMsg(failure(r.error ?? "error") ?? (te.has(r.error ?? "") ? te(r.error!) : tc("error")));
      }
    });

  return (
    <section id="sign" className="grid scroll-mt-24 gap-4 rounded-3xl border border-border bg-surface p-5 print:hidden" data-testid="agreement-sign-form">
      <h2 className="text-[17px] font-bold">{t("agSignTitle")}</h2>
      {remark && (
        <div className="grid gap-1.5 rounded-2xl bg-muted px-4 py-3 text-[14px]" data-testid="agreement-remark-sent">
          <p className="text-[13px] text-muted-foreground">{t("agRemarkSent", { date: keepTime(fmt.dateTime(remarkAt ?? new Date().toISOString())) })}</p>
          <p className="whitespace-pre-line border-s-4 border-sand ps-3 font-semibold">«{remark}»</p>
          <p className="text-[13px]">{t("agRemarkNext")}</p>
        </div>
      )}
      {mode === "sign" ? (
        <>
          <Field id="ag-name" label={t("agName")} hint={t("agNameHint")}>
            <Input value={name} onChange={(e) => { setName(e.target.value); setMsg(null); }} maxLength={160} autoComplete="name" className="text-[16px]" data-testid="agreement-name" />
          </Field>
          {idNeeded && <IdNumberField id="ag-id" value={id} onChange={(v) => { setId(v); setMsg(null); }} label={t("agIdLabel")} hint={t("agIdHint")} />}
          <SignaturePad onChange={(v) => { setSignature(v); setMsg(null); }} doneHint={t("agSignDone")} />
          <p className="text-[13px] text-muted-foreground">{t("agFinal")}</p>
          {msg && <p className="text-[13px] font-semibold text-danger" role="alert">{msg}</p>}
          {changed && (
            <Button type="button" variant="secondary" className="w-full sm:w-fit" onClick={() => router.refresh()}>
              {t("agChangedReload")}
            </Button>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => send("sign")} className="w-full sm:w-fit" data-testid="agreement-sign">
              {t("agSign")}
            </Button>
            {!remark && (
              <Button type="button" variant="secondary" disabled={pending} onClick={() => { setMsg(null); setMode("remark"); }} className="w-full sm:w-fit" data-testid="agreement-remark-open">
                {t("agRemarkInstead")}
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <Field id="ag-remark" label={t("agRemark")} hint={t("agRemarkHint")}>
            <Textarea value={text} onChange={(e) => { setText(e.target.value); setMsg(null); }} maxLength={500} rows={3} className="text-[16px]" data-testid="agreement-remark-text" />
          </Field>
          {msg && <p className="text-[13px] font-semibold text-danger" role="alert">{msg}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => send("remark")} className="w-full sm:w-fit" data-testid="agreement-remark-send">
              {t("agRemarkSend")}
            </Button>
            <Button type="button" variant="secondary" disabled={pending} onClick={() => { setMsg(null); setMode("sign"); }} className="w-full sm:w-fit">
              {tc("back")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
