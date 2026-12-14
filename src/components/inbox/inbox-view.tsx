"use client";
import { AlertCircle, ArrowRight, Check, CheckCheck, Clock, FileText, MapPin, MessageCircle, Search, Send, Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { mapLink } from "@/lib/geo";
import { displayWaPhone, filterThreads, kindLabel, riyadhDay, type InboxData, type InboxMessage, type InboxThread } from "@/lib/inbox";
import { cn } from "@/lib/utils";

type Act = (input: unknown) => Promise<ActionResult>;

/** Riyadh's today from the server (the list shows a time for today, a date before). */
const TodayContext = React.createContext("");

/**
 * «الرسائل»: clients' WhatsApp messages to the company's number, one conversation per number.
 * List + conversation side by side from 1150 px; on phones the list, then the picked conversation
 * with a way back. The page refreshes itself every 20 s while visible.
 */
export function InboxView({
  data,
  base = "/inbox",
  onReply,
  onMarkRead,
  poll = true,
}: {
  data: InboxData;
  base?: string;
  onReply?: Act;
  onMarkRead?: Act;
  poll?: boolean;
}) {
  const t = useTranslations("inbox");
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [show, setShow] = React.useState<"all" | "unread">("all");
  const list = filterThreads(data.threads, query, show === "unread");
  const selected = data.selected;

  React.useEffect(() => {
    if (!poll) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [poll, router]);

  const selectedId = selected?.thread.id ?? null;
  const unread = selected?.thread.unread ?? 0;
  React.useEffect(() => {
    if (!selectedId || !unread || !onMarkRead) return;
    void settle(() => onMarkRead({ thread: selectedId })).then((r) => {
      if (r.ok) router.refresh();
    });
  }, [selectedId, unread, onMarkRead, router]);

  if (!data.threads.length) {
    return <EmptyState icon={<MessageCircle />} title={t("empty")} description={t("emptyHint")} />;
  }

  return (
    <div className="grid gap-4 min-[1150px]:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <aside className={cn("self-start rounded-2xl border border-border bg-surface p-3 min-[1150px]:sticky min-[1150px]:top-20", selected && "hidden min-[1150px]:block")}>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="ps-9" />
        </div>
        <Segmented
          name={t("show")}
          value={show}
          onChange={setShow}
          className="mt-2 w-full"
          options={[
            { value: "all", label: t("all") },
            { value: "unread", label: t("unread") },
          ]}
        />
        <ul className="mt-2 flex max-h-[70vh] flex-col gap-1 overflow-y-auto">
          <TodayContext.Provider value={data.today}>
          {list.map((th) => (
            <li key={th.id}>
              <ThreadItem thread={th} href={`${base}?t=${th.id}`} active={th.id === selectedId} />
            </li>
          ))}
          </TodayContext.Provider>
          {!list.length && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{t("noMatch")}</li>}
        </ul>
      </aside>
      <section className={cn("min-w-0", !selected && "hidden min-[1150px]:block")}>
        {selected ? (
          <Conversation key={selected.thread.id} data={selected} connected={data.connected} base={base} onReply={onReply} />
        ) : (
          <EmptyState icon={<MessageCircle />} title={t("pick")} description={t("pickHint")} />
        )}
      </section>
    </div>
  );
}

function ThreadItem({ thread, href, active }: { thread: InboxThread; href: string; active: boolean }) {
  const t = useTranslations("inbox");
  const { fmt } = useFormatter();
  const today = React.useContext(TodayContext);
  const when = riyadhDay(thread.lastAt) === today ? fmt.time(thread.lastAt) : fmt.dayMonth(thread.lastAt);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("flex min-h-14 items-start gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-surface-sunken", active && "bg-primary-soft hover:bg-primary-soft")}
    >
      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-muted-foreground">
        <UserRound className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm", thread.unread ? "font-extrabold" : "font-bold")}>{thread.name ?? <bdi dir="ltr">{fmt.digits(displayWaPhone(thread.phone))}</bdi>}</span>
          <span className={cn("shrink-0 text-xs", thread.unread ? "font-bold text-primary" : "text-muted-foreground")}>{when}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted-foreground">
            {thread.lastDirection === "out" && <span className="font-semibold">{t("you")} </span>}
            {thread.preview ?? (thread.lastKind ? t(`kind_${kindLabel(thread.lastKind)}`) : "")}
          </span>
          {thread.unread > 0 && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">{fmt.number(thread.unread)}</span>
          )}
        </span>
      </span>
    </Link>
  );
}

