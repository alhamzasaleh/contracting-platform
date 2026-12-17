"use client";
import { Camera, Check, Wrench, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { shrinkImage } from "@/lib/client/image";
import type { SubMaintenance } from "@/lib/sub-portal";
import { cn, iso } from "@/lib/utils";

export type SubMaintenanceActions = {
  answer?: (i: unknown) => Promise<ActionResult>;
  finish?: (fd: FormData) => Promise<ActionResult>;
};

const TONE = { sent: "warning", accepted: "info", declined: "neutral", done: "success" } as const;

/**
 * Warranty requests the company sent him (piece 4هـ-1), on his own page:
 * accept with the day he'll come, decline with a reason, or say it's finished
 * with photos. No client phone, no prices.
 */
export function SubMaintenanceSection({ items, number, token, today, actions, taken }: { items: SubMaintenance[]; number: string; token: string; today: string; actions?: SubMaintenanceActions; taken?: Record<string, Taken> }) {
  const t = useTranslations("subMaint");
  if (!items.length) return null;
  const open = items.filter((m) => m.status === "sent" || m.status === "accepted").length;
  return (
    <section id="maintenance" className="grid scroll-mt-4 gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm" aria-labelledby="sub-maint-title" data-testid="sub-maintenance">
      <h2 id="sub-maint-title" className="flex items-center gap-2 text-[18px] font-bold">
        <Wrench className="size-5 text-primary" /> {t("title")}
      </h2>
      {open > 0 && <p className="text-[13px] text-muted-foreground">{t("intro")}</p>}
      <div className="grid gap-3">
        {items.map((m) => (
          <Item key={m.id} m={m} number={number} token={token} today={today} actions={actions} taken={taken?.[m.id] ?? null} />
        ))}
      </div>
    </section>
  );
}

/** a repair deducted for this request (4هـ-3): the amount, its VAT when our invoice charged it, the invoice */
export type Taken = { amount: number; vat: number; invoice: string | null };

function Item({ m, number, token, today, actions, taken }: { m: SubMaintenance; number: string; token: string; today: string; actions?: SubMaintenanceActions; taken: Taken | null }) {
  const t = useTranslations("subMaint");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const sep = useListSep();
  const failure = useFailureText({ clientPage: true });
  const router = useRouter();
  const [mode, setMode] = React.useState<"none" | "accept" | "decline" | "done">("none");
  const [visit, setVisit] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [files, setFiles] = React.useState<{ file: File; preview: string }[]>([]);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const picker = React.useRef<HTMLInputElement>(null);
  const place = [m.district, m.city].filter(Boolean).join(sep);
  const errorText = (key: string) => failure(key) ?? (te.has(key) ? te(key) : tc("error"));

  const finishDone = (r: ActionResult) => {
    if (r.ok) {
      setMode("none");
      setMsg(null);
      router.refresh();
    } else setMsg(errorText(r.error ?? "error"));
  };
  const answer = (action: "accept" | "decline") =>
    start(async () => {
      setMsg(null);
      if (!actions?.answer) return finishDone({ ok: true });
      finishDone(await settle(() => actions.answer!({ number, token, forward: m.id, action, visit: action === "accept" ? visit : null, reason: action === "decline" ? reason.trim() : null })));
    });
  const finish = () =>
    start(async () => {
      setMsg(null);
      if (!actions?.finish) return finishDone({ ok: true });
      const fd = new FormData();
      fd.set("number", number);
      fd.set("token", token);
      fd.set("forward", m.id);
      files.forEach((f) => fd.append("photos", f.file));
      finishDone(await settle(() => actions.finish!(fd)));
    });
  const add = async (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of [...list].slice(0, 4 - files.length)) {
      const small = await shrinkImage(f, 1600);
      if (small.type === "image/jpeg") next.push({ file: small, preview: URL.createObjectURL(small) });
    }
    setFiles(next);
  };

  return (
    <article className="grid gap-3 rounded-2xl border border-border p-4" data-testid={`sub-maint-${m.status}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold" dir="auto">{m.client}</p>
          <p className="text-[12px] text-muted-foreground">
            {place && `${place} · `}
            {t("sentOn", { date: fmt.date(m.sent_on) })}
          </p>
        </div>
        <Badge tone={TONE[m.status]}>{t(`st_${m.status}`)}</Badge>
      </div>
      <p className="whitespace-pre-line text-sm" dir="auto">{m.body}</p>
      {m.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {m.photos.map((u) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="size-20 rounded-xl object-cover" />
            </a>
          ))}
        </div>
      )}

      {m.status === "accepted" && <p className="text-[13px]">{m.visit_on ? t("acceptedOn", { date: fmt.payDay(m.visit_on) }) : t("accepted")}</p>}
      {m.status === "declined" && <p className="text-[13px] text-muted-foreground">{t("declined", { reason: iso(m.reason ?? "") })}</p>}
      {m.status === "declined" && taken && taken.amount > 0 && (
        <p className="text-[13px] font-semibold text-danger" data-testid="sub-maint-taken">
          {taken.vat > 0
            ? t("declinedTakenVat", { amount: fmt.money(taken.amount), net: fmt.number(taken.amount - taken.vat, 2), vat: fmt.number(taken.vat, 2) })
            : t("declinedTaken", { amount: fmt.money(taken.amount) })}
          {taken.invoice && (
            <>
              {" "}
              <a href={`/s/${number}/${token}/invoice/${taken.invoice}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline sm:min-h-0" data-testid="sub-maint-invoice">
                {t.rich("ourInvoice", { number: () => <bdi dir="ltr">{taken.invoice}</bdi> })}
              </a>
            </>
          )}
        </p>
      )}
      {m.status === "done" && <p className="text-[13px] text-success">{t("done", { date: fmt.payDay(m.done_on ?? m.sent_on) })}</p>}

      {/* what he can do next: one clay button (accept / finished), the other choice outline */}
      {mode === "none" && m.status === "sent" && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setMode("accept")} data-testid="sub-maint-accept">{t("accept")}</Button>
          <Button variant="secondary" onClick={() => setMode("decline")} data-testid="sub-maint-decline">{t("decline")}</Button>
        </div>
      )}
      {mode === "none" && m.status === "accepted" && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setMode("done")} data-testid="sub-maint-finish">{t("finish")}</Button>
          <Button variant="ghost" onClick={() => setMode("decline")} data-testid="sub-maint-decline">{t("decline")}</Button>
        </div>
      )}

      {mode === "accept" && (
        <div className="grid gap-2">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("visitDay")}</span>
            <Input type="date" min={today} value={visit} onChange={(e) => setVisit(e.target.value)} className="max-w-56" data-testid="sub-maint-visit" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => answer("accept")} loading={pending} disabled={!visit} data-testid="sub-maint-accept-send">{t("acceptSend")}</Button>
            <Button variant="ghost" onClick={() => setMode("none")}>{tc("cancel")}</Button>
          </div>
        </div>
      )}
      {mode === "decline" && (
        <div className="grid gap-2">
          {/* what declining means for him, said before he sends it (Sara; Saleh: the cost is deducted, approved by the owner) */}
          <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="sub-maint-decline-note">{t("declineNote")}</p>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("reason")}</span>
            <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="sub-maint-reason" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => answer("decline")} loading={pending} disabled={reason.trim().length < 3} data-testid="sub-maint-decline-send">{t("declineSend")}</Button>
            <Button variant="ghost" onClick={() => setMode("none")}>{tc("cancel")}</Button>
          </div>
        </div>
      )}
      {mode === "done" && (
        <div className="grid gap-2">
          <p className="text-[13px] text-muted-foreground">{t("photosHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={files.length >= 4} onClick={() => picker.current?.click()}>
              <Camera /> {t("addPhoto")}
            </Button>
            <input ref={picker} type="file" accept="image/*" multiple className="hidden" onChange={(e) => add(e.target.files)} />
            {files.map((f, i) => (
              <span key={f.preview} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.preview} alt="" className="size-14 rounded-xl object-cover" />
                <button type="button" aria-label={t("removePhoto")} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} className="absolute -end-2 -top-2 grid size-7 place-items-center rounded-full bg-ink text-ink-foreground">
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={finish} loading={pending} data-testid="sub-maint-finish-send"><Check /> {t("finishSend")}</Button>
            <Button variant="ghost" onClick={() => setMode("none")}>{tc("cancel")}</Button>
          </div>
        </div>
      )}
      {msg && <p className={cn("text-[13px] text-danger")} role="alert">{msg}</p>}
    </article>
  );
}
