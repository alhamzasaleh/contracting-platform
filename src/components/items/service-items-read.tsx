"use client";
/**
 * «قراءة عرض المقاول» on a service's items (owner, Dec 2026): his quote read into the service's
 * saved items — a known item shows its cost before → after, a new one is added. Nothing is saved
 * until the owner ticks the lines and approves; flagged lines are never ticked by themselves.
 */
import { AlertTriangle, Check, FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput, useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { shrinkImage } from "@/lib/client/image";
import { useFailureText } from "@/lib/client/failure-text";
import { tickable, twinKey, type PlannedItem } from "@/lib/items/catalogue-read";
import { itemKey as itemKeyOf } from "@/lib/items/read";
import type { ItemsQuoteDraft } from "@/lib/items/read";
import { iso } from "@/lib/utils";
import { toNumber } from "@/lib/validation/numbers";

export type ServiceItemsReadResult = {
  draft: Omit<ItemsQuoteDraft, "lines">;
  rows: PlannedItem[];
  otherIssuer: boolean;
  noSubcontractor: boolean;
  /** saving adds / links him to the service even when no line is ticked */
  linkIssuer?: boolean;
  vatNote: "counted" | "agreement" | null;
  vatRate: number;
  /** who issued it (never our own numbers), on file or not: each saved cost keeps his name and the day */
  issuer?: { name: string | null; vat: string | null; cr: string | null; id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | "crTaken" | "nameTwice" | null } | null;
};
export type ServiceItemsReadActions = {
  read: (fd: FormData) => Promise<ActionResult<ServiceItemsReadResult>>;
  apply: (i: { service_id: string; lines: { name: string; model: string | null; brand: string | null; unit: string; cost: number; sub_vat: boolean }[]; issuer?: { name: string; vat: string | null; cr: string | null } | null }) => Promise<ActionResult<{ added: number; updated: number }>>;
};

/** `lumpFixed`: a lump sum read as qty × price, taken at its full value by the owner */
type Row = PlannedItem & { key: number; tick: boolean; cost: string; name: string; lumpFixed?: boolean };

export function ServiceItemsRead({ serviceId, subcontractor, actions, autoOpen = false }: { serviceId: string; subcontractor: string | null; actions?: ServiceItemsReadActions; autoOpen?: boolean }) {
  const t = useTranslations("items");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const failure = useFailureText();
  const { run, pending, errorText } = useActionRunner();
  const [open, setOpen] = React.useState(autoOpen);
  const [busy, setBusy] = React.useState(false);
  const [doc, setDoc] = React.useState<ServiceItemsReadResult | null>(null);
  const [rows, setRows] = React.useState<Row[]>([]);
  const reset = () => (setDoc(null), setRows([]));

  async function pick(picked: File | undefined) {
    if (!picked) return;
    if (!actions) {
      toast(t("previewRead"));
      return;
    }
    // photos are shrunk on the device, like the other readers; a PDF must fit as it is
    const file = picked.type.startsWith("image/") ? await shrinkImage(picked) : picked;
    if (file.size > 4 * 1024 * 1024) {
      toast.error(errorText("fileTooLarge"));
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("service_id", serviceId);
    const r = await settle(() => actions.read(fd));
    setBusy(false);
    if (!r.ok) {
      toast.error(failure(r.error) ?? errorText(r.error));
      return;
    }
    setDoc(r.data!);
    setRows(r.data!.rows.map((p, key) => ({ ...p, key, tick: p.auto, cost: p.line.cost > 0 ? String(p.line.cost) : "", name: p.line.name })));
  }

  const costOf = (r: Row) => {
    const x = toNumber(r.cost);
    return typeof x === "number" ? x : 0;
  };
  // the cost typed now decides: back to the saved one = nothing to do; the % follows it
  const actionOf = (r: Row): Row["action"] => (!r.item ? "new" : Math.abs(r.item.cost - costOf(r)) < 0.005 ? "same" : "update");
  const percentOf = (r: Row) => (r.item && r.item.cost > 0 && actionOf(r) === "update" ? Math.round(((costOf(r) - r.item.cost) / r.item.cost) * 1000) / 10 : null);
  // a flag the owner has answered goes: a cost typed, a lump sum taken at its full value
  const flagsOf = (r: Row) => r.flags.filter((f) => !(f === "noCost" && costOf(r) > 0) && !(f === "lumpQty" && r.lumpFixed));
  const canTick = (r: Row) => tickable({ flags: flagsOf(r), action: actionOf(r) }, costOf(r)) && (r.item ? true : r.name.trim().length >= 2);
  const set = (key: number, patch: Partial<Row>) =>
    setRows((rs) => {
      const me = rs.find((r) => r.key === key)!;
      return rs.map((r) => {
        if (r.key === key) {
          const next = { ...r, ...patch };
          if (!canTick(next)) return { ...next, tick: false };
          // a figure the owner types is meant to be saved: the line ticks itself (never silently lost)
          return patch.tick === undefined && (patch.cost !== undefined || patch.name !== undefined || patch.lumpFixed) ? { ...next, tick: true } : next;
        }
        // one of the lines that are the same item
        const ticks = patch.tick ?? (patch.cost !== undefined || patch.name !== undefined || patch.lumpFixed);
        return ticks && twinKey(r, r.name) === twinKey(me, me.name) ? { ...r, tick: false } : r;
      });
    });
  const chosen = rows.filter((r) => r.tick && canTick(r));
  // his quote at the same costs still adds him to the service (owner, Dec 2026)
  const linkName = doc?.linkIssuer && doc.issuer?.name ? doc.issuer.name : null;

  function submit() {
    run(
      actions &&
        (() =>
          actions.apply({
            service_id: serviceId,
            lines: chosen.map((r) => ({ name: r.name.trim(), model: r.line.model, brand: r.line.brand, unit: r.line.unit, cost: costOf(r), sub_vat: !!r.line.subVat })),
            // the costs keep whose quote they came from — never a name that clashes with another card's VAT number
            issuer: doc?.issuer?.name && doc.issuer.how !== "nameTaken" && doc.issuer.how !== "crTaken" && doc.issuer.how !== "nameTwice" ? { name: doc.issuer.name, vat: doc.issuer.vat, cr: doc.issuer.cr } : null,
          })),
      {
        silent: true,
        onSuccess: (r) => {
          const x = r.ok ? r.data : undefined;
          toast.success(
            !chosen.length && linkName
              ? t("svcSubSaved", { name: iso(linkName) })
              : t("svcReadSaved", { added: x?.added ?? 0, updated: x?.updated ?? 0 }),
          );
          setOpen(false);
          reset();
        },
      },
    );
  }

  const money = (x: number) => <span className="font-latin tabular-nums">{fmt.money(x)}</span>;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="svc-items-read">
        <FileUp /> {t("readSub")}
      </Button>
      <Dialog open={open} onOpenChange={(v) => (setOpen(v), v || reset())}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("svcReadTitle")}</DialogTitle>
            <DialogDescription>{t("svcReadHint")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            {!doc ? (
              <Button variant="secondary" asChild disabled={busy}>
                <label className="cursor-pointer justify-self-start">
                  <FileUp /> {busy ? t("svcReading") : t("svcPick")}
                  <input type="file" accept="application/pdf,image/*" className="sr-only" disabled={busy} data-testid="svc-items-file" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
                </label>
              </Button>
            ) : (
              <>
                <div className="grid gap-2 text-[13px]" data-testid="svc-read-notes">
                  <p>{doc.draft.supplierName ? t("readDone", { n: rows.length, supplier: iso(doc.draft.supplierName) }) : t("readDoneNoName", { n: rows.length })}</p>
                  {doc.vatNote ? <p className="text-muted-foreground">{t(doc.vatNote === "counted" ? "readVatIn" : "readVatAgreement", { n: doc.vatRate })}</p>
                    : doc.draft.vatIncluded && <p className="text-muted-foreground">{t("readVatOut")}</p>}
                  {doc.draft.totalsDiffer && <Note>{t("readTotalsDiffer")}</Note>}
                  {doc.otherIssuer && subcontractor && <Note>{t("svcOtherIssuer", { name: subcontractor })}</Note>}
                  {doc.noSubcontractor && (
                    <div data-testid="svc-no-sub">
                      <Note>{linkName ? t("svcNoSubAdd", { name: iso(linkName) }) : t("svcNoSub")}</Note>
                    </div>
                  )}
                  {doc.issuer?.name && (
                    <p className="text-muted-foreground" data-testid="svc-read-issuer">
                      {doc.issuer.how === "nameTaken" || doc.issuer.how === "crTaken" || doc.issuer.how === "nameTwice" ? t(doc.issuer.how === "nameTwice" ? "svcIssuerNameTwice" : doc.issuer.how === "crTaken" ? "svcIssuerCrTaken" : "svcIssuerNameTaken", { name: iso(doc.issuer.name) }) : t(doc.issuer.id ? "svcIssuerOnFile" : "svcIssuerNew", { name: iso(doc.issuer.name) })}
                    </p>
                  )}
                </div>
                <ul className="grid gap-2" data-testid="svc-read-rows">
                  {rows.map((r) => (
                    <li key={r.key} className="grid gap-2 rounded-xl border border-border p-3 text-[13px]" data-testid="svc-read-row" data-action={actionOf(r)}>
                      <div className="flex items-start gap-1">
                        {/* a 44 px target around the box */}
                        <label className="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            className="size-5 accent-[var(--primary)]"
                            checked={r.tick}
                            disabled={!canTick(r)}
                            aria-label={r.name}
                            onChange={(e) => set(r.key, { tick: e.target.checked })}
                          />
                        </label>
                        <div className="grid min-w-0 flex-1 gap-1 ps-2">
                          {r.item ? (
                            <p className="font-medium">
                              {r.item.name} {r.item.active === false && <Badge tone="warning">{t("svcPaused")}</Badge>}
                            </p>
                          ) : (
                            <Input value={r.name} aria-label={t("name")} onChange={(e) => set(r.key, { name: e.target.value })} />
                          )}
                          {/* what his quote says, when it is matched to one of ours */}
                          {r.item && itemKeyOf(r.item.name) !== itemKeyOf(r.line.name) && (
                            <p className="text-[12px] text-muted-foreground" data-testid="svc-read-original">{t("svcInQuote", { text: r.line.name })}</p>
                          )}
                          {(r.line.model || r.line.brand) && <p className="font-latin text-[11px] text-muted-foreground" dir="ltr">{[r.line.brand, r.line.model].filter(Boolean).join(" · ")}</p>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 ps-9">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={actionOf(r) === "new" ? "info" : actionOf(r) === "update" ? "warning" : "neutral"}>{t(`svcAction_${actionOf(r)}`)}</Badge>
                          {r.item && actionOf(r) === "update" && (
                            <span className="text-muted-foreground" data-testid="svc-before-after">
                              {t.rich("svcFromTo", { from: () => money(r.item!.cost), to: () => money(costOf(r)) })}
                              {percentOf(r) != null && ` (${fmt.signedNumber(percentOf(r)!, 1)}%)`}
                            </span>
                          )}
                        </div>
                        <label className="grid gap-1 text-[12px] text-muted-foreground">
                          {t("svcCostPer", { unit: unitText(r.line.unit) })}
                          <span className="w-32">
                            <NumberInput aria-label={t("cost")} value={r.cost} onChange={(e) => set(r.key, { cost: e.target.value })} />
                          </span>
                        </label>
                      </div>
                      {flagsOf(r).map((f) => (
                        <p key={f} className={`ps-9 text-[13px] ${f === "unclear" ? "text-muted-foreground" : "text-[color-mix(in_oklch,var(--warning)_70%,var(--foreground))]"}`} data-testid={`svc-flag-${f}`}>
                          {f === "lumpQty"
                            ? t("svcFlag_lumpQtyRead", { qty: fmt.number(r.line.qty, 2), price: fmt.money(r.line.cost), total: fmt.money(r.line.qty * r.line.cost) })
                            : t(`svcFlag_${f}`, { unit: r.item ? unitText(r.item.unit) : "", brand: r.item?.brand ?? "" })}
                        </p>
                      ))}
                      {flagsOf(r).includes("lumpQty") && r.line.cost > 0 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="ms-9 justify-self-start"
                          data-testid="svc-lump-fix"
                          onClick={() => set(r.key, { cost: String(Math.round(r.line.qty * r.line.cost * 100) / 100), lumpFixed: true })}
                        >
                          {t("svcLumpTake", { total: fmt.money(r.line.qty * r.line.cost) })}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </DialogBody>
          {doc && (
            <DialogFooter>
              <Button variant="ghost" onClick={reset}>
                {t("svcOther")}
              </Button>
              <Button loading={pending} disabled={!chosen.length && !linkName} onClick={submit} data-testid="svc-read-apply">
                <Check /> {!chosen.length && linkName ? t("svcApplySub", { name: iso(linkName) }) : t("svcApply", { n: chosen.length })}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {children}
    </p>
  );
}
