"use client";
import { CalendarClock, Forward } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { FormDialog, str, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { MaintenanceForward, MaintenanceItem } from "@/lib/data/maintenance";
import { canForward, forwardLive, textHasPhone, withoutPhones } from "@/lib/maintenance-forward";
import { iso } from "@/lib/utils";

export type ForwardActions = {
  forward?: (i: unknown) => Promise<ActionResult>;
  withdraw?: (i: unknown) => Promise<ActionResult>;
  /** «مدّد الرابط 90 يوم» from the dialog when his link has expired (4ح) */
  extendLink?: (i: unknown) => Promise<ActionResult<{ until: string; changed: boolean; autoSent?: boolean }>>;
};

/**
 * A warranty request sent to the subcontractor who did the works (piece 4هـ-1):
 * what happened to it, and «تحويل للمقاول» while it can go to him.
 */
export function MaintenanceForwards({ r, canManage, actions, subLinks, base = "", update }: {
  r: MaintenanceItem; canManage: boolean; actions?: ForwardActions; /** his name opens his page (purchases.view + costs.view) */ subLinks?: boolean; base?: string;
  /** «اعتمد الإصلاح وأبلغ العميل» once he finished: the card's own update, status → resolved */
  update?: (i: unknown) => Promise<ActionResult>;
}) {
  const t = useTranslations("maintenance");
  const [open, setOpen] = React.useState(false);
  const forwards = r.forwards ?? [];
  const offer = canManage && canForward(r);
  if (!forwards.length && !offer) return null;
  return (
    <div className="grid gap-2" data-testid="mr-forwards">
      {forwards.map((f) => (
        <ForwardLine key={f.id} f={f} r={r} canManage={canManage} withdraw={actions?.withdraw} subHref={subLinks ? `${base}/projects/subcontractors/${f.sub_number}` : null} update={update} />
      ))}
      {offer && (
        <>
          <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)} data-testid="mr-forward">
            <Forward /> {t("fwdButton")}
          </Button>
          {open && <ForwardDialog r={r} onClose={() => setOpen(false)} forward={actions?.forward} extendLink={actions?.extendLink} subHref={subLinks ? (n: string) => `${base}/projects/subcontractors/${n}` : null} />}
        </>
      )}
    </div>
  );
}

function ForwardLine({ f, r, canManage, withdraw, subHref, update }: {
  f: MaintenanceForward; r: MaintenanceItem; canManage: boolean; withdraw?: ForwardActions["withdraw"]; subHref: string | null; update?: (i: unknown) => Promise<ActionResult>;
}) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [open, setOpen] = React.useState(false);
  // names and reasons are isolated: an Arabic name in an English sentence never turns the line around (Sara)
  const name = iso(f.sub_name);
  const text =
    f.status === "sent" ? t("fwdSentNow", { name })
    : f.status === "accepted" ? (f.visit_on ? t("fwdAcceptedOn", { name, date: fmt.payDay(f.visit_on) }) : t("fwdAccepted", { name }))
    : f.status === "declined" ? t("fwdDeclined", { name, reason: iso(f.decline_reason ?? "") })
    : f.status === "done" ? t("fwdDone", { name, date: fmt.payDay(f.done_at ?? f.created_at) })
    : f.withdraw_reason?.startsWith("auto:")
      // taken back by itself when the request was closed / charged to the client
      ? t(f.withdraw_reason === "auto:charged" ? "fwdWithdrawnCharged" : "fwdWithdrawnClosed", { name })
      : t("fwdWithdrawn", { name, reason: iso(f.withdraw_reason ?? "") });
  // every step with its day: the proof a deduction rests on (Sara, Abdulaziz's rule 4)
  const steps = [
    t("fwdStepSent", { date: fmt.payDay(f.created_at) }),
    f.answered_at && (f.status === "declined" ? t("fwdStepDeclined", { date: fmt.payDay(f.answered_at) }) : t("fwdStepAccepted", { date: fmt.payDay(f.answered_at) })),
    f.status === "done" && f.visit_on && t("fwdStepVisit", { date: fmt.payDay(f.visit_on) }),
    f.status === "withdrawn" && f.withdrawn_at && t("fwdStepWithdrawn", { date: fmt.payDay(f.withdrawn_at) }),
  ].filter(Boolean) as string[];
  const approve = canManage && update && f.status === "done" && (r.status === "open" || r.status === "in_progress");
  return (
    <div className="grid gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm" data-testid={`mr-forward-${f.status}`}>
      <p>{text}</p>
      <p className="text-[12px] text-muted-foreground" data-testid="mr-forward-steps">
        {steps.join(" · ")}
        {subHref && (
          <>
            {" · "}
            <Link href={subHref} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="mr-forward-sub">
              {t("fwdOpenSub")}
            </Link>
          </>
        )}
      </p>
      {f.done_photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {f.done_photos.map((u) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="size-16 rounded-xl border border-border object-cover" />
            </a>
          ))}
        </div>
      )}
      {f.status === "done" && approve && <p className="text-[12px] text-muted-foreground">{t("fwdDoneHint")}</p>}
      {(approve || (canManage && forwardLive(f.status))) && (
        <div className="flex flex-wrap gap-2">
          {approve && (
            <Button
              size="sm"
              loading={pending}
              onClick={() => run(() => update!({ id: r.id, status: "resolved", assigned_to: r.assigned_to, reply: r.reply, internal_note: r.internal_note }))}
              data-testid="mr-forward-approve"
            >
              {t("fwdApprove")}
            </Button>
          )}
          {/* once he finished and we approved it there is nothing to withdraw (Sara) */}
          {canManage && forwardLive(f.status) && !(f.status === "done" && (r.status === "resolved" || r.status === "closed")) && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(true)} data-testid="mr-withdraw">
              {t("fwdWithdraw")}
            </Button>
          )}
        </div>
      )}
      {open && <WithdrawDialog f={f} onClose={() => setOpen(false)} withdraw={withdraw} />}
    </div>
  );
}

