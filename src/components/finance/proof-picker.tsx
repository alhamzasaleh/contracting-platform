"use client";
import { Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import type { ActionResult } from "@/lib/actions";
import { shrinkImage } from "@/lib/client/image";
import { MAX_TRANSFER_FILE } from "@/lib/transfer-file";

/**
 * «إثبات الحوالة» — the bank's transfer proof (photo or PDF) attached to a payment being recorded
 * (owner, Dec 2026): client payments and payments to subcontractors. Optional; shown for transfers only.
 */
export function ProofPicker({ id, file, onChange, hint, label, button, required = false }: { /** the file is the dialog's whole purpose: no «اختياري» (Sara) */ required?: boolean; id: string; file: File | null; onChange: (f: File | null) => void; /** another «kept with» line (a receipt — Sara, 5ج-1) */ hint?: string; /** another field name (his credit note, 5ج-2) */ label?: string; /** another button text (his credit note: no bank proof — Sara, 5ج-2) */ button?: string }) {
  const t = useTranslations("finance");
  const picker = React.useRef<HTMLInputElement>(null);
  return (
    <Field id={id} label={label ?? t("proofLabel")} optional={required ? undefined : t("optional")} hint={file ? undefined : (hint ?? t("proofHint"))}>
      <div className="flex flex-wrap items-center gap-2" data-testid="payment-proof">
        <input
          ref={picker}
          id={`${id}-input`}
          aria-label={label ?? t("proofLabel")}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
          className="sr-only"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
        <Button type="button" variant="secondary" size="sm" onClick={() => picker.current?.click()}>
          <Paperclip /> {file ? t("proofChange") : (button ?? t("proofPick"))}
        </Button>
        {file && (
          <>
            <span className="min-w-0 truncate text-[12px] text-muted-foreground" dir="ltr">{file.name}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange(null);
                if (picker.current) picker.current.value = "";
              }}
            >
              <X /> {t("proofRemove")}
            </Button>
          </>
        )}
      </div>
    </Field>
  );
}

/** The file as it is sent: a photo shrunk in the browser; over the limit → the screen's own message. */
export async function proofBody(file: File): Promise<Blob | ActionResult> {
  const body = await shrinkImage(file);
  // a PDF goes as it is: over the server's limit the request would fail with a vague message
  if (body.size > MAX_TRANSFER_FILE) return { ok: false, error: "fileTooLarge" } as ActionResult;
  return body;
}
