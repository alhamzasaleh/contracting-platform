"use client";
import { Trash2 } from "lucide-react";
import { actionFailureToast } from "@/lib/client/action-failure";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { IconButton } from "@/components/ui/icon-action";

/**
 * Runs a server action with consistent feedback: success toast + refresh,
 * field errors to the form, other errors as a toast. In the design preview
 * (no action passed) it just shows the preview notice.
 */
export function useActionRunner() {
  const t = useTranslations();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const failure = useFailureText();

  const errorText = React.useCallback(
    (key: string) => {
      const lost = failure(key);
      if (lost) return lost;
      if (key === "noAccess") return t("common.noAccess");
      if (key === "rateLimited") return t("common.rateLimited");
      if (t.has(`errors.${key}`)) return t(`errors.${key}`);
      return t("common.error");
    },
    [t, failure],
  );

  const fieldText = React.useCallback(
    (key?: string) => {
      if (!key) return undefined;
      if (key === "required") return t("common.required");
      if (key === "belowMin") return t("catalogue.belowMin");
      if (t.has(`errors.${key}`)) return t(`errors.${key}`);
      return t("errors.number");
    },
    [t],
  );

  function run<T>(
    action: (() => Promise<ActionResult<T>>) | undefined,
    opts: { onSuccess?: (r: ActionResult<T>) => void; onFieldErrors?: (e: Record<string, string>) => void; silent?: boolean } = {},
  ) {
    if (!action) {
      toast(t("preview.banner"));
      opts.onSuccess?.({ ok: true });
      return;
    }
    startTransition(async () => {
      const r = await settle(action);
      if (r.ok) {
        if (!opts.silent) toast.success(t("common.saved"));
        opts.onFieldErrors?.({});
        opts.onSuccess?.(r);
        router.refresh();
      } else {
        if (r.fieldErrors && Object.keys(r.fieldErrors).length) opts.onFieldErrors?.(r.fieldErrors);
        // a form that doesn't show field errors still says the save was refused
        if (actionFailureToast(r, !!opts.onFieldErrors)) toast.error(errorText(r.error));
      }
    });
  }

  return { run, pending, fieldText, errorText };
}

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  pending,
  onSubmit,
  children,
  submitLabel,
  wide,
  footerExtra,
  submitDisabled,
  danger,
  cancelLabel,
  noAutoFocus,
  focusCancel,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: React.ReactNode;
  pending?: boolean;
  onSubmit: (fd: FormData) => void;
  children: React.ReactNode;
  submitLabel?: string;
  wide?: boolean;
  footerExtra?: React.ReactNode;
  /** nothing to save yet (e.g. no choice made): the button says so instead of doing nothing */
  submitDisabled?: boolean;
  /** an action that can't be undone (delete, cancel a voucher): the confirm button in the warning colour */
  danger?: boolean;
  /** the dismiss button's word when «إلغاء» would read like the action itself (Sara, Dec 2026: «رجوع») */
  cancelLabel?: string;
  /** a decision, not typing (e.g. a review): no field takes the focus — the phone's keyboard stays down (Sara) */
  noAutoFocus?: boolean;
  /** a final step: the dismiss button takes the focus, so one Enter never confirms it (Sara, 5أ) */
  focusCancel?: boolean;
}) {
  const t = useTranslations("common");
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t("close")} className={cn("flex max-h-[92dvh] flex-col", wide && "max-w-2xl")} onOpenAutoFocus={focusCancel ? (e) => { e.preventDefault(); cancelRef.current?.focus(); } : noAutoFocus ? (e) => e.preventDefault() : undefined}>
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(new FormData(e.currentTarget));
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <DialogBody className="scroll-fade grid min-h-0 flex-1 gap-5 overflow-y-auto">{children}</DialogBody>
          <DialogFooter className="items-center">
            {footerExtra && <div className="me-auto">{footerExtra}</div>}
            <Button ref={cancelRef} type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              {cancelLabel ?? t("cancel")}
            </Button>
            <Button type="submit" variant={danger ? "danger" : "primary"} loading={pending} disabled={submitDisabled}>
              {submitLabel ?? t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Number input (always LTR, unit on its physical right: "345 m²"): decimal keypad on iPad, LTR digits, accepts Arabic digits. */
export const NumberInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { suffix?: string }>(
  ({ suffix: unit, className, ...props }, ref) => {
    // a unit key ("m", "m2", "L"…) is shown in the reader's language ("م²" / "m²"); other text as given
    const suffix = useUnitText()(unit) || undefined;
    return (
    <div className="relative">
      <Input
        ref={ref}
        inputMode="decimal"
        dir="ltr"
        autoComplete="off"
        className={cn("px-[12px] font-latin rtl:text-right", className)}
        {...props}
        // room for the unit, sized to it, so a short field still shows its whole number (in px like the text: a large
        // phone font must not eat a narrow field's room — owner, Dec 2026)
        style={suffix ? { paddingRight: `calc(16px + ${Math.max(1, [...suffix].length)}ch)`, ...props.style } : props.style}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-[12px] flex items-center text-[14px] text-subtle-foreground">
          {suffix}
        </span>
      )}
    </div>
    );
  },
);
NumberInput.displayName = "NumberInput";

export function DeleteButton({ onConfirm, pending, label }: { onConfirm: () => void; pending?: boolean; label?: string }) {
  const t = useTranslations("catalogue");
  const [confirming, setConfirming] = React.useState(false);
  if (confirming) {
    return (
      <span className="flex items-center gap-2 text-sm">
        <span className="text-danger">{t("confirmDelete")}</span>
        <Button type="button" variant="danger" size="sm" loading={pending} onClick={onConfirm}>
          {t("delete")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
          ✕
        </Button>
      </span>
    );
  }
  // a plain «حذف» is a trash icon (named on hover / for screen readers); a button with its own words keeps them —
  // the confirmation that follows always says it in words
  if (!label)
    return (
      <IconButton label={t("delete")} className="text-danger hover:text-danger" onClick={() => setConfirming(true)}>
        <Trash2 />
      </IconButton>
    );
  return (
    <Button type="button" variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setConfirming(true)}>
      <Trash2 /> {label}
    </Button>
  );
}

/** Engine unit keys ("pack", "sheet", "L"…) in the reader's language; anything else (units typed by the user) as it is. */
export function useUnitText() {
  const t = useTranslations("engine");
  return React.useCallback(
    (u?: string | null) => {
      if (!u) return "";
      const key = u === "m²" ? "m2" : u;
      return t.has(`unit_${key}`) ? t(`unit_${key}`) : u;
    },
    [t],
  );
}

/** Under a free-text unit field: the unit in the reader's language, only when the value is a unit key (pack → «عبوة»). */
export function useUnitHint() {
  const unitText = useUnitText();
  return (u?: string | null) => (u && unitText(u) !== u ? unitText(u) : undefined);
}

/** The list separator of the reader's language ("، " / ", "). */
export function useListSep() {
  return useTranslations("common")("listSep");
}

export const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
export const bool = (fd: FormData, k: string) => fd.get(k) === "on";
