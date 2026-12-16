"use client";
import { Forward } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { FormDialog, str, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { MaintenanceForward, MaintenanceItem } from "@/lib/data/maintenance";
import { canForward, forwardLive, textHasPhone, withoutPhones } from "@/lib/maintenance-forward";

export type ForwardActions = {
  forward?: (i: unknown) => Promise<ActionResult>;
  withdraw?: (i: unknown) => Promise<ActionResult>;
};

/**
 * A warranty request sent to the subcontractor who did the works (piece 4هـ-1):
 * what happened to it, and «تحويل للمقاول» while it can go to him.
 */
export function MaintenanceForwards({ r, canManage, actions }: { r: MaintenanceItem; canManage: boolean; actions?: ForwardActions }) {
  const t = useTranslations("maintenance");
  const [open, setOpen] = React.useState(false);
  const forwards = r.forwards ?? [];
  const offer = canManage && canForward(r);
  if (!forwards.length && !offer) return null;
  return (
    <div className="grid gap-2" data-testid="mr-forwards">
      {forwards.map((f) => (
        <ForwardLine key={f.id} f={f} canManage={canManage} withdraw={actions?.withdraw} />
      ))}
      {offer && (
        <>
          <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)} data-testid="mr-forward">
            <Forward /> {t("fwdButton")}
          </Button>
          {open && <ForwardDialog r={r} onClose={() => setOpen(false)} forward={actions?.forward} />}
        </>
      )}
    </div>
  );
}

function ForwardLine({ f, canManage, withdraw }: { f: MaintenanceForward; canManage: boolean; withdraw?: ForwardActions["withdraw"] }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState(false);
  const v = { name: f.sub_name, date: fmt.date(f.created_at) };
  const text =
    f.status === "sent" ? t("fwdSent", v)
    : f.status === "accepted" ? (f.visit_on ? t("fwdAcceptedOn", { name: f.sub_name, date: fmt.date(f.visit_on) }) : t("fwdAccepted", { name: f.sub_name }))
    : f.status === "declined" ? t("fwdDeclined", { name: f.sub_name, reason: f.decline_reason ?? "" })
    : f.status === "done" ? t("fwdDone", { name: f.sub_name, date: fmt.date(f.done_at ?? f.created_at) })
    : f.withdraw_reason?.startsWith("auto:")
      // taken back by itself when the request was closed / charged to the client
      ? t(f.withdraw_reason === "auto:charged" ? "fwdWithdrawnCharged" : "fwdWithdrawnClosed", { name: f.sub_name })
      : t("fwdWithdrawn", { name: f.sub_name, reason: f.withdraw_reason ?? "" });
  return (
    <div className="grid gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm" data-testid={`mr-forward-${f.status}`}>
      <p>{text}</p>
      {f.done_photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {f.done_photos.map((u) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="size-16 rounded-xl object-cover" />
            </a>
          ))}
        </div>
      )}
      {f.status === "done" && <p className="text-[12px] text-muted-foreground">{t("fwdDoneHint")}</p>}
      {canManage && forwardLive(f.status) && (
        <>
          <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setOpen(true)} data-testid="mr-withdraw">
            {t("fwdWithdraw")}
          </Button>
          {open && <WithdrawDialog f={f} onClose={() => setOpen(false)} withdraw={withdraw} />}
        </>
      )}
    </div>
  );
}

function ForwardDialog({ r, onClose, forward }: { r: MaintenanceItem; onClose: () => void; forward?: ForwardActions["forward"] }) {
  const t = useTranslations("maintenance");
  const { run, pending } = useActionRunner();
  const subs = r.forwardTo ?? [];
  const [sub, setSub] = React.useState(subs.length === 1 ? subs[0].id : "");
  const [photos, setPhotos] = React.useState<string[]>((r.photo_paths ?? []).slice(0, 6));
  // the client's words without his phone (Munira): what is left is checked again as it is typed
  const [body, setBody] = React.useState(() => withoutPhones(r.body).slice(0, 1000));
  const phone = textHasPhone(body);
  const picked = subs.find((s) => s.id === sub);
  const submit = (fd: FormData) =>
    run(forward && (() => forward({ request: r.id, sub, body: str(fd, "body").trim(), photos })), { onSuccess: onClose });
  const ready = !!sub && !phone && body.trim().length >= 5;
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t("fwdTitle", { number: r.number })} description={t("fwdIntro")} pending={pending} onSubmit={submit} submitLabel={t("fwdSend")} submitDisabled={!ready}>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("fwdWho")}</legend>
        {subs.map((s) => (
          <label key={s.id} className="flex min-h-11 items-center gap-3 rounded-2xl border border-border px-4 py-2 text-sm has-[:checked]:border-primary">
            <input type="radio" name="sub" value={s.id} checked={sub === s.id} onChange={() => setSub(s.id)} className="size-5 accent-[var(--primary)]" />
            <span>{s.name}</span>
          </label>
        ))}
      </fieldset>
      {picked && !picked.reachable && <p className="text-[13px] text-warning" data-testid="fwd-no-phone">{t("fwdNoPhone")}</p>}
      {picked && !picked.link_live && <p className="text-[13px] text-warning" data-testid="fwd-no-link">{t("fwdNoLink")}</p>}
      <Field id={`fwd-body-${r.id}`} label={t("fwdBody")} hint={t("fwdBodyHint")}>
        <Textarea name="body" rows={4} minLength={5} maxLength={1000} required value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={phone || undefined} />
      </Field>
      {phone && <p className="text-[13px] text-danger" role="alert" data-testid="fwd-phone">{t("fwdPhone")}</p>}
      {r.photos.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">{t("fwdPhotos")}</legend>
          <div className="flex flex-wrap gap-2">
            {r.photos.map((u, i) => {
              const path = r.photo_paths?.[i];
              if (!path) return null;
              const on = photos.includes(path);
              return (
                <label key={path} className="relative cursor-pointer">
                  <input
                    type="checkbox"
                    className="absolute start-1 top-1 size-6 accent-[var(--primary)]"
                    checked={on}
                    disabled={!on && photos.length >= 6}
                    onChange={() => setPhotos(on ? photos.filter((p) => p !== path) : [...photos, path])}
                    aria-label={t("fwdPhoto", { n: i + 1 })}
                  />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt="" className={`size-20 rounded-xl object-cover ${on ? "" : "opacity-40"}`} />
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
    </FormDialog>
  );
}

function WithdrawDialog({ f, onClose, withdraw }: { f: MaintenanceForward; onClose: () => void; withdraw?: ForwardActions["withdraw"] }) {
  const t = useTranslations("maintenance");
  const { run, pending } = useActionRunner();
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("fwdWithdrawTitle", { name: f.sub_name })}
      description={t("fwdWithdrawIntro")}
      pending={pending}
      danger
      submitLabel={t("fwdWithdraw")}
      onSubmit={(fd) => run(withdraw && (() => withdraw({ id: f.id, reason: str(fd, "reason").trim() })), { onSuccess: onClose })}
    >
      <Field id={`wd-${f.id}`} label={t("fwdWithdrawReason")}>
        <Textarea name="reason" rows={2} minLength={3} maxLength={500} required />
      </Field>
    </FormDialog>
  );
}
