"use client";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

/** After issuing a page link: says when the system also sent it on WhatsApp from the company's number. */
export function useAutoSentToast() {
  const t = useTranslations("waAuto");
  return (r: { ok: boolean; data?: unknown }) => {
    if (r.ok && (r.data as { autoSent?: boolean } | null | undefined)?.autoSent) toast.success(t("sent"));
  };
}
