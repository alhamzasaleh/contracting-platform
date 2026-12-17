"use client";
import { kindKey, viewSupply } from "@/lib/items";

import { telHref } from "@/lib/phone-display";
import { fadeMask, useMoreSides } from "@/components/ui/more-sides";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import {
  CalendarDays, ClipboardList, FileBadge, FileText, Grid3x3, MoreHorizontal, Pencil, Printer, Ruler, ShoppingCart, Wrench, XCircle,
} from "lucide-react";
import { ContractView } from "@/components/contracts/contract-views";
import { DocNo } from "@/components/doc-no";
import { useActionRunner, useListSep } from "@/components/forms/form-kit";
import { CheckIn, Progress, ProjectView } from "@/components/projects/project-views";
import { IconAction } from "@/components/ui/icon-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LinkOrderSub } from "@/components/items/link-order-sub";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useFormatter } from "@/components/formatter-provider";
import { mapLink } from "@/lib/geo";
import { waHref } from "@/lib/whatsapp-link";
import { stageFlow, stageRemarked, workingStage, overallProgress } from "@/lib/execution";
import { hasWarranty, moneySummary } from "@/lib/contracts";
import { deliveryLate, fileNeeds, fileTabs, headerDates, lateRows, openTab, showsQuantities, type FileState, type FileTab, type NeedItem } from "@/lib/project-file";
import { waProjectName } from "@/lib/project-label";
import { cn, iso, ltr } from "@/lib/utils";

type ContractProps = React.ComponentProps<typeof ContractView>;
type ProjectProps = React.ComponentProps<typeof ProjectView>;

// the maintenance page's colours and words for each state
const MAINT_TONE: Record<string, "neutral" | "info" | "warning" | "success" | "primary"> = { open: "warning", in_progress: "info", resolved: "primary", closed: "success", rejected: "neutral" };
const STATUS_TONE = { draft: "neutral", sent: "info", accepted: "success", cancelled: "danger" } as const;

/**
 * «ملف المشروع» (owner, Dec 2026): the contract, the project and its warranty on one page. The header shows
 * where the project stands and ONE next step; «يحتاج إجراء» lists what the viewer can act on; the rest sits in
 * tabs that follow the state and the viewer's permissions. Sections are the contract and project views' own.
 */