function Conversation({ data, connected, base, onReply }: { data: NonNullable<InboxData["selected"]>; connected: boolean; base: string; onReply?: Act }) {
  const t = useTranslations("inbox");
  const { fmt } = useFormatter();
  const failure = useFailureText();
  const router = useRouter();
  const { thread, messages, windowEnds } = data;
  const [body, setBody] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const scroller = React.useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  React.useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last]);

  const canWrite = !!onReply && connected && !!windowEnds;
  const send = () => {
    const text = body.trim();
    if (!text || !onReply) return;
    startTransition(async () => {
      const r = await settle(() => onReply({ thread: thread.id, body: text }));
      if (!r.ok) {
        toast.error(failure(r.error) ?? t(`err_${["windowClosed", "notConnected", "rateLimited", "noAccess"].includes(r.error) ? r.error : "sendFailed"}`));
        return;
      }
      setBody("");
      router.refresh();
    });
  };

  return (
    // a conversation with its reply box is written in: the floating assistant steps aside on phones / iPad (Sara, Dec 2026)
    <div className="flex min-h-[60vh] flex-col overflow-hidden rounded-2xl border border-border bg-surface" data-editor>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <Link href={base} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground min-[1150px]:hidden">
          <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" aria-hidden /> {t("back")}
        </Link>
        {/* the name keeps its line: the client's button wraps under it on a phone (Sara, Dec 2026) */}
        <div className="min-w-0 flex-1 basis-56">
          <p className="truncate text-[15px] font-extrabold">{thread.name ?? t("unknown")}</p>
          <p className="text-xs text-muted-foreground">
            <bdi dir="ltr">{fmt.digits(displayWaPhone(thread.phone))}</bdi>
            {thread.profileName && thread.profileName !== thread.name && <span> · {t("waName", { name: thread.profileName })}</span>}
          </p>
        </div>
        {thread.client ? (
          thread.client.href ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={thread.client.href}>
                <UserRound /> {t("openClient")} <bdi dir="ltr">{thread.client.number}</bdi>
              </Link>
            </Button>
          ) : (
            <Badge>
              {t("client")} <bdi dir="ltr">{thread.client.number}</bdi>
            </Badge>
          )
        ) : (
          <Badge>{t("notClient")}</Badge>
        )}
      </header>
      <div ref={scroller} className="flex max-h-[62vh] min-h-64 flex-1 flex-col gap-2 overflow-y-auto bg-surface-sunken/50 px-3 py-4 sm:px-4" role="log" aria-label={t("conversation")}>
        {messages.map((m, i) => {
          const sep = i === 0 || riyadhDay(m.at) !== riyadhDay(messages[i - 1].at);
          return (
            <React.Fragment key={m.id}>
              {sep && (
                <p className="my-1 self-center rounded-full bg-surface px-3 py-0.5 text-xs font-semibold text-muted-foreground shadow-sm">{fmt.date(m.at)}</p>
              )}
              <Bubble m={m} />
            </React.Fragment>
          );
        })}
        {!messages.length && <p className="m-auto text-sm text-muted-foreground">{t("noMessages")}</p>}
      </div>
      <footer className="border-t border-border p-3">
        {!connected ? (
          <p className="text-sm text-muted-foreground">{t("notConnected")}</p>
        ) : !windowEnds ? (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden /> {t("windowClosed")}
          </p>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={t("replyPlaceholder")}
                aria-label={t("replyPlaceholder")}
                maxLength={4000}
                rows={2}
                disabled={!canWrite || pending}
                className="min-h-12 flex-1 resize-y"
              />
              <Button type="button" onClick={send} disabled={!canWrite || pending || !body.trim()} aria-label={t("send")}>
                <Send className="rtl:-scale-x-100" /> <span className="max-sm:sr-only">{t("send")}</span>
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">{t("windowOpen", { time: fmt.dateTime(windowEnds) })}</p>
          </>
        )}
      </footer>
    </div>
  );
}

