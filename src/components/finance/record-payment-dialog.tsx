"use client";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { Field } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Paperclip, X } from "lucide-react";
import { shrinkImage } from "@/lib/client/image";
import { MAX_TRANSFER_FILE } from "@/lib/transfer-file";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import { toNumber } from "@/lib/validation/numbers";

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
  const [amount, setAmount] = React.useState(String(initial?.amount ?? outstanding));
  const [date, setDate] = React.useState(initial?.date && initial.date <= today ? initial.date : today);
  const [method, setMethod] = React.useState<"transfer" | "cash" | "cheque" | "card">("transfer");
  const [ref, setRef] = React.useState(initial?.reference ?? "");
  const [file, setFile] = React.useState<File | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  // the proof goes with a transfer only (a client's own receipt is already attached: transferOnly)
  const withProof = !!proof && !transferOnly && method === "transfer" && !!file;
  const send = async () => {
    if (!withProof) return submit!({ paid_on: date, amount: num(amount), method, reference: ref || null });
    const fd = new FormData();
    fd.set("target", proof!.target);
    fd.set("paid_on", date);
    fd.set("amount", String(num(amount)));
    fd.set("reference", ref);
    const body = await shrinkImage(file!);
    // a PDF goes as it is: over the server's limit the request would fail with a vague message
    if (body.size > MAX_TRANSFER_FILE) return { ok: false, error: "fileTooLarge" } as ActionResult;
    fd.set("file", body);
    return proof!.submit!(fd);
  };
  const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={title ?? t("recordPayment")}
      description={`${description} — ${t("left")} ${fmt.money(outstanding)}`}
      pending={pending}
      onSubmit={() => run((withProof ? proof?.submit : submit) && send, { onSuccess: onClose })}
    >
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field
          id="rp-a"
          label={t("amount")}
          hint={num(amount) < outstanding ? t("partialHint") : undefined}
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
      {proof && !transferOnly && method === "transfer" && (
        <Field id="rp-f" label={t("proofLabel")} optional={t("optional")} hint={file ? undefined : t("proofHint")}>
          <div className="flex flex-wrap items-center gap-2" data-testid="payment-proof">
            <input
              ref={picker}
              id="rp-f-input"
              aria-label={t("proofLabel")}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              className="sr-only"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <Button type="button" variant="secondary" size="sm" onClick={() => picker.current?.click()}>
              <Paperclip /> {file ? t("proofChange") : t("proofPick")}
            </Button>
            {file && (
              <>
                <span className="min-w-0 truncate text-[12px] text-muted-foreground" dir="auto">{file.name}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => { setFile(null); if (picker.current) picker.current.value = ""; }}>
                  <X /> {t("proofRemove")}
                </Button>
              </>
            )}
          </div>
        </Field>
      )}
    </FormDialog>
  );
}

