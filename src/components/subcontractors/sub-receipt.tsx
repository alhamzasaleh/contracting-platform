"use client";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { keepTime, receiptAsked, type ReceiptAck } from "@/lib/subcontractors/receipt";
import { ltr } from "@/lib/utils";

export type SubReceiptAction = (i: unknown) => Promise<ActionResult<ReceiptAck>>;

/**
 * Piece 5أ: on his page, each live voucher of his says «استلمتها» (final, after one confirmation) or
 * «ما وصلتني بعد» (once, optional note; he may still confirm after it). Nothing about his money moves.
 * Vouchers issued before the piece was published get a small link instead of two buttons (no pressing — Sara).
 */
export function SubReceipt({ number, token, voucher, amount, method, paidOn, at, ack, primary, action }: {
  number: string; token: string; voucher: string; amount: number; method: string; paidOn: string;
  /** when the voucher was issued: asked with buttons only after the piece was published */
  at?: string | null;
  ack: ReceiptAck | null | undefined;
  /** the newest voucher he hasn't answered at all carries the page's one clay button */
  primary: boolean;
  action?: SubReceiptAction;
}) {
  const t = useTranslations("subPage");
  const ts = useTranslations("subs");
  const te = useTranslations("errors");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const failure = useFailureText({ clientPage: true });
  const router = useRouter();
  const [mine, setMine] = React.useState<ReceiptAck | null>(ack ?? null);
  const [open, setOpen] = React.useState<"received" | "reported" | null>(null);
  const [note, setNote] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const cur = mine ?? ack ?? null;
  const when = (d: string) => keepTime(fmt.dateTime(d));
  const asked = receiptAsked(at);

  const send = (kind: "received" | "reported") =>
    start(async () => {
      setMsg(null);
      const trimmed = note.trim();
      if (kind === "reported" && trimmed && trimmed.length < 3) return setMsg(te("subReceiptNote"));
      if (!action) {
        // the preview: the page as it would be after the answer
        const now = new Date().toISOString();
        setMine(kind === "received" ? { status: "received", received_at: now, reported_at: cur?.reported_at ?? null, note: cur?.note ?? null } : { status: "reported", received_at: null, reported_at: now, note: trimmed || null });
        setOpen(null);
        return;
      }
      const r = await settle(() => action({ number, token, voucher, action: kind, note: kind === "reported" ? trimmed || null : null }));
      if (r.ok && r.data) {
        setMine(r.data);
        setOpen(null);
        router.refresh();
      } else if (!r.ok) setMsg(failure(r.error ?? "error") ?? (te.has(r.error ?? "") ? te(r.error!) : tc("error")));
    });
  const show = (k: "received" | "reported") => { setMsg(null); setOpen(k); };

  if (cur?.status === "received") {
    return (
      <span className="flex items-center gap-1 text-success" data-testid="sub-receipt-received">
        <Check className="size-3.5 shrink-0" aria-hidden />
        {t("receiptDone", { date: when(cur.received_at!) })}
      </span>
    );
  }
  return (
    <span className="grid gap-1.5" data-testid="sub-receipt">
      {cur?.status === "reported" && (
        <span className="text-warning" data-testid="sub-receipt-reported">
          {t("receiptReported", { date: when(cur.reported_at!) })}
          {cur.note && <span className="block text-muted-foreground" dir="auto">{cur.note}</span>}
        </span>
      )}
      {asked || cur ? (
        <span className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={primary ? "primary" : "secondary"} className="min-h-11" onClick={() => show("received")} data-testid="sub-receipt-yes">
            {t("receiptYes")}
          </Button>
          {!cur && (
            <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => show("reported")} data-testid="sub-receipt-no">
              {t("receiptNo")}
            </Button>
          )}
        </span>
      ) : (
        // an older voucher: a quiet link to the same choice
        <button type="button" className="inline-flex min-h-11 w-fit items-center font-semibold text-primary hover:underline" onClick={() => show("received")} data-testid="sub-receipt-link">
          {t("receiptLink")}
        </button>
      )}
      <FormDialog
        open={open === "received"}
        onOpenChange={(v) => !v && setOpen(null)}
        title={t("receiptConfirmTitle")}
        description={t("receiptConfirmBody", { voucher: ltr(voucher), method: ts(`method_${method}` as "method_cash"), date: fmt.date(paidOn) })}
        pending={pending}
        submitLabel={t("receiptYes")}
        cancelLabel={t("receiptBack")}
        focusCancel
        onSubmit={() => send("received")}
      >
        {/* the amount he confirms, on its own line, then that it is final (Sara, 5أ) */}
        <p className="grid gap-1">
          <span className="font-latin text-[22px] font-extrabold whitespace-nowrap tabular-nums" data-testid="sub-receipt-amount">{fmt.money(amount)}</span>
          <span className="text-[13px] text-muted-foreground">{t("receiptFinal")}</span>
        </p>
        {/* an older voucher's link: the other answer from the same window */}
        {!cur && !asked && (
          <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-fit" onClick={() => show("reported")} data-testid="sub-receipt-no">
            {t("receiptNo")}
          </Button>
        )}
        {msg && <p role="alert" className="text-[13px] font-semibold text-danger">{msg}</p>}
      </FormDialog>
      <FormDialog
        open={open === "reported"}
        onOpenChange={(v) => !v && setOpen(null)}
        title={t("receiptReportTitle")}
        description={t("receiptReportBody", { voucher: ltr(voucher), amount: fmt.money(amount) })}
        pending={pending}
        submitLabel={t("receiptReportSend")}
        cancelLabel={t("receiptBack")}
        noAutoFocus
        onSubmit={() => send("reported")}
      >
        <label className="grid gap-1.5 text-[13px]">
          <span className="font-semibold">{t("receiptNote")}</span>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={3} dir="auto" placeholder={t("receiptNotePh")} data-testid="sub-receipt-note" />
        </label>
        {msg && <p role="alert" className="text-[13px] font-semibold text-danger">{msg}</p>}
      </FormDialog>
    </span>
  );
}
