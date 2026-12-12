"use client";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ProofPicker, proofBody } from "@/components/finance/proof-picker";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import { toNumber } from "@/lib/validation/numbers";
import { paymentPrefill, partialPayment } from "@/lib/finance/record";

/** Money received (full or partial): amount, date, method and reference. Shared by collections and addenda. */
export function RecordPaymentDialog({
  description,
  outstanding,
  today,
  onClose,
  submit,
  initial,
  title,
  transferOnly,
  proof,
}: {
  description: string;
  outstanding: number;
  today: string;
  onClose: () => void;
  /** filled from a transfer receipt the client sent (amount, day, reference) */
  initial?: { amount: number; date: string; reference: string | null };
  title?: string;
  /** a transfer receipt: always a bank transfer (no method to choose) */
  transferOnly?: boolean;
  /** a bank transfer may carry the bank's proof (owner, Dec 2026): the payment (or `ad:<addendum>`) and the action that records it with the file */
  proof?: { target: string; submit?: (fd: FormData) => Promise<ActionResult> };
  submit?: (v: { paid_on: string; amount: number; method: "transfer" | "cash" | "cheque" | "card"; reference: string | null }) => Promise<ActionResult>;
}) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [amount, setAmount] = React.useState(() => paymentPrefill(outstanding, initial));
  const [date, setDate] = React.useState(initial?.date && initial.date <= today ? initial.date : today);
  const [method, setMethod] = React.useState<"transfer" | "cash" | "cheque" | "card">("transfer");
  const [ref, setRef] = React.useState(initial?.reference ?? "");
  const [file, setFile] = React.useState<File | null>(null);
  // the proof goes with a transfer only (a client's own receipt is already attached: transferOnly)
  const withProof = !!proof && !transferOnly && method === "transfer" && !!file;
  const send = async () => {
    if (!withProof) return submit!({ paid_on: date, amount: num(amount), method, reference: ref || null });
    const fd = new FormData();
    fd.set("target", proof!.target);
    fd.set("paid_on", date);
    fd.set("amount", String(num(amount)));
    fd.set("reference", ref);
    const body = await proofBody(file!);
    if (!(body instanceof Blob)) return body;
    fd.set("file", body);
    return proof!.submit!(fd);
  };
  const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={title ?? t("recordPayment")}
      description={`${description} · ${t("left")} ${fmt.money(outstanding)}`}
      pending={pending}
      onSubmit={() => run((withProof ? proof?.submit : submit) && send, { onSuccess: onClose })}
    >
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field
          id="rp-a"
          label={t("amount")}
          hint={partialPayment(num(amount), outstanding) ? t("partialHint") : undefined}
          error={num(amount) > outstanding + 0.005 ? t("overOutstanding") : undefined}
        >
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field id="rp-d" label={t("date")}>
          <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      {!transferOnly && <Segmented name={t("method")} value={method} onChange={setMethod} options={(["transfer", "cash", "cheque", "card"] as const).map((m) => ({ value: m, label: t(`method_${m}`) }))} />}
      <Field id="rp-r" label={t("reference")} optional={t("optional")}>
        <Input value={ref} onChange={(e) => setRef(e.target.value)} />
      </Field>
      {proof && !transferOnly && method === "transfer" && <ProofPicker id="rp-f" file={file} onChange={setFile} />}
    </FormDialog>
  );
}