function ForwardDialog({ r, onClose, forward, extendLink, subHref }: { r: MaintenanceItem; onClose: () => void; forward?: ForwardActions["forward"]; extendLink?: ForwardActions["extendLink"]; subHref: ((number: string) => string) | null }) {
  const t = useTranslations("maintenance");
  const { run, pending } = useActionRunner();
  const extender = useActionRunner();
  const { fmt } = useFormatter();
  // a link extended here opens at once (the same link he already has, 4ح)
  const [extended, setExtended] = React.useState<Record<string, string>>({});
  const subs = (r.forwardTo ?? []).map((s) => (s.id in extended ? { ...s, link_live: true } : s));
  // picked at once only when he is the only subcontractor on the project and can open it — with two, the one
  // whose work it is is the user's call, never "whoever has a link" (Sara, 4هـ-2)
  const [sub, setSub] = React.useState(subs.length === 1 && subs[0].link_live ? subs[0].id : "");
  const [photos, setPhotos] = React.useState<string[]>((r.photo_paths ?? []).slice(0, 6));
  // the client's words without his phone (Munira): what is left is checked again as it is typed
  const [body, setBody] = React.useState(() => withoutPhones(r.body).slice(0, 1000));
  const phone = textHasPhone(body);
  const picked = subs.find((s) => s.id === sub);
  const submit = (fd: FormData) =>
    run(forward && (() => forward({ request: r.id, sub, body: str(fd, "body").trim(), photos })), { onSuccess: onClose });
  const ready = !!picked?.link_live && !phone && body.trim().length >= 5;
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t("fwdTitle", { number: r.number })} description={t("fwdIntro")} pending={pending} onSubmit={submit} submitLabel={t("fwdSend")} submitDisabled={!ready}>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("fwdWho")}</legend>
        {subs.map((s) => (
          <label key={s.id} className="flex min-h-11 items-center gap-3 rounded-2xl border border-border px-4 py-2 text-sm has-[:checked]:border-primary">
            <input type="radio" name="sub" value={s.id} checked={sub === s.id} onChange={() => setSub(s.id)} className="size-5 shrink-0 accent-[var(--primary)]" />
            <span className="grid min-w-0">
              <span className="flex flex-wrap items-center gap-1.5">
                {s.name}
                {/* said before he is picked (Sara) */}
                {!s.link_live && <Badge tone="neutral" data-testid="fwd-no-link-badge">{t(s.link_extendable ? "fwdLinkExpiredBadge" : "fwdNoLinkBadge")}</Badge>}
              </span>
              {/* the work he did on this project: the request goes to whoever did that work (Sara) */}
              {s.scope && <span className="text-[12px] text-muted-foreground" data-testid="fwd-scope">{s.scope}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {/* never «sent» to someone who can't open it (Sara): one line, what to do instead */}
      {/* his link expired: the same link opens again with one tap (4ح); revoked or none: a new one from his page */}
      {picked && !picked.link_live && picked.link_extendable && (
        <div className="grid gap-2" role="status" data-testid="fwd-link-expired">
          {/* who can't extend it is told who can, never asked to do what he can't (Munira) */}
          <p className="text-[13px] font-semibold text-warning">{t(extendLink && picked.can_extend ? "fwdLinkExpired" : "fwdLinkExpiredAsk")}</p>
          {extendLink && picked.can_extend ? (
            <Button type="button" size="sm" variant="secondary" className="justify-self-start" disabled={extender.pending}
              onClick={() => extender.run(() => extendLink({ id: picked.id, quiet: true }), { silent: true, onSuccess: (res) => setExtended((x) => ({ ...x, [picked.id]: (res.ok && res.data?.until) || "" })) })}
              data-testid="fwd-extend">
              <CalendarClock /> {t("fwdExtend")}
            </Button>
          ) : (
            subHref && picked.number && (
              <Link href={subHref(picked.number)} className="text-[13px] font-semibold underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{t("fwdOpenSub")}</Link>
            )
          )}
        </div>
      )}
      {picked && !picked.link_live && !picked.link_extendable && (
        <p className="text-[13px] text-danger" role="alert" data-testid="fwd-no-link">
          {t("fwdNoLinkBlock")}
          {subHref && picked.number && (
            <>
              {" "}
              <Link href={subHref(picked.number)} className="font-semibold underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{t("fwdOpenSub")}</Link>
            </>
          )}
        </p>
      )}
      {picked && extended[picked.id] && <p className="text-[13px] text-success" role="status" data-testid="fwd-extended">{t("fwdExtended", { date: fmt.date(extended[picked.id]) })}</p>}
      {picked?.link_live && !picked.reachable && <p className="text-[13px] text-warning" data-testid="fwd-no-phone">{t("fwdNoPhone")}</p>}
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
  const [reason, setReason] = React.useState("");
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      submitDisabled={reason.trim().length < 3}
      title={t("fwdWithdrawTitle", { name: f.sub_name })}
      description={t("fwdWithdrawIntro")}
      pending={pending}
      danger
      submitLabel={t("fwdWithdraw")}
      onSubmit={(fd) => run(withdraw && (() => withdraw({ id: f.id, reason: str(fd, "reason").trim() })), { onSuccess: onClose })}
    >
      <Field id={`wd-${f.id}`} label={t("fwdWithdrawReason")}>
        <Textarea name="reason" rows={2} minLength={3} maxLength={500} required value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
