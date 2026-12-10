"use client";
import { CalendarCheck, Inbox, MapPin, MessageCircle, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { WhatsAppButton } from "@/components/whatsapp-button";
import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { displayPhone } from "@/components/clients/clients-view";
import { DocNo } from "@/components/doc-no";
import { useListSep } from "@/components/forms/form-kit";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { mapLink } from "@/lib/geo";
import { riyadhToday } from "@/lib/site";
import { waHref } from "@/lib/whatsapp-link";
import { cn, ltr } from "@/lib/utils";

type FindPhone = (input: { phone: string }) => Promise<ActionResult<{ number: string; name: string } | null>>;

export type ServiceRequestRow = {
  id: string;
  number: string;
  name: string;
  phone: string;
  city: string;
  district: string | null;
  services: string[];
  latitude: number | null;
  longitude: number | null;
  /** the slot the visitor booked (held while new) */
  visit_date: string | null;
  visit_time: string | null;
  notes: string | null;
  status: "new" | "confirmed" | "rejected";
  reject_reason: string | null;
  created_at: string;
  decided_at: string | null;
  client: { number: string; name: string } | null;
  survey: { number: string } | null;
};

type Filter = "new" | "all";

/**
 * «طلبات الموقع»: what visitors asked for on lastcoat.sa. Confirm = the request becomes a
 * client (the existing one with that number, else a new one) and a survey booked on the day
 * agreed with him; reject = closed with a reason. Opened from the notification (?r=R-…).
 */
export function RequestsView({
  rows,
  serviceNames,
  canManage,
  canDelete,
  focus,
  orgName,
  onConfirm,
  onReject,
  onDelete,
  onFindPhone,
  slotMinutes = 90,
  base = "",
}: {
  /** the gap between visits (booking settings) — the confirm dialog warns about held times closer than it */
  slotMinutes?: number;
  /** «يرتبط بالعميل فلان»: the client already holding this number (same rule as the database) */
  onFindPhone?: FindPhone;
  /** /dev/preview prefix for links */
  base?: string;
  rows: ServiceRequestRow[];
  serviceNames: Record<string, string>;
  canManage: boolean;
  canDelete: boolean;
  /** the request a notification pointed at */
  focus?: string | null;
  orgName: string;
  onConfirm?: (input: { id: string; visit_date: string; visit_time: string | null }) => Promise<ActionResult<{ client: string; survey: string }>>;
  onReject?: (input: { id: string; reason: string | null }) => Promise<ActionResult>;
  onDelete?: (input: { id: string }) => Promise<ActionResult>;
}) {
  const t = useTranslations("requests");
  const tw = useTranslations("wa");
  const { fmt, locale } = useFormatter();
  const sep = useListSep();
  const [filter, setFilter] = React.useState<Filter>(() => (focus && rows.find((r) => r.number === focus && r.status !== "new") ? "all" : "new"));
  const [confirming, setConfirming] = React.useState<ServiceRequestRow | null>(null);
  const [rejecting, setRejecting] = React.useState<ServiceRequestRow | null>(null);
  const shown = filter === "new" ? rows.filter((r) => r.status === "new") : rows;
  const openCount = rows.filter((r) => r.status === "new").length;

  React.useEffect(() => {
    if (!focus) return;
    document.getElementById(`req-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus]);

  const clock = useClock();
  const day = (d: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

  return (
    <div className="grid gap-5">
      <Segmented
        name="requests-filter"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "new" as const, label: t("filterNew", { n: fmt.number(openCount) }) },
          { value: "all" as const, label: t("filterAll") },
        ]}
        className="justify-self-start"
      />
      {shown.length === 0 ? (
        <EmptyState icon={<Inbox />} title={filter === "new" ? t("emptyNew") : t("empty")} description={t("emptyHint")} />
      ) : (
        <ul className="columns-1 gap-4 lg:columns-2">
          {shown.map((r) => {
            const wa = waHref(r.phone, r.status === "rejected" ? tw("requestRejected", { name: r.name, org: orgName }) : t("waText", { name: r.name, company: orgName }));
            return (
              <li
                key={r.id}
                id={`req-${r.number}`}
                className={cn("mb-4 break-inside-avoid rounded-3xl bg-surface p-5 shadow-sm ring-1 ring-border", focus === r.number && "ring-2 ring-primary")}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[17px] font-extrabold">{r.name}</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      <DocNo>{r.number}</DocNo> · {fmt.dateTime(r.created_at)}
                    </p>
                  </div>
                  <Badge tone={r.status === "new" ? "primary" : r.status === "confirmed" ? "success" : "neutral"}>{t(`status_${r.status}`)}</Badge>
                </div>

                <dl className="mt-4 grid gap-2 text-[14px]">
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted-foreground">{t("phone")}:</dt>
                    <dd><bdi dir="ltr" className="font-latin">{displayPhone(r.phone)}</bdi></dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted-foreground">{t("place")}:</dt>
                    <dd>{[r.city, r.district].filter(Boolean).join(sep)}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted-foreground">{t("services")}:</dt>
                    <dd>{r.services.map((s) => serviceNames[s] ?? s).join(sep)}</dd>
                  </div>
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted-foreground">{r.status === "rejected" ? t("askedTime") : t("preferred")}:</dt>
                    <dd className={r.status === "new" ? "font-semibold" : undefined}>{r.visit_date ? `${day(r.visit_date)}${r.visit_time ? ` · ${clock(r.visit_time)}` : ""}` : t("noDate")}</dd>
                  </div>
                  {r.notes && <p className="rounded-xl bg-surface-2 px-3 py-2 text-[14px] leading-relaxed whitespace-pre-line">{r.notes}</p>}
                  {r.status === "rejected" && r.reject_reason && <p className="text-[13px] text-muted-foreground">{t("rejectedBecause", { reason: r.reject_reason })}</p>}
                  {r.status === "confirmed" && r.client && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]">
                      <span>{t("became")}</span>
                      <Link className="font-semibold text-primary hover:underline" href={`${base}/clients/${r.client.number}`}>
                        {r.client.name}
                      </Link>
                      {r.survey && (
                        <Link className="font-semibold text-primary hover:underline" href={`${base}/clients/${r.client.number}/surveys/${r.survey.number}`}>
                          {t("survey")} <DocNo>{r.survey.number}</DocNo>
                        </Link>
                      )}
                    </div>
                  )}
                </dl>

                <div className="mt-4 flex flex-wrap gap-2">
                  {wa && (
                    <Button asChild variant="secondary" size="sm">
                      <a href={wa} target="_blank" rel="noopener noreferrer">
                        <MessageCircle /> {t("whatsapp")}
                      </a>
                    </Button>
                  )}
                  {r.latitude != null && r.longitude != null && (
                    <Button asChild variant="secondary" size="sm">
                      <a href={mapLink({ lat: r.latitude, lng: r.longitude })} target="_blank" rel="noopener noreferrer">
                        <MapPin /> {t("map")}
                      </a>
                    </Button>
                  )}
                  {canManage && r.status === "new" && (
                    <>
                      <Button size="sm" onClick={() => setConfirming(r)}>
                        <CalendarCheck /> {t("confirm")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRejecting(r)}>
                        <X /> {t("reject")}
                      </Button>
                    </>
                  )}
                  {canDelete && r.status !== "confirmed" && onDelete && <DeleteButton row={r} onDelete={onDelete} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {confirming && <ConfirmDialog row={confirming} others={rows} slotMinutes={slotMinutes} base={base} orgName={orgName} onClose={() => setConfirming(null)} onConfirm={onConfirm} onFindPhone={onFindPhone} />}
      {rejecting && <RejectDialog row={rejecting} onClose={() => setRejecting(null)} onReject={onReject} />}
    </div>
  );
}

function ConfirmDialog({
  row,
  others,
  slotMinutes,
  base,
  orgName,
  onClose,
  onConfirm,
  onFindPhone,
}: {
  row: ServiceRequestRow;
  others: ServiceRequestRow[];
  slotMinutes: number;
  base: string;
  orgName: string;
  onFindPhone?: FindPhone;
  onClose: () => void;
  onConfirm?: (input: { id: string; visit_date: string; visit_time: string | null }) => Promise<ActionResult<{ client: string; survey: string }>>;
}) {
  const t = useTranslations("requests");
  const tw = useTranslations("wa");
  const { locale } = useFormatter();
  const clock = useClock();
  const failure = useFailureText();
  const today = riyadhToday();
  // undefined = still looking (or no lookup), null = a new client will be created
  const [existing, setExisting] = React.useState<{ number: string; name: string } | null | undefined>(undefined);
  React.useEffect(() => {
    if (!onFindPhone) return;
    let live = true;
    void settle(() => onFindPhone({ phone: row.phone })).then((r) => {
      if (live) setExisting(r.ok ? (r.data ?? null) : undefined);
    });
    return () => {
      live = false;
    };
  }, [onFindPhone, row.phone]);
  const bookedText = (d: string, tm: string) =>
    tw("surveyBooked", {
      name: row.name,
      org: orgName,
      day: new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)),
      time: tm ? ` ${tw("atTime", { time: clock(tm) })}` : "",
    });
  const [date, setDate] = React.useState(row.visit_date && row.visit_date >= today ? row.visit_date : today);
  const [time, setTime] = React.useState(row.visit_time ?? "");
  // warn, don't block: another visitor's held time closer than the gap on that day
  const mins = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
  const clash = time
    ? others.find((o) => o.id !== row.id && o.status === "new" && o.visit_date === date && o.visit_time && Math.abs(mins(o.visit_time) - mins(time)) < slotMinutes)
    : undefined;
  const [pending, startTransition] = React.useTransition();
  const [done, setDone] = React.useState<{ client: string; survey: string } | null>(null);

  const go = () => {
    if (!onConfirm) {
      toast(t("previewOnly"));
      return;
    }
    startTransition(async () => {
      const r = await settle(() => onConfirm({ id: row.id, visit_date: date, visit_time: time || null }));
      if (r.ok && r.data) setDone(r.data);
      else if (!r.ok) toast.error(failure(r.error) ?? (t.has(`err_${r.error}`) ? t(`err_${r.error}`) : t("err_error")));
    });
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{done ? t("confirmedTitle") : t("confirmTitle", { name: row.name })}</DialogTitle>
          <DialogDescription>{done ? t("confirmedBody") : t("confirmHint")}</DialogDescription>
        </DialogHeader>
        {!done && clash && (
          <DialogBody className="pb-0">
            <p role="alert" className="rounded-xl bg-warning-soft px-3 py-2 text-[14px]">
              {t("clash", { number: ltr(clash.number), when: clock(clash.visit_time!) })}
            </p>
          </DialogBody>
        )}
        {!done && existing !== undefined && (
          <DialogBody className="pb-0">
            <p className="rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
              {existing ? t("linksTo", { name: existing.name }) : t("newClient")}
            </p>
          </DialogBody>
        )}
        {done ? (
          <DialogFooter>
            <WhatsAppButton phone={row.phone} text={bookedText(date, time)} label={t("sendBooking")} variant="primary" size="md" />
            <Button asChild variant="secondary">
              <Link href={`${base}/clients/${done.client}/surveys/${done.survey}`}>{t("openSurvey")}</Link>
            </Button>
            <Button variant="ghost" onClick={onClose}>{t("close")}</Button>
          </DialogFooter>
        ) : (
          <>
            <DialogBody className="field-row gap-4 sm:grid-cols-2">
              <Field id="req-date" label={t("visitDate")}>
                <Input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} dir="ltr" className="font-latin rtl:text-right" />
              </Field>
              <Field id="req-time" label={t("visitTime")} optional={t("optional")}>
                <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} dir="ltr" className="font-latin rtl:text-right" />
              </Field>
            </DialogBody>
            <DialogFooter>
              <Button onClick={go} loading={pending} disabled={!date || date < today}>
                <CalendarCheck /> {t("confirmGo")}
              </Button>
              <Button variant="secondary" onClick={onClose} disabled={pending}>{t("cancel")}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ row, onClose, onReject }: { row: ServiceRequestRow; onClose: () => void; onReject?: (input: { id: string; reason: string | null }) => Promise<ActionResult> }) {
  const t = useTranslations("requests");
  const failure = useFailureText();
  const [reason, setReason] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const go = () => {
    if (!onReject) {
      toast(t("previewOnly"));
      return;
    }
    startTransition(async () => {
      const r = await settle(() => onReject({ id: row.id, reason: reason.trim() || null }));
      if (r.ok) onClose();
      else toast.error(failure(r.error) ?? (t.has(`err_${r.error}`) ? t(`err_${r.error}`) : t("err_error")));
    });
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("rejectTitle", { name: row.name })}</DialogTitle>
          <DialogDescription>{t("rejectHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field id="req-reason" label={t("reason")} optional={t("optional")}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="danger" onClick={go} loading={pending}>{t("rejectGo")}</Button>
          <Button variant="secondary" onClick={onClose} disabled={pending}>{t("cancel")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteButton({ row, onDelete }: { row: ServiceRequestRow; onDelete: (input: { id: string }) => Promise<ActionResult> }) {
  const t = useTranslations("requests");
  const failure = useFailureText();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t("delete")}</Button>
      <Dialog open={open} onOpenChange={(v) => !pending && setOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle", { number: ltr(row.number) })}</DialogTitle>
            <DialogDescription>{t("deleteHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="danger"
              loading={pending}
              onClick={() =>
                startTransition(async () => {
                  const r = await settle(() => onDelete({ id: row.id }));
                  if (r.ok) setOpen(false);
                  else toast.error(failure(r.error) ?? t("err_error"));
                })
              }
            >
              {t("deleteGo")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>{t("cancel")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}


/** «2:30 م» / «2:30 pm» from "14:30", digits through the formatter. */
export function useClock(): (hhmm: string) => string {
  const { fmt } = useFormatter();
  const tw = useTranslations("wa");
  return (hhmm) => {
    const h = Number(hhmm.slice(0, 2));
    return `${fmt.number(h % 12 || 12)}:${hhmm.slice(3, 5)} ${h < 12 ? tw("am") : tw("pm")}`;
  };
}
