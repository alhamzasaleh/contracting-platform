"use client";
import { ArrowDown, ArrowUp, Check, Tags } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import type { InvoicePricesData } from "@/lib/data/supplier-prices";

type Apply = (i: { purchase_id: string; lines: { line_id: string; pack_id: string }[] }) => Promise<ActionResult<{ count: number; skipped?: number }>>;

/**
 * A recorded purchase's invoice offers its supplier's new prices (owner, Nov 2026): one row per
 * line on a catalogue product, old vs new; the owner ticks what to take — nothing changes alone.
 */
export function InvoicePricesCard({ data, apply, base = "" }: { data: InvoicePricesData; apply?: Apply; base?: string }) {
  const t = useTranslations("purchases");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const { run, pending } = useActionRunner();
  // a line at the price already on file has nothing to update (owner, Dec 2026) — shown, never offered
  // (unless taking it still renews an old / expired / other-VAT price — offered, never ticked by itself);
  // the owner picking another pack makes it a line to take again
  const [picked, setPicked] = React.useState<Record<string, boolean>>(() => Object.fromEntries(data.rows.map((r) => [r.lineId, r.changed && !!r.packId])));
  const [packOf, setPackOf] = React.useState<Record<string, string>>(() => Object.fromEntries(data.rows.map((r) => [r.lineId, r.packId ?? ""])));
  const same = (r: InvoicePricesData["rows"][number]) => r.old != null && !r.changed && !r.renew && packOf[r.lineId] === (r.packId ?? "");
  const open = data.rows.filter((r) => !r.applied && !same(r));
  const chosen = open.filter((r) => picked[r.lineId] && packOf[r.lineId]);
  // the pack's size is in its material's unit (16.2 L), not the invoice line's («عبوة»)
  const packText = (k: { size: number; label: string | null; unit?: string | null; sizeUnit?: string | null }, unit: string) =>
    k.label ?? `${fmt.number(k.size, Number.isInteger(k.size) ? 0 : 2)} ${unitText(k.sizeUnit ?? k.unit ?? unit)}`;

  return (
    <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5" data-testid="invoice-prices">
      <div className="grid gap-1">
        <p className="flex items-center gap-2 font-bold">
          <Tags className="size-4 text-primary" />{" "}
          {data.supplierNumber ? (
            <Link href={`${base}/catalogue/suppliers/${encodeURIComponent(data.supplierNumber)}`} className="hover:text-primary hover:underline">
              {t("invPricesTitle", { supplier: data.supplier })}
            </Link>
          ) : (
            t("invPricesTitle", { supplier: data.supplier })
          )}
        </p>
        <p className="text-[13px] text-muted-foreground">{t("invPricesHint", { date: data.date ? fmt.date(data.date) : "—" })}</p>
        <p className="text-[12px] text-muted-foreground">{data.vatOnInvoice ? t("invPricesBeforeVat") : t("invPricesWithVat")}</p>
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {data.rows.map((r) => {
          const diffText =
            r.old == null
              ? t("invPriceFirst")
              : packOf[r.lineId] !== (r.packId ?? "")
                ? t("invPriceOtherPack")
                : !r.changed && r.renew
                  ? t(`invPriceRenew_${r.renew}`)
                  : r.diff === 0 || !r.changed
                    ? t("invPriceSame")
                    : r.diff! > 0 ? t("invPriceUp", { v: fmt.money(r.diff!) }) : t("invPriceDown", { v: fmt.money(-r.diff!) });
          return (
            <li key={r.lineId} className="grid gap-2 px-3 py-2.5 text-[14px]">
              <label className="flex min-w-0 items-start gap-2">
                {r.applied ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-success" />
                ) : same(r) ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <input
                    type="checkbox"
                    className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
                    checked={!!picked[r.lineId]}
                    disabled={!packOf[r.lineId]}
                    onChange={(e) => setPicked((p) => ({ ...p, [r.lineId]: e.target.checked }))}
                    aria-label={r.description}
                  />
                )}
                <span className="min-w-0 flex-1">
                  {r.lineNumber ? (
                    <Link href={`${base}/catalogue/products/${encodeURIComponent(r.lineNumber)}`} className="font-medium hover:text-primary hover:underline">
                      {r.description}
                    </Link>
                  ) : (
                    <span className="font-medium">{r.description}</span>
                  )}
                  {r.applied && (
                    <Badge tone="success" className="ms-2">
                      {t("invPriceApplied")}
                    </Badge>
                  )}
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 ps-6 text-[13px]">
                {r.packs.length > 1 && !r.applied ? (
                  <NativeSelect
                    aria-label={t("invPricePick")}
                    className="h-9 w-auto min-w-32"
                    value={packOf[r.lineId]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPackOf((p) => ({ ...p, [r.lineId]: v }));
                      setPicked((p) => ({ ...p, [r.lineId]: !!v }));
                    }}
                  >
                    <option value="" disabled>
                      {t("invPricePick")}
                    </option>
                    {r.packs.map((k) => (
                      <option key={k.id} value={k.id}>
                        {packText(k, r.unit)}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  r.packs[0] && <span className="text-muted-foreground">{packText(r.packs.find((k) => k.id === packOf[r.lineId]) ?? r.packs[0], r.unit)}</span>
                )}
                <span className="font-latin tabular-nums">{t("invPriceNew", { v: fmt.money(r.price) })}</span>
                {r.old != null && <span className="font-latin tabular-nums text-muted-foreground">{t("invPriceOld", { v: fmt.money(r.old) })}</span>}
                <span className={`inline-flex items-center gap-1 ${r.diff && r.diff > 0 ? "text-danger" : r.diff && r.diff < 0 ? "text-success" : "text-muted-foreground"}`}>
                  {r.diff != null && r.diff > 0 && <ArrowUp className="size-3.5" />}
                  {r.diff != null && r.diff < 0 && <ArrowDown className="size-3.5" />}
                  {diffText}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {open.length === 0 && data.rows.every(same) && <p className="text-[13px] text-muted-foreground">{t("invPricesNothing")}</p>}
      {open.length > 0 && (
        <div className="flex flex-wrap justify-end">
          <Button
            size="sm"
            loading={pending}
            disabled={!chosen.length}
            onClick={() =>
              run(apply && (() => apply({ purchase_id: data.purchaseId, lines: chosen.map((r) => ({ line_id: r.lineId, pack_id: packOf[r.lineId] })) })), {
                silent: true,
                onSuccess: (res) => toast.success(t("invPricesDone", { count: fmt.number(res.ok && res.data ? res.data.count : chosen.length) })),
              })
            }
          >
            <Check /> {t("invPricesApply")}
          </Button>
        </div>
      )}
    </section>
  );
}