function Bubble({ m }: { m: InboxMessage }) {
  const t = useTranslations("inbox");
  const { fmt } = useFormatter();
  const out = m.direction === "out";
  const text = m.body ?? (m.kind === "unsupported" ? t("kind_unsupported") : null);
  const outside = m.kind === "outside";
  return (
    <div className={cn("relative flex max-w-[85%] flex-col gap-1 rounded-2xl px-3 py-2 text-sm shadow-sm sm:max-w-[75%]", out ? "self-end rounded-ee-md bg-primary-soft" : "self-start rounded-es-md bg-surface", m.reaction && "mb-4")}>
      {m.auto && (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-muted-foreground">
          <Sparkles className="size-3" aria-hidden /> {t("auto")}
        </span>
      )}
      {m.by && <span className="text-[11px] font-bold text-muted-foreground">{m.by}</span>}
      <Media m={m} />
      {m.kind === "location" && m.latitude != null && m.longitude != null && (
        <a href={mapLink({ lat: m.latitude, lng: m.longitude })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline">
          <MapPin className="size-4" aria-hidden /> {t("openMap")}
        </a>
      )}
      {m.kind === "reaction" && <span className="text-xs text-muted-foreground">{t("reacted")}</span>}
      {outside && <p className="text-xs leading-relaxed text-muted-foreground">{t("outsideNote")}</p>}
      {text && <p className="leading-relaxed break-words whitespace-pre-wrap" dir="auto">{text}</p>}
      <span className={cn("flex items-center gap-1 self-end text-[11px] text-muted-foreground")}>
        {fmt.time(m.at)}
        {out && <Status m={m} />}
      </span>
      {m.reaction && (
        <span className="absolute -bottom-4 start-3 rounded-full border border-border bg-surface px-1.5 py-0.5 text-sm leading-none shadow-sm" role="img" aria-label={t("reactedWith", { emoji: m.reaction })}>
          {m.reaction}
        </span>
      )}
    </div>
  );
}

function Status({ m }: { m: InboxMessage }) {
  const t = useTranslations("inbox");
  const label = t(`status_${m.status}`);
  if (m.status === "failed")
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-danger" title={m.error ?? undefined}>
        <AlertCircle className="size-3.5" aria-hidden /> {label}
      </span>
    );
  const Icon = m.status === "sent" ? Check : CheckCheck;
  // read = blue (owner, Dec 2026: clay on the clay-tinted bubble didn't show); sent / delivered stay grey
  return <Icon className={cn("size-3.5", m.status === "read" && "text-info")} strokeWidth={m.status === "read" ? 2.75 : 2} aria-label={label} role="img" data-testid={`wa-status-${m.status}`} />;
}

function Media({ m }: { m: InboxMessage }) {
  const t = useTranslations("inbox");
  if (!m.hasMedia) return null;
  if (!m.mediaUrl) return <span className="text-xs text-muted-foreground">{t("mediaMissing", { kind: t(`kind_${kindKey(m.kind)}`) })}</span>;
  const mime = m.mediaMime ?? "";
  if (m.kind === "image" || m.kind === "sticker" || mime.startsWith("image/")) {
    return (
      <a href={m.mediaUrl} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- a 10-minute signed link, not an optimisable asset */}
        <img src={m.mediaUrl} alt={t(`kind_${kindKey(m.kind)}`)} className="max-h-72 w-auto max-w-full object-contain" loading="lazy" />
      </a>
    );
  }
  if (m.kind === "audio" || mime.startsWith("audio/")) return <audio controls src={m.mediaUrl} className="max-w-full" preload="none" aria-label={t("kind_audio")} />;
  if (m.kind === "video" || mime.startsWith("video/")) return <video controls src={m.mediaUrl} className="max-h-72 max-w-full rounded-xl" preload="none" aria-label={t("kind_video")} />;
  return (
    <a href={m.mediaUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 font-semibold hover:bg-surface-sunken">
      <FileText className="size-4 shrink-0" aria-hidden />
      <span className="truncate" dir="auto">{m.mediaName ?? t("kind_document")}</span>
    </a>
  );
}

const KINDS = ["image", "document", "audio", "video", "sticker"];
const kindKey = (k: string) => (KINDS.includes(k) ? k : "document");