export function ProjectFile({
  contract, project, tab: asked, base = "", focusMeasure, today: todayProp, onSite = true, canBook = true,
}: {
  /** the viewer works on site (field supervisor / supervisor): a check-in is then the next step */
  onSite?: boolean;
  /** schedule.manage: the menu says «الجدول وحجز الفريق», else just «الجدول» */
  canBook?: boolean;
  /** quotes.view: the contract detail (text, payments, addenda, documents) */
  contract?: Omit<ContractProps, "part" | "base">;
  /** projects.view on an accepted contract: execution (stages, visits, notes, measurements) */
  project?: Omit<ProjectProps, "part" | "base" | "focusMeasure">;
  tab?: string | null;
  base?: string;
  focusMeasure?: string | null;
  today?: string;
}) {
  const t = useTranslations("projectFile");
  const tk = useTranslations("contract");
  const tp = useTranslations("pricing");
  const tpr = useTranslations("projects");
  const tm = useTranslations("maintenance");
  const tq = useTranslations("quotes");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const d = contract?.detail;
  const p = project?.data;
  const [today] = React.useState(() => todayProp ?? d?.today ?? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }));

  const number = d?.contract.number ?? p!.contract.number;
  const status = d?.contract.status ?? "accepted";
  const service = d?.contract.service ?? p!.contract.service;
  const title = d?.quote.title ?? p?.contract.title ?? null;
  const warrantyOn = hasWarranty(p?.contract.warranty_months ?? d?.contract.warranty_months);
  const sep = useListSep();
  const client = {
    name: d?.client.name ?? p!.client.name, number: d?.client.number ?? p?.client.number, phone: d?.client.phone ?? p?.client.phone ?? null,
    place: [p?.client.district ?? d?.client.district, p?.client.city ?? d?.client.city].filter(Boolean).join(sep),
  };
  const tw = useTranslations("wa");
  const whatsapp = waHref(client.phone, tw("general", { name: client.name, project: waProjectName(title, number), org: p?.orgName ?? contract?.org.name ?? "" }));
  const canOpenClient = d ? true : !!p?.canOpenClient;
  const stages = p?.stages ?? [];
  const final = stages.find((s) => s.is_final && s.status === "confirmed");
  const handedOver = !!final;
  const cur = workingStage(stages);
  const progress = overallProgress(stages);

  const dates = headerDates({ handedOver, warranty: warrantyOn });
  const lateBy = p?.dates ? deliveryLate({ delivery: p.dates.delivery, today, handedOver, status }) : 0;
  const tinv = useTranslations("invoice");
  const late = lateRows(d?.payments ?? [], d?.addenda ?? [], d?.transferProofs ?? [], status === "accepted");
  // «توريد فقط»: known from the project, else from the agreed version (contract side only)
  const supplyOnly = !!p?.contract.supply || (d ? viewSupply(d.quote.view) : false);
  const state: FileState = {
    orderNoSub: d?.orderNoSub ?? null,
    supply: supplyOnly,
    beforeVat: !!d?.beforeVat,
    status, handedOver,
    can: {
      execution: !!p, manageProject: !!p?.canManage, contract: !!d, manageContract: !!d?.canManage,
      money: !!d?.canSeeMoney, finance: !!d?.canFinance, costs: !!p?.cost, decide: !!d?.canDecide,
    },
    started: !p?.dates || p.dates.start <= today,
    onSite,
    checkedInToday: (p?.visits ?? []).some((v) => new Date(v.checked_in_at).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) === today),
    stageUnderWay: !!cur && cur.status !== "awaiting_client",
    updatedToday: (cur?.updates ?? []).some((u) => new Date(u.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) === today),
    newNotes: (p?.notes ?? []).filter((n) => n.status === "new").length,
    warranty: warrantyOn,
    openMaintenance: p?.openMaintenance ?? d?.openMaintenance ?? 0,
    transferWaiting: (d?.transferProofs ?? []).filter((x) => x.status === "pending").length,
    latePayments: late.length ? { count: late.length, days: Math.max(...late.map((x) => x.late_days ?? 0)) } : undefined,
    requestable: (d?.payments ?? []).filter((x) => x.requestable).length,
    stageWithClient: stages.some((s) => s.status === "awaiting_client"),
    sheetWithClient: (p?.measure?.sheets ?? []).some((m) => m.status === "sent"),
    sheetObjected: (p?.measure?.sheets ?? []).some((m) => m.status === "objected"),
    // additional works priced without VAT before the registration ask for nothing but cancelling (Dec 2026)
    addendumWithClient: (d?.addenda ?? []).some((a) => a.status === "sent" && !a.before_vat),
    addendumToDecide: (d?.addenda ?? []).filter((a) => a.status === "pending_approval" && a.approval_id && !a.before_vat).length,
    addendumToSend: (d?.addenda ?? []).filter((a) => a.status === "approved" && !a.before_vat).length,
    addendumBeforeVat: (d?.addenda ?? []).filter((a) => a.before_vat).length,
    sheetDraft: (p?.measure?.sheets ?? []).filter((m) => m.status === "draft").length,
  };
  const tabs = fileTabs(state);
  const needs = fileNeeds(state);
  // linking the order's subcontractor opens its dialog right here (Sara, Dec 2026)
  const linkHere = d?.orderLink && contract?.actions?.linkSub ? { link: d.orderLink, linkSub: contract.actions.linkSub } : null;
  // the items that open another page rather than a tab of the file
  const needHref = (key: string) =>
    key === "maintenance" ? `${base}/maintenance?contract=${number}` : key === "linkSub" && state.orderNoSub && !linkHere ? `${base}/quotations/${state.orderNoSub}#items-sub` : null;
  // #payments (links kept from the contract page) opens the payments tab; a tap picks another
  const hash = React.useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  // a tap holds only while the page was opened with the same ?tab=: a link to another tab of this file
  // («كشوف القياس في تبويب التنفيذ», a bell link) opens that tab even after a tap (bug review, Dec 2026)
  const [picked, setPicked] = React.useState<{ tab: FileTab; asked: typeof asked; m: typeof focusMeasure } | null>(null);
  const tab: FileTab = picked && picked.asked === asked && picked.m === focusMeasure && tabs.includes(picked.tab) ? picked.tab : openTab(asked, tabs, hash);

  const go = (item: { tab: FileTab; anchor?: string }) => {
    setPicked({ tab: item.tab, asked, m: focusMeasure });
    const url = new URL(window.location.href);
    url.searchParams.set("tab", item.tab);
    url.hash = item.anchor ?? "";
    window.history.replaceState(null, "", url.toString());
    // the section is scrolled to once the tab has rendered (an effect below), never before
    setAnchor(item.anchor ?? null);
    if (!item.anchor) window.scrollTo({ top: 0 });
    // «تحديث المرحلة» opens the stage's form too (it starts folded in the tab)
    if (item.anchor === "stage-current") setOpenStage(true);
  };
  const [openStage, setOpenStage] = React.useState(false);
  const stageOpened = React.useCallback(() => setOpenStage(false), []);
  // a stage form open in the execution tab has its own «حفظ التحديث»: the bottom bar steps aside, and the
  // header doesn't repeat «تحديث المرحلة» over it — one clay button (Sara, Dec 2026)
  const [formOpen, setFormOpen] = React.useState(false);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  // on a phone the tabs may not all fit: the side with more fades out (Sara, Dec 2026)
  const strip = React.useRef<HTMLDivElement>(null);
  const more = useMoreSides(strip);
  const [anchor, setAnchor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!anchor) return;
    const el = document.getElementById(anchor);
    // a section folded away (visits, notes…) opens before it is shown
    const fold = el instanceof HTMLDetailsElement ? el : el?.closest("details");
    if (fold) fold.open = true;
    el?.scrollIntoView({ block: "start" });
    setAnchor(null);
  }, [anchor, tab]);
  // opened from a link (a notification's ?m=MS-…, a #section): go to that sheet / section once the tab is drawn
  React.useEffect(() => {
    const target = focusMeasure ? `sheet-${focusMeasure}` : hash;
    if (target) setAnchor(target);
  }, [asked, focusMeasure, hash]);

  const next: NeedItem | undefined = needs[0];
  const flow = stageFlow(stages);
  const handedAt = stages.find((s) => s.is_final && s.status === "confirmed")?.confirmed_at ?? null;
  // one line under each «يحتاج إجراء» item: which stage, how much, whether the client opened it
  const money = !!d?.canSeeMoney;
  const leftOf = (rows: { amount: number; paid_amount?: number }[]) => rows.reduce((s, x) => s + Math.max(0, x.amount - (x.paid_amount ?? 0)), 0);
  const needNote = (k: NeedItem["key"]): string | null => {
    const withClient = stages.find((s) => s.status === "awaiting_client");
    switch (k) {
      case "checkIn": case "updateStage": return cur ? t("ctx_stage", { name: iso(cur.name) }) : null;
      // his remark holds the deadline: never a deemed day then (Sara, round 3)
      case "awaitDelivery": return withClient && p && stageRemarked(withClient, p.notes) ? t("ctx_remarkHeld") : withClient?.deemed_at ? t("ctx_deemed", { date: fmt.dateTime(withClient.deemed_at) }) : null;
      case "awaitStage": return withClient ? t("ctx_stage", { name: iso(withClient.name) }) : null;
      case "late": {
        // which payments: «الدفعة 2» or the additional work's number (Sara, Dec 2026)
        const names = late.map((x) => (x.id?.startsWith("ad:") ? ltr((x.label ?? "").split(" · ")[0]) : "kind" in x && x.kind === "measurement" ? (x.label ?? "") : tinv("itemPaymentNo", { n: x.seq ?? 0 }))).join(sep);
        return [names, money ? t("ctx_left", { amount: fmt.money(late.reduce((s, x) => s + x.left, 0)) }) : null].filter(Boolean).join(" · ");
      }
      case "request": return money ? t("ctx_amount", { amount: fmt.money(leftOf((d?.payments ?? []).filter((x) => x.requestable))) }) : null;
      case "transfer": return money ? t("ctx_amount", { amount: fmt.money((d?.transferProofs ?? []).filter((x) => x.status === "pending").reduce((s, x) => s + x.amount, 0)) }) : null;
      case "awaitAddendum": {
        const a = (d?.addenda ?? []).filter((x) => x.status === "sent" && !x.before_vat);
        return a.length ? [a.map((x) => ltr(x.number)).join(sep), money ? fmt.money(a.reduce((s, x) => s + x.total, 0)) : null].filter(Boolean).join(" · ") : null;
      }
      case "awaitSheet": return (p?.measure?.sheets ?? []).filter((m) => m.status === "sent").map((m) => ltr(m.number)).join(sep) || null;
      case "sheetObjected": return (p?.measure?.sheets ?? []).filter((m) => m.status === "objected").map((m) => ltr(m.number)).join(sep) || null;
      case "awaitContract": return d?.link.active ? (d.link.first_seen_at ? t("ctx_seen", { date: fmt.dateTime(d.link.first_seen_at) }) : t("ctx_notSeen")) : null;
      default: return null;
    }
  };
  const site = p?.site ?? null;
  const mapHref = site ? mapLink(site) : (p?.client.location_url ?? null);
  const editable = !!d?.canManage && (status === "draft" || status === "sent");
  const [cancelOpen, setCancelOpen] = React.useState(false);

  const stageStep = !next ? !!(p?.canManage && cur) : next.key === "updateStage" || next.key === "recordDelivery";
  const nextButton = (size: "md" | "lg") =>
    tab === "execution" && formOpen && (size === "lg" || stageStep) ? null
    // a transfer receipt already open in the payments tab: no second «مراجعة الإيصال» (Sara, Dec 2026)
    : tab === "payments" && reviewOpen && next?.key === "transfer" ? null
    : next?.key === "checkIn" && p ? (
      <CheckIn data={p} actions={project?.actions} size={size} />
    ) : next?.key === "linkSub" && linkHere ? (
      <LinkOrderSub link={linkHere.link} linkSub={linkHere.linkSub} size={size} testId="next-step" />
    ) : next && needHref(next.key) ? (
      <Button size={size} asChild data-testid="next-step">
        <Link href={needHref(next.key)!}>{t(`do_${next.key}`)}</Link>
      </Button>
    ) : next ? (
      <Button size={size} onClick={() => go(next)} data-testid="next-step">
       {t(`do_${next.key}`)}
      </Button>
    ) : p?.canManage && cur ? (
      <Button size={size} onClick={() => go({ tab: "execution", anchor: "stage-current" })} data-testid="next-step">
        {t("do_updateStage")}
      </Button>
    ) : null;

  return (
    <div data-project-file className="grid gap-5 pb-24 md:pb-0 [&>*]:min-w-0 [&_[id]]:scroll-mt-32" data-testid="project-file">
      {/* header: where it stands, one next step, documents and the rest */}
      <section className="grid gap-3 rounded-3xl border border-border bg-surface p-4 sm:gap-4 sm:p-5" data-testid="file-header">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <p className="flex flex-wrap items-center gap-2">
              <DocNo className="text-[18px] font-bold">{number}</DocNo>
              <Badge tone={STATUS_TONE[status]}>{handedOver ? t("handedOver") : status === "accepted" ? t(supplyOnly ? "runningSupply" : "running") : tk(`status_${status}`)}</Badge>
              {lateBy > 0 && <Badge tone="danger" data-testid="file-late">{t("lateBy", { n: lateBy })}</Badge>}
              <Badge data-testid="file-kind">{tp(`kind_${kindKey(service, supplyOnly)}` as "kind_items")}</Badge>
            </p>
            {title && <p className="text-[17px] font-extrabold" data-testid="detail-project">{title}</p>}
            <p className="text-[13px] text-muted-foreground">
              {canOpenClient && client.number ? (
                <Link href={`${base}/clients/${client.number}`} className="-my-3 inline-block py-3 hover:underline">{client.name}</Link>
              ) : (
                client.name
              )}
              {client.place && <span> · {client.place}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden md:inline-flex">{nextButton("md")}</span>
            {/* the client at one tap: call, WhatsApp, the site on the map · icons, the name as a tooltip */}
            {(client.phone || whatsapp || mapHref) && (
              <span className="flex items-center gap-2" data-testid="file-contact">
                {client.phone && <IconAction kind="call" href={telHref(client.phone)!} label={t("call")} />}
                {whatsapp && <IconAction kind="whatsapp" href={whatsapp} label={t("whatsapp")} newTab />}
                {mapHref && <IconAction kind="map" href={mapHref} label={t("map")} newTab />}
              </span>
            )}
            <DocumentsMenu d={d} p={p} number={number} service={service} final={!!final} base={base} supplyOnly={supplyOnly} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="icon" className="size-11 rounded-full" aria-label={t("more")} title={t("more")} data-testid="file-more">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {status !== "cancelled" && !supplyOnly && (p?.canSchedule ?? !!d) && (
                  <DropdownMenuItem asChild>
                    <Link href={`${base}/schedule?contract=${number}${(d?.bookTeam ?? p?.bookTeam) ? `&team=${d?.bookTeam ?? p?.bookTeam}` : ""}`}><CalendarDays /> {t(canBook ? "schedule" : "scheduleView")}</Link>
                  </DropdownMenuItem>
                )}
                {status === "accepted" && (p?.canSeePurchases ?? d?.canSeePurchases) && (
                  <DropdownMenuItem asChild>
                    <Link href={`${base}/purchases?project=${number}`}><ShoppingCart /> {tpr("projectPurchases")}</Link>
                  </DropdownMenuItem>
                )}
                {status === "accepted" && (p?.canPurchase || d?.canPurchase || (p?.canSeePurchases && p?.canManage)) && (
                  <DropdownMenuItem asChild>
                    <Link href={`${base}/purchases/new?project=${number}`}><ShoppingCart /> {tpr("recordPurchase")}</Link>
                  </DropdownMenuItem>
                )}
                {status === "accepted" && p && hasWarranty(p.contract.warranty_months) && (
                  <DropdownMenuItem asChild>
                    <Link href={`${base}/maintenance?contract=${number}`}><Wrench /> {tpr("openMaintenance")}</Link>
                  </DropdownMenuItem>
                )}
                {editable && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href={`${base}/contracts/${number}/edit`}><Pencil /> {t("editContract")}</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setCancelOpen(true)} className="text-danger">
                      <XCircle /> {tk("cancel")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {status === "accepted" && p && !handedOver && supplyOnly && stages[0] && (
          // «توريد فقط»: where the delivery stands, never a % (Sara, round 2)
          <p className="text-[14px] font-bold" data-testid="file-supply-status">
            {stages[0].status === "awaiting_client" && stageRemarked(stages[0], p.notes) ? tpr("supplyStRemarked") : tpr(`st_${stages[0].status}Supply` as "st_pendingSupply")}
          </p>
        )}
        {status === "accepted" && p && !handedOver && !supplyOnly && (
          // handed over: «سُلّم في» says it — no 100 % bar repeating it (Sara, Dec 2026)
          <div className="grid gap-1.5">
            <div className="flex justify-between text-[14px]">
              <span className="font-bold">{cur ? t("stageNow", { name: cur.name }) : tpr("overall")}</span>
              <span className="font-latin font-bold tabular-nums">{progress}%</span>
            </div>
            <Progress value={progress} />
          </div>
        )}
        {p?.dates && (
          // the dates that matter now, by the contract (owner, Dec 2026): start + delivery while under way;
          // handed over → its day, and the warranty's end only when the contract has a warranty.
          // Under 400 px only the date that decides (Sara, Dec 2026).
          <dl className={cn("grid gap-3 text-[13px]", dates.length > 1 && "grid-cols-2 max-[399px]:grid-cols-1")} data-testid="file-dates">
            {dates.includes("handed") && final?.confirmed_at && (
              <div className={dates.includes("warrantyEnd") ? "max-[399px]:hidden" : undefined} data-testid="file-handed-date">
                <dt className="text-muted-foreground">{t("handedOverOn")}</dt>
                <dd className="font-bold">{fmt.date(final.confirmed_at)}</dd>
              </div>
            )}
            {dates.includes("warrantyEnd") && (
              <div data-testid="file-warranty-date">
                <dt className="text-muted-foreground">{tpr("warrantyEnd")}</dt>
                <dd className="font-bold">{p.dates.warrantyEnd ? fmt.date(p.dates.warrantyEnd) : "—"}</dd>
              </div>
            )}
            {dates.includes("start") && (
              <div className="max-[399px]:hidden">
                <dt className="text-muted-foreground">{tpr("startDate")}</dt>
                <dd className="font-bold">{fmt.date(p.dates.start)}</dd>
              </div>
            )}
            {dates.includes("delivery") && (
              <div>
                <dt className="text-muted-foreground">{tpr("deliveryDate")}</dt>
                <dd className="font-bold">
                  {fmt.date(p.dates.delivery)}
                  {p.dates.extraDays > 0 && <span className="block text-[12px] font-normal text-muted-foreground" data-testid="file-extra-days">{tpr("plusAddenda", { n: p.dates.extraDays })}</span>}
                </dd>
              </div>
            )}
          </dl>
        )}
      </section>

      {d?.beforeVat && (
        <section className="grid gap-1 rounded-3xl border border-border bg-surface-sunken p-5" data-testid="file-before-vat">
          <p className="text-[16px] font-bold">{tq("beforeVatTitle")}</p>
          <p className="text-[14px]">{tq("beforeVatContract")}</p>
          {/* the notice says «ألغِ العقد»: the way to do it sits under it (review, Dec 2026) */}
          {editable && contract?.actions && (
            <Button size="sm" variant="secondary" className="mt-2 justify-self-start text-danger" onClick={() => setCancelOpen(true)} data-testid="before-vat-cancel">
              <XCircle /> {tk("cancel")}
            </Button>
          )}
        </section>
      )}

      {/* tabs */}
      {tabs.length > 1 && (
        // the strip is solid; only the tabs fade at a side holding more, never what scrolls under it (Sara, Dec 2026)
        <nav className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 -mx-4 border-b border-border bg-background px-4 sm:mx-0 sm:px-0 print:static">
         <div ref={strip} style={fadeMask(more)} data-more={[more.start && "start", more.end && "end"].filter(Boolean).join(" ") || undefined} role="tablist" aria-label={t("tabs")} className="scrollbar-none flex gap-1 overflow-x-auto">
          {tabs.map((k) => {
            const count = k === "now" ? needs.length : 0;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                ref={tab === k ? (el) => { showTab(el); } : undefined}
                onClick={() => go({ tab: k })}
                data-testid={`tab-${k}`}
                className={cn(
                  // under 400 px a little tighter: five tabs fit a 360 screen (Sara, Dec 2026)
                  "relative flex h-11 shrink-0 items-center gap-1.5 px-3 text-[14px] whitespace-nowrap transition-colors max-[399px]:gap-1 max-[399px]:px-2 max-[399px]:text-[13px]",
                  tab === k
                    ? "font-bold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(k === "execution" && supplyOnly ? "tab_executionSupply" : `tab_${k}`)}
                {count > 0 && <span className="rounded-full bg-basalt px-1.5 text-[12px] font-bold text-gypsum">{fmt.number(count)}</span>}
              </button>
            );
          })}
         </div>
        </nav>
      )}

      {tab === "now" && (
        <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
          {/* main column: what needs action, then where the work stands (Dec 2026: the flow sits here, so a short
              list never leaves a hole beside the summary) */}
          <div className="grid content-start gap-5">
          <section className="grid content-start gap-3 rounded-3xl border border-border bg-surface p-5" data-testid="needs">
            <p className="text-[15px] font-bold">{t("needsTitle")}</p>
            {status === "cancelled" ? (
              <p className="text-[13px] text-muted-foreground">{t("cancelledNote")}</p>
            ) : needs.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("needsNone")}</p>
            ) : (
              <ul className="grid gap-2">
                {needs.map((n, i) => (
                  <li key={n.key} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-sunken/60 px-4 py-3 text-[14px]" data-testid={`need-${n.key}`}>
                    {(() => {
                      const body = (
                        <>
                          <span>
                            <span className="me-2 rounded-full bg-surface px-2 py-0.5 text-[12px] font-bold text-muted-foreground">{t(`group_${n.group}`)}</span>
                            {t(`need_${n.key}`, { count: n.count ?? 0, days: n.days ?? 0 })}
                          </span>
                          {needNote(n.key) && <span className="text-[12px] text-muted-foreground" data-testid={`need-note-${n.key}`}>{needNote(n.key)}</span>}
                        </>
                      );
                      // the first item (its button is the header's) opens its place too (Sara, Dec 2026)
                      if (i > 0) return <span className="grid gap-0.5">{body}</span>;
                      const away = needHref(n.key);
                      if (away)
                        return <Link href={away} className="-my-1 grid min-h-11 gap-0.5 py-1 text-start hover:underline" data-testid="need-open">{body}</Link>;
                      return (
                        <button type="button" onClick={() => go(n.key === "checkIn" ? { tab: "execution" } : n)} className="-my-1 grid min-h-11 gap-0.5 py-1 text-start hover:underline" data-testid="need-open">
                          {body}
                        </button>
                      );
                    })()}
                    {/* the first item's button is the header's / bottom bar's; here a plain one */}
                    {i === 0 ? (
                      <Badge tone="info">{t("next")}</Badge>
                    ) : n.key === "checkIn" ? null : n.key === "linkSub" && linkHere ? (
                      <LinkOrderSub link={linkHere.link} linkSub={linkHere.linkSub} variant="secondary" size="md" />
                    ) : needHref(n.key) ? (
                      <Button size="md" variant="secondary" asChild>
                        <Link href={needHref(n.key)!}>{t(`do_${n.key}`)}</Link>
                      </Button>
                    ) : (
                      <Button size="md" variant="secondary" onClick={() => go(n)}>
                        {t(`do_${n.key}`)}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {p && stages.length > 0 && !supplyOnly && (
            <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5 text-[13px]" data-testid="file-flow-card">
              <p className="text-[15px] font-bold">{t("flow_title")}</p>
              {p && stages.length > 0 && !flow.now && handedAt && (
                // handed over: one line instead of «الحين: لا شيء بعد» (Sara, Dec 2026)
                <p className="font-bold text-success" data-testid="file-handed">{t("flow_handed", { date: fmt.date(handedAt) })}</p>
              )}
              {p && stages.length > 0 && (flow.now || !handedAt) && (
                <ol className="grid gap-1.5" data-testid="file-flow" aria-label={t("flow_title")}>
                  {([["flow_done", flow.done], ["flow_now", flow.now], ["flow_next", flow.next]] as const).map(([k, v]) => (
                    <li key={k} className="flex justify-between gap-2">
                      <span className="text-muted-foreground">{t(k)}</span>
                      <span className={cn("text-end font-bold", k === "flow_now" && v && "text-primary")}>{v ? <bdi>{v}</bdi> : t("flow_none")}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
          </div>
          <aside className="grid content-start gap-3 self-start rounded-3xl border border-border bg-surface p-5 text-[13px]">
            <p className="text-[15px] font-bold">{t("summary")}</p>
            {d && d.canSeeMoney && <MoneySummary d={d} plain />}
            {/* «توريد فقط»: one delivery, no site visits — neither count means anything (Sara, round 2) */}
            {p && !supplyOnly && (
              <p className="flex justify-between gap-2">
                <span className="text-muted-foreground">{t("stagesDone")}</span>
                <span className="font-latin font-bold tabular-nums"><bdi dir="ltr">{fmt.number(stages.filter((s) => s.status === "confirmed").length)} / {fmt.number(stages.length)}</bdi></span>
              </p>
            )}
            {p && !supplyOnly && (
              <p className="flex justify-between gap-2">
                <span className="text-muted-foreground">{t("lastVisit")}</span>
                <span className="font-bold">{p.visits[0] ? fmt.dateTime(p.visits[0].checked_in_at) : "—"}</span>
              </p>
            )}
            {d && !p && (
              <p className="flex justify-between gap-2">
                <span className="text-muted-foreground">{t("start")}</span>
                <span className="font-bold">{fmt.date(d.contract.start_date)}</span>
              </p>
            )}
          </aside>
        </div>
      )}
      {tab === "execution" && project && p?.canManage && project.actions && !p.contract.supply && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-surface p-5" data-testid="checkin-card">
          <CheckIn data={p} actions={project.actions} hint size="md" quiet={!!next || !!(p.canManage && cur)} />
        </section>
      )}
      {tab === "execution" && project && <ProjectView {...project} part="execution" base={base} focusMeasure={focusMeasure} openStage={openStage} onStageOpened={stageOpened} onFormOpen={setFormOpen} />}
      {tab === "payments" && d?.canSeeMoney && <MoneySummary d={d} />}
      {(tab === "payments" || tab === "contract") && contract && <ContractView {...contract} part={tab} base={base} rewardInCosts={tabs.includes("costs") && !!p?.cost?.reward} onReviewOpen={setReviewOpen} />}
      {tab === "costs" && project && <ProjectView {...project} part="costs" base={base} />}
      {tab === "warranty" && p && (
        <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5 text-[14px]" data-testid="warranty-tab">
          <p className="text-[15px] font-bold">{t("tab_warranty")}</p>
          <p>{p.dates?.warrantyEnd ? t("warrantyUntil", { date: fmt.date(p.dates.warrantyEnd) }) : tpr("warrantyAfterHandover", { n: p.contract.warranty_months })}</p>
          <p className="text-[14px] font-bold">{t("maint_title")}</p>
          {(p.maintenance ?? []).length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{t("maint_none")}</p>
          ) : (
            <ul className="grid gap-2" data-testid="warranty-requests">
              {(p.maintenance ?? []).map((m) => (
                <li key={m.number}>
                  <Link href={`${base}/maintenance?r=${m.number}`} className="grid min-h-11 gap-0.5 rounded-2xl bg-surface-sunken/60 px-4 py-2.5 hover:bg-surface-sunken">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <DocNo className="text-[13px] font-bold">{m.number}</DocNo>
                      <Badge tone={MAINT_TONE[m.status] ?? "neutral"}>{tm(`st_${m.status}` as "st_open")}</Badge>
                    </span>
                    <span className="line-clamp-2 text-[13px]">{m.body}</span>
                    <span className="text-[12px] text-muted-foreground">{fmt.date(m.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Button asChild variant="secondary" size="md" className="justify-self-start">
            <Link href={`${base}/maintenance?contract=${number}`}>
              <Wrench /> {t("maint_all")}
            </Link>
          </Button>
        </section>
      )}

      {/* phones: the next step stays under the thumb on every tab, as the header keeps it from md (Sara, Dec 2026) */}
      {nextButton("lg") && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur md:hidden print:hidden" data-testid="next-bar">
          {nextButton("lg")}
        </div>
      )}

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tk("cancel")}</DialogTitle>
            <DialogDescription>{t("cancelConfirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>{t("keep")}</Button>
            <Button
              variant="danger"
              loading={pending}
              onClick={() => run(contract?.actions && d && (() => contract.actions!.cancel({ id: d.contract.id })), { onSuccess: () => setCancelOpen(false) })}
            >
              <XCircle /> {tk("cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * «المال باختصار»: one value, received and left (moneySummary) — the same figures in «الآن» and on the
 * payments tab, as the client page's headline and the receipt vouchers count them.
 */
function MoneySummary({ d, plain = false }: { d: NonNullable<ContractProps["detail"]>; plain?: boolean }) {
  const t = useTranslations("projectFile");
  const { fmt } = useFormatter();
  const c = d.contract;
  const m = moneySummary(
    c,
    d.payments,
    d.addenda,
    (d.measurements?.sheets ?? []).map((s) => ({ status: s.status, diff_total: s.diff_total })),
    c.status === "accepted",
  );
  const collecting = c.status === "sent" || c.status === "accepted";
  const figures = (
    <dl className={cn("grid gap-2", collecting && !plain && "sm:grid-cols-3 sm:gap-3")} data-testid="money-summary">
      <div className={cn("flex flex-wrap items-baseline justify-between gap-x-2", !plain && "sm:grid sm:justify-start")}>
        <dt className="text-[13px] text-muted-foreground">
          {t("money_value")}
          {/* the contract's own VAT (its agreed version), not the company's number today */}
          {(d.quote.view?.vatPercent ?? 0) > 0 && <span className="ms-1 text-[12px]">({t("money_vat")})</span>}
        </dt>
        <dd className="font-latin text-[15px] font-bold tabular-nums" data-testid="money-value">{fmt.money(m.value)}</dd>
      </div>
      {collecting && (
        <>
          <div className={cn("flex flex-wrap items-baseline justify-between gap-x-2", !plain && "sm:grid sm:justify-start")}>
            <dt className="text-[13px] text-muted-foreground">{t("money_received")}</dt>
            <dd className="font-latin text-[15px] font-bold tabular-nums text-success" data-testid="money-received">{fmt.money(m.received)}</dd>
          </div>
          <div className={cn("flex flex-wrap items-baseline justify-between gap-x-2", !plain && "sm:grid sm:justify-start")}>
            <dt className="text-[13px] text-muted-foreground">{t("money_left")}</dt>
            <dd className="font-latin text-[15px] font-bold tabular-nums" data-testid="money-left">{fmt.money(m.left)}</dd>
          </div>
        </>
      )}
    </dl>
  );
  if (plain) return figures;
  return (
    <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5">
      <p className="text-[15px] font-bold">{t("money_title")}</p>
      {figures}
      {m.changed && <p className="text-[12px] text-muted-foreground" data-testid="value-now">{t("money_agreed", { v: fmt.money(m.original) })}</p>}
    </section>
  );
}

/** Brings the selected tab into the strip sideways only (scrollIntoView would also move the page). */
function showTab(el: HTMLElement | null) {
  const strip = el?.parentElement;
  if (!el || !strip) return;
  const r = el.getBoundingClientRect();
  const s = strip.getBoundingClientRect();
  if (r.left < s.left || r.right > s.right) strip.scrollLeft += r.left - s.left - (s.width - r.width) / 2;
}

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** Every document of the project under one button: contract, quote, bill of quantities, framing, certificate, survey. */
function DocumentsMenu({ d, p, number, service, final, base, supplyOnly = false }: {
  d?: ContractProps["detail"]; p?: ProjectProps["data"]; number: string; service: string; final: boolean; base: string;
  /** «توريد فقط»: the delivery & receipt record instead of the handover certificate */
  supplyOnly?: boolean;
}) {
  const t = useTranslations("projectFile");
  const tk = useTranslations("contract");
  const tpr = useTranslations("projects");
  // a supply-and-install contract (items) has no bill of quantities (merge with item services)
  const quantities = showsQuantities(service, !!d || !!p?.canSeeQuantities);
  const survey = d?.surveyHref ?? p?.surveyHref ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="md" className="max-sm:size-11 max-sm:px-0" aria-label={t("documents")} title={t("documents")} data-testid="file-documents">
          <FileText /> <span className="max-sm:sr-only">{t("documents")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {d && (
          <DropdownMenuItem asChild>
            <Link href={`${base}/print/contracts/${number}`} target="_blank"><Printer /> {t("docContract")}</Link>
          </DropdownMenuItem>
        )}
        {d && (
          <DropdownMenuItem asChild>
            <Link href={`${base}/quotations/${d.quote.number}`}><FileText /> {t("docQuote")} <DocNo>{d.quote.number}</DocNo></Link>
          </DropdownMenuItem>
        )}
        {quantities && (
          <DropdownMenuItem asChild>
            <Link href={`${base}/print/contracts/${number}/materials`} target="_blank"><ClipboardList /> {tk("materialsTable")}</Link>
          </DropdownMenuItem>
        )}
        {quantities && service === "gypsum" && (
          <DropdownMenuItem asChild>
            <Link href={`${base}/print/contracts/${number}/framing`} target="_blank"><Grid3x3 /> {tk("framingPlan")}</Link>
          </DropdownMenuItem>
        )}
        {final && (d || p) && (
          <DropdownMenuItem asChild>
            <Link href={`${base}/print/handover/${number}`} target="_blank"><FileBadge /> {tpr(supplyOnly ? "supplyCert" : "certificate")}</Link>
          </DropdownMenuItem>
        )}
        {survey && (
          <DropdownMenuItem asChild>
            <Link href={`${base}${survey}`}><Ruler /> {tpr("openSurvey")}</Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
