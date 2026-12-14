"use client";
/**
 * The items of a service priced by items (catalogue page): name, model, brand, unit and our
 * cost (the subcontractor's price, supply + install, before VAT). Quotes pick from them.
 */
import { Pencil, Plus } from "lucide-react";
import { IconButton } from "@/components/ui/icon-action";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { DeleteButton, FormDialog, NumberInput, bool, str, useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { SwitchField } from "@/components/catalogue/services-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import { ITEM_UNITS } from "@/lib/items";
import type { CatalogueItem } from "@/lib/items/read";
import { ServiceItemsRead, type ServiceItemsReadActions } from "./service-items-read";

export type ServiceItemActions = {
  save: (i: Record<string, unknown>) => Promise<ActionResult>;
  remove: (i: { id: string }) => Promise<ActionResult>;
};

export function ServiceItemsCard({
  serviceId, items, canManage, actions, read, subcontractor = null, openRead = false,
}: {
  serviceId: string;
  items: CatalogueItem[] | null;
  canManage: boolean;
  actions?: ServiceItemActions;
  /** «قراءة عرض المقاول» (catalogue.manage + costs.view; undefined in previews) */
  read?: ServiceItemsReadActions;
  subcontractor?: string | null;
  /** opened from a supplier quote that held service items (`?read=1`) */
  openRead?: boolean;
}) {
  const t = useTranslations("items");
  const tc = useTranslations("catalogue");
  const tcom = useTranslations("common");
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  const { run, pending, fieldText } = useActionRunner();
  const [dialog, setDialog] = React.useState<CatalogueItem | "new" | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const it = dialog === "new" ? null : dialog;
  return (
    <Card data-testid="service-items">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{tc("itemsTitle")}</CardTitle>
          <CardDescription>{tc("itemsHint")}</CardDescription>
        </div>
        {canManage && items && (
          <div className="flex flex-wrap gap-2">
            <ServiceItemsRead serviceId={serviceId} subcontractor={subcontractor} actions={read} autoOpen={openRead} />
            <Button size="sm" variant="soft" onClick={() => setDialog("new")}>
              <Plus /> {tc("itemsAdd")}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {!items ? (
          <p className="text-[13px] text-muted-foreground">{tc("itemsNoCosts")}</p>
        ) : items.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{tc("itemsEmpty")}</p>
        ) : (
          <ul className="grid gap-1.5 text-[13px]">
            {items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border pb-1.5 last:border-0" data-testid="service-item">
                {/* the name keeps the row on a phone: the price and the pencil go under it when there is no room (Saleh, Dec 2026) */}
                <span className="min-w-0 flex-1 basis-[13rem]" data-testid="service-item-name">
                  <span className="block">{i.name} {i.active === false && <Badge tone="warning">{tc("inactive")}</Badge>}</span>
                  {/* a model is compared letter by letter: never broken at its dash (Sara, Dec 2026) */}
                  {/* …but the line wraps between the brand and the model, and a model longer than the row is cut with its full text on hover */}
                  {(i.model || i.brand) && (
                    <span className="block">
                      <bdi dir="ltr" className="inline-flex max-w-full flex-wrap gap-x-1 font-latin text-[11px] text-muted-foreground">
                        {i.brand && <span className="whitespace-nowrap">{i.brand}{i.model ? " ·" : ""}</span>}
                        {i.model && <span className="min-w-0 max-w-full truncate" title={i.model}>{i.model}</span>}
                      </bdi>
                    </span>
                  )}
                  {i.costFrom && <span className="block text-[11px] text-muted-foreground" data-testid="item-cost-from">{t("costFrom", { name: i.costFrom, date: i.costOn ? fmt.date(i.costOn) : "" })}</span>}
                  {i.subVat && <span className="mt-0.5 block min-[400px]:hidden"><Badge tone="neutral">{t("plusVat")}</Badge></span>}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  <span className="font-latin whitespace-nowrap tabular-nums">{fmt.money(i.cost)}</span>
                  <span className="whitespace-nowrap text-muted-foreground">/ {unitText(i.unit)}</span>
                  {i.subVat && <span className="hidden min-[400px]:inline-flex"><Badge tone="neutral">{t("plusVat")}</Badge></span>}
                  {canManage && (
                    <IconButton label={tc("itemsEdit")} onClick={() => setDialog(i)} data-testid="item-edit">
                      <Pencil />
                    </IconButton>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {dialog && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setDialog(null)}
          title={it ? tc("itemsEdit") : tc("itemsAdd")}
          pending={pending}
          footerExtra={it ? <DeleteButton pending={pending} onConfirm={() => run(actions && (() => actions.remove({ id: it.id })), { onSuccess: () => setDialog(null) })} /> : undefined}
          onSubmit={(fd) =>
            run(
              actions &&
                (() =>
                  actions.save({
                    ...(it ? { id: it.id } : {}),
                    service_id: serviceId,
                    name: str(fd, "name"),
                    model: str(fd, "model") || null,
                    brand: str(fd, "brand") || null,
                    unit: str(fd, "unit"),
                    cost: str(fd, "cost"),
                    notes: null,
                    is_active: bool(fd, "is_active"),
                    sub_vat: bool(fd, "sub_vat"),
                  })),
              { onFieldErrors: setErrors, onSuccess: () => setDialog(null) },
            )
          }
        >
          <Field id="si-name" label={t("name")} error={fieldText(errors.name)}>
            <Input name="name" defaultValue={it?.name ?? ""} required />
          </Field>
          <div className="field-row grid gap-4 sm:grid-cols-2">
            <Field id="si-model" label={t("model")} optional={tcom("optional")}>
              <Input name="model" defaultValue={it?.model ?? ""} dir="ltr" />
            </Field>
            <Field id="si-brand" label={t("brand")} optional={tcom("optional")}>
              <Input name="brand" defaultValue={it?.brand ?? ""} />
            </Field>
          </div>
          <div className="field-row grid gap-4 sm:grid-cols-2">
            <Field id="si-unit" label={t("unit")}>
              <NativeSelect name="unit" defaultValue={it?.unit ?? "pcs"}>
                {ITEM_UNITS.map((u) => <option key={u} value={u}>{unitText(u)}</option>)}
              </NativeSelect>
            </Field>
            <Field id="si-cost" label={t("cost")} hint={tc("itemsCostHint")} error={fieldText(errors.cost)}>
              <NumberInput name="cost" defaultValue={it?.cost ?? ""} />
            </Field>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
            <span className="text-[14px]">{t("subVatItem")}</span>
            <SwitchField name="sub_vat" defaultChecked={!!it?.subVat} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
            <span className="text-[14px]">{tc("isActive")}</span>
            <SwitchField name="is_active" defaultChecked={it ? it.active !== false : true} />
          </label>
        </FormDialog>
      )}
    </Card>
  );
}
