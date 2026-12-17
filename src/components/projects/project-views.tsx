"use client";
import { telHref } from "@/lib/phone-display";
import { SUPPLY_STAGE, kindKey } from "@/lib/items";
import { SupplyItems } from "@/components/items/supply-items";
import { ProfitLine } from "@/components/purchases/purchase-views";
import { RewardLine } from "@/components/marketers/reward-line";
import { addendumPaymentRows, contractPaymentRows } from "@/lib/contracts";
import { DocNo } from "@/components/doc-no";
import { usePaymentDue } from "@/components/contracts/contract-terms";
import { CalendarDays, Camera, Check, CheckCircle2, ClipboardList, Grid3x3, ExternalLink, FileBadge, FileText, HardHat, Images, MapPin, MessageSquare, Ruler, Send, ShoppingCart, Sparkles, Wallet, Wrench, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { useFormatter } from "@/components/formatter-provider";
import { useActionRunner, useListSep, useUnitText } from "@/components/forms/form-kit";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import { shrinkImage } from "@/lib/client/image";
import { isNetworkError, outboxAdd } from "@/lib/client/outbox";
import { toast } from "sonner";
import type { ProjectDetail, ProjectListItem, StageView } from "@/lib/data/projects";
import { workingStage, stageWaitsFor, deemedAt, overallProgress, stagePeriod, stageRemarked } from "@/lib/execution";
import { FAR_METERS, mapLink, visitPins, type LatLng } from "@/lib/geo";
import { SitePinField } from "@/components/maps/site-pin-field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MapLegend } from "@/components/maps/map-legend";
import { Fold } from "@/components/ui/fold";
import { MeasurementsCard, useWorkTypeName, type MeasurementActions } from "@/components/projects/measurements";
import { canMeasure, measurableTypes, measureStatusKey, type Measurement } from "@/lib/measurements";
import dynamic from "next/dynamic";

const SiteMap = dynamic(() => import("@/components/maps/site-map").then((m) => m.SiteMap), { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-2xl bg-surface-sunken" /> });
import type { StageStatus } from "@/lib/supabase/database.types";
import { foldCity } from "@/lib/saudi-cities";
import { cn, iso } from "@/lib/utils";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { IconAction } from "@/components/ui/icon-action";
import { waProjectName } from "@/lib/project-label";

const TONE: Record<StageStatus, "neutral" | "primary" | "warning" | "success"> = { pending: "neutral", in_progress: "primary", awaiting_client: "warning", confirmed: "success" };

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("h-2.5 overflow-hidden rounded-full bg-surface-sunken", className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${value}%` }} />
    </div>
  );
}

// --- List ---------------------------------------------------------------------------

/** Which list a project sits in (owner, Dec 2026): one list for the contract and the project. */
export type ProjectFilter = "running" | "draft" | "sent" | "warranty" | "cancelled" | "all";
export function projectGroup(p: Pick<ProjectListItem, "status" | "done">): Exclude<ProjectFilter, "all"> {
  const s = p.status ?? "accepted";
  if (s !== "accepted") return s;
  return p.done ? "warranty" : "running";
}

const westernDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/** The projects list's search: client, project name or number, Arabic spellings folded (أ/ا, ة/ه…). */
export function matchesProject(p: { client: string; title?: string | null; number: string }, q: string) {
  const query = foldCity(westernDigits(q));
  return !query || foldCity([p.client, p.title ?? "", p.number].join(" ")).includes(query);
}

export function ProjectsList({ projects, base = "" }: { projects: ProjectListItem[]; base?: string }) {
  const t = useTranslations("projects");
  const tf = useTranslations("projectFile");
  const tk = useTranslations("contract");
  const tm = useTranslations("maps");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const counts = new Map<string, number>();
  for (const p of projects) counts.set(projectGroup(p), (counts.get(projectGroup(p)) ?? 0) + 1);
  const offered = (["running", "draft", "sent", "warranty", "cancelled"] as const).filter((k) => counts.get(k));
  const asked = useSearchParams()?.get("f");
  const [filter, setFilterState] = React.useState<ProjectFilter>(() =>
    asked === "all" || (asked && counts.get(asked)) ? (asked as ProjectFilter) : counts.get("running") ? "running" : "all",
  );
  // kept in the address, so «back» from a project returns to the same filter
  const setFilter = (f: ProjectFilter) => {
    setFilterState(f);
    const url = new URL(window.location.href);
    url.searchParams.set("f", f);
    window.history.replaceState(null, "", url.toString());
  };
  const [q, setQ] = React.useState("");
  if (!projects.length) return <EmptyState icon={<HardHat />} title={t("emptyTitle")} description={t("emptyBody")} />;
  // a search looks through every project, whatever the filter
  const query = foldCity(q);
  const shown = query
    ? projects.filter((p) => matchesProject(p, q))
    : filter === "all" ? projects : projects.filter((p) => projectGroup(p) === filter);
  return (
    <div className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {offered.length > 1 ? (
        // one row that scrolls sideways on a phone (never words broken over three lines)
        <div role="radiogroup" aria-label={tf("filterName")} className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {(["all", ...offered] as ProjectFilter[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={filter === k}
              onClick={() => setFilter(k)}
              data-testid={`filter-${k}`}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[14px] whitespace-nowrap transition-colors",
                filter === k ? "border-transparent bg-basalt font-bold text-gypsum" : "border-border bg-surface text-muted-foreground hover:text-foreground",
              )}
            >
              {tf(`f_${k}`)}
              {k !== "all" && <span className="font-latin tabular-nums opacity-80">{fmt.number(counts.get(k) ?? 0)}</span>}
            </button>
          ))}
        </div>
      ) : <span />}
      {projects.length > 6 && (
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tf("searchList")}
          aria-label={tf("searchList")}
          className="w-full sm:w-72"
          data-testid="projects-search"
        />
      )}
    </div>
    {query && !shown.length && <p className="text-[13px] text-muted-foreground">{tf("searchNone")}</p>}
    <ul className="grid gap-3 sm:grid-cols-2" data-testid="projects-list">
      {shown.map((p) => {
        const group = projectGroup(p);
        return (
        <li key={p.id}>
          <Link href={`${base}/projects/${p.number}`} className="grid h-full content-start gap-3 rounded-3xl border border-border bg-surface p-5 transition-colors hover:border-primary/40">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[16px] font-bold">{p.client}</p>
                {p.title && <p className="line-clamp-1 text-[13px] font-semibold" data-testid="list-project">{p.title}</p>}
                <p className="text-[13px] text-muted-foreground">
                  {tp(`kind_${kindKey(p.service, p.supply)}` as "kind_items")} · <DocNo>{p.number}</DocNo>
                </p>
              </div>
              {group === "draft" || group === "sent" || group === "cancelled" ? (
                <Badge tone={group === "cancelled" ? "danger" : group === "sent" ? "info" : "neutral"}>{tk(`status_${group}`)}</Badge>
              ) : (
                <>
                  {p.newNotes > 0 && (
                    <Badge tone="warning">
                      <MessageSquare className="size-3" /> {t("newNotes", { n: p.newNotes })}
                    </Badge>
                  )}
                  {p.done && <Badge tone="success">{t("handedOver")}</Badge>}
                  {p.late && <Badge tone="danger">{tm("late")}</Badge>}
                </>
              )}
            </div>
            {group === "running" || group === "warranty" ? (
              <>
                <div className="grid gap-1.5">
                  <div className="flex justify-between text-[13px]">
                    <span>{p.stage ?? t("allDone")}</span>
                    <span className="font-latin font-bold tabular-nums">{p.progress}%</span>
                  </div>
                  <Progress value={p.progress} />
                </div>
                <p className="text-[12px] text-muted-foreground">{p.lastVisit ? t("lastVisit", { when: fmt.relative(p.lastVisit) }) : t("noVisits")}</p>
              </>
            ) : (
              <p className="text-[12px] text-muted-foreground">{tf("startOn", { date: fmt.date(p.start_date) })}</p>
            )}
          </Link>
        </li>
        );
      })}
    </ul>
    </div>
  );
}

/** «المشاريع / الخريطة / الصيانة»: one place for projects (owner, Dec 2026). */
export function ProjectsTabs({ base = "", maintenance = true, projects = true, map = projects, subs = false }: {
  base?: string; maintenance?: boolean;
  /** the list opens with projects.view or quotes.view; the map with projects.view */
  projects?: boolean;
  map?: boolean;
  /** «مقاولو الباطن» (purchases.view + costs.view — piece 3, Dec 2026: they work on the projects) */
  subs?: boolean;
}) {
  const tf = useTranslations("projectFile");
  return (
    <SectionTabs
      basePath={base}
      tabs={[
        ...(projects ? [{ href: "/projects", label: tf("list_projects"), exact: true }] : []),
        ...(map ? [{ href: "/projects/map", label: tf("list_map") }] : []),
        ...(maintenance ? [{ href: "/maintenance", label: tf("list_maintenance") }] : []),
        ...(subs ? [{ href: "/projects/subcontractors", label: tf("list_subs") }] : []),
      ]}
    />
  );
}

// --- Project (execution) ------------------------------------------------------------

export type ProjectActions = {
  checkIn: (i: Record<string, unknown>) => Promise<ActionResult>;
  uploadPhoto: (fd: FormData) => Promise<ActionResult<{ path: string }>>;
  saveProgress: (i: Record<string, unknown>) => Promise<ActionResult>;
  draftReport: (i: Record<string, unknown>) => Promise<ActionResult<{ text: string }>>;
  updateNote: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** this project's own site (projects.manage); null = back to the client's */
  saveSite?: (i: Record<string, unknown>) => Promise<ActionResult>;
  readSiteLink?: (i: { url: string }) => Promise<ActionResult<{ lat: number; lng: number } | null>>;
  /** measurement sheets (owner, Nov 2026) */
  measure?: Omit<MeasurementActions, "uploadPhoto">;
  /** «تحديث المراحل من إعدادات الخدمة» (projects.manage, nothing started) */
  resyncStages?: (i: { contract_id: string }) => Promise<ActionResult<{ count: number }>>;
};

export function ProjectView({
  data, actions, base = "", focusMeasure, part = "all", openStage = false, onStageOpened, onFormOpen,
}: {
  data: ProjectDetail; actions?: ProjectActions; base?: string; focusMeasure?: string | null;
  /** the project file's «تحديث المرحلة» was pressed: open the stage worked on, then say so (once) */
  openStage?: boolean;
  onStageOpened?: () => void;
  /** a stage card's form opened / closed: the project file's bottom bar steps aside meanwhile (Sara, Dec 2026) */
  onFormOpen?: (open: boolean) => void;
  /** inside the project file (owner, Dec 2026): the execution tab or the costs tab, no header of its own */
  part?: "all" | "execution" | "costs";
}) {
  const unitText = useUnitText();
  const tw = useTranslations("wa");
  const t = useTranslations("projects");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const cur = workingStage(data.stages);
  // the project file opens the stage worked on only when asked («تحديث المرحلة»): the tab stays short
  const [open, setOpen] = React.useState<string | null>(part === "execution" ? null : (cur?.id ?? null));
  // the file's own «تحديث المرحلة» (header / bottom bar) opens it once; coming back to the tab later starts
  // folded again (bug review, Dec 2026)
  const [asked, setAsked] = React.useState(false);
  if (openStage !== asked) {
    setAsked(openStage);
    if (openStage && cur) setOpen(cur.id);
  }
  React.useEffect(() => {
    if (openStage) onStageOpened?.();
  }, [openStage, onStageOpened]);
  // only a stage with a form (not confirmed, and the viewer may change it): reading a stage keeps the bar
  const formOpen = open !== null && data.canManage && data.stages.some((s) => s.id === open && s.status !== "confirmed");
  React.useEffect(() => {
    onFormOpen?.(formOpen);
  }, [formOpen, onFormOpen]);
  // leaving the tab closes the form: the bar comes back
  React.useEffect(() => () => onFormOpen?.(false), [onFormOpen]);
  const site = data.site ?? null;
  const placeText = (data.place ? [data.place.city, data.place.district] : [data.client.city, data.client.district]).filter(Boolean).join(" · ");
  const [editSite, setEditSite] = React.useState(false);
  const tm = useTranslations("maps");
  const tms = useTranslations("measure");
  const tk = useTranslations("contract");
  const dueOf = usePaymentDue(data.contract.service, !!data.contract.supply);
  const tt = useTranslations("transfers");
  const pins = visitPins(site, data.visits);
  const progress = overallProgress(data.stages);
  const final = data.stages.find((s) => s.is_final && s.status === "confirmed");
  const newNotes = data.notes.filter((n) => n.status === "new").length;
  // the project file: a client's remark waiting for an answer sits right under the stage worked on (Sara, Dec 2026)
  const notesFirst = part === "execution" && newNotes > 0;
  const notesCard = (
    <>
          {/* client notes · folded in the project file while none waits for an answer */}
          <Fold folded={part === "execution" && newNotes === 0 && data.notes.length > 0} title={t("clientNotes")} count={data.notes.length} hideTitle testId="fold-notes">
          <section id="client-notes" className="grid scroll-mt-24 gap-3 rounded-3xl border border-border bg-surface p-5">
            <p className="flex items-center gap-2 text-[15px] font-bold">
              <MessageSquare className="size-4" /> {t("clientNotes")}
              {newNotes > 0 && <Badge tone="warning">{newNotes}</Badge>}
            </p>
            {data.notes.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("noNotes")}</p>
            ) : (
              data.notes.map((n) => <NoteCard key={n.id} note={n} stages={data.stages} canManage={data.canManage} update={actions?.updateNote} />)
            )}
          </section>
          </Fold>
    </>
  );

  const all = part === "all";
  if (part === "costs") {
    return (
      <div className="grid gap-5 [&>*]:min-w-0">
        {data.cost ? <ProjectCostCard data={data} base={base} /> : null}
        {!!data.subcontractors?.length && <SubsCard data={data} base={base} />}
      </div>
    );
  }
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      {/* header */}
      {all && <section className="grid gap-4 rounded-3xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[20px] font-extrabold">
              {data.canOpenClient && data.client.number ? (
                <Link href={`${base}/clients/${data.client.number}`} className="hover:text-primary hover:underline">
                  {data.client.name}
                </Link>
              ) : (
                data.client.name
              )}
            </p>
            {data.contract.title && <p className="text-[15px] font-bold" data-testid="detail-project">{data.contract.title}</p>}
            <p className="text-[13px] text-muted-foreground">
              {tp(`kind_${kindKey(data.contract.service, data.contract.supply)}` as "kind_items")} · <DocNo>{data.contract.number}</DocNo>
              {placeText && ` · ${placeText}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(site || data.client.location_url) && (
              <IconAction kind="map" href={site ? mapLink(site) : data.client.location_url!} label={t("openMap")} newTab />
            )}
            {data.client.phone && (
              <IconAction kind="call" href={telHref(data.client.phone)!} label={t("call")} />
            )}
            <WhatsAppButton
              phone={data.client.phone}
              label={tw("btnOpen")}
              text={tw("general", { name: data.client.name, project: waProjectName(data.contract.title, data.contract.number), org: data.orgName ?? "" })}
            />
            {data.canViewContract && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/projects/${data.contract.number}`}>
                  <FileText /> {t("openContract")}
                </Link>
              </Button>
            )}
            {data.surveyHref && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}${data.surveyHref}`} data-testid="project-survey">
                  <Ruler /> {t("openSurvey")}
                </Link>
              </Button>
            )}
            {data.canViewContract && data.contract.service !== "items" && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/print/contracts/${data.contract.number}/materials`} target="_blank">
                  <ClipboardList /> {t("materialsTable")}
                </Link>
              </Button>
            )}
            {data.canViewContract && data.contract.service === "gypsum" && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/print/contracts/${data.contract.number}/framing`} target="_blank">
                  <Grid3x3 /> {t("framingPlan")}
                </Link>
              </Button>
            )}
            {data.canPurchase && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/purchases/new?project=${data.contract.number}`}>
                  <ShoppingCart /> {t("recordPurchase")}
                </Link>
              </Button>
            )}
            {final && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/print/handover/${data.contract.number}`} target="_blank">
                  <FileBadge /> {t(data.contract.supply ? "supplyCert" : "certificate")}
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div className="grid gap-1.5">
          <div className="flex justify-between text-[14px]">
            <span className="font-bold">{t("overall")}</span>
            <span className="font-latin font-bold tabular-nums">{progress}%</span>
          </div>
          <Progress value={progress} />
        </div>
        {data.dates && (
          <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">{t("startDate")}</dt>
              <dd className="font-bold">{fmt.date(data.dates.start)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("deliveryDate")}</dt>
              <dd className="font-bold">
                {fmt.date(data.dates.delivery)}
                {data.dates.extraDays > 0 && <span className="ms-1 font-normal text-muted-foreground">({t("plusAddenda", { n: data.dates.extraDays })})</span>}
              </dd>
            </div>
            {/* without a warranty the warranty is never mentioned (owner, Dec 2026) */}
            {data.contract.warranty_months > 0 && (
              <div>
                <dt className="text-muted-foreground">{t("warrantyEnd")}</dt>
                <dd className="font-bold">{data.dates.warrantyEnd ? fmt.date(data.dates.warrantyEnd) : t("warrantyAfterHandover", { n: data.contract.warranty_months })}</dd>
              </div>
            )}
          </dl>
        )}
        {data.canManage && !data.contract.supply && <CheckIn data={data} actions={actions} hint />}
      </section>}

      <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
        {/* stages */}
        <section className="grid content-start gap-3">
          <p className="text-[15px] font-bold">{t(data.contract.supply ? "supplyStages" : "stages")}</p>
          <StageSyncCard contractId={data.contract.id} sync={data.stageSync ?? null} canManage={data.canManage} resync={actions?.resyncStages} />
          {data.stages.map((s) => (
            <React.Fragment key={s.id}>
              <StageCard
                stage={s}
                open={open === s.id}
                onToggle={() => setOpen(open === s.id ? null : s.id)}
                data={data}
                actions={actions}
                // the project file: stages done or not started yet read as one line each; the one worked on and one
                // waiting for the client keep their card (Sara, Dec 2026)
                line={part === "execution" && s.id !== cur?.id && (s.status === "confirmed" || (s.status === "pending" && s.progress === 0))}
                folded={part === "execution" && s.id === cur?.id}
              />
              {notesFirst && s.id === cur?.id && notesCard}
            </React.Fragment>
          ))}
          {notesFirst && !cur && notesCard}
          {data.canSeePrices === false && <FieldMeasurements sheets={data.measure?.sheets ?? []} />}
          {data.canSeePrices !== false && data.measure && (
            <MeasurementsCard
              basis={data.measure.basis}
              sheets={data.measure.sheets}
              owed={data.measure.owed}
              contract={data.contract}
              client={data.client}
              orgName={data.orgName}
              canManage={data.canManage}
              canRefund={data.canRefund}
              actions={actions?.measure && { ...actions.measure, uploadPhoto: actions.uploadPhoto }}
              base={base}
              focus={focusMeasure}
              compact={part === "execution"}
            />
          )}
        </section>

        <aside className="grid content-start gap-5">
          {!notesFirst && notesCard}

          {/* visits · folded in the project file (the check-in card is at the top of the tab); open while the
              project has no site, since setting it (needed for a check-in) lives here */}
          {/* a supply-only order has no site visits: nobody works there («توريد فقط», Dec 2026) */}
          {!data.contract.supply && <Fold folded={part === "execution" && !!site} title={t("visits")} count={data.visits.length || undefined} hideTitle testId="fold-visits">
          <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5">
            <p className="text-[15px] font-bold">{t("visits")}</p>
            {/* the site, the check-ins around it and the 300 m ring (owner, Nov 2026) */}
            {site || pins.length ? (
              <>
                <SiteMap
                  className="h-64"
                  label={tm("visitsMapLabel")}
                  circle={site ? { ...site, radius: FAR_METERS } : undefined}
                  pins={[
                    ...(site ? [{ id: "site", ...site, tone: "site" as const, label: tm("site") }] : []),
                    ...pins.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, tone: p.far ? ("far" as const) : ("ok" as const), label: fmt.dateTime(p.at) })),
                  ]}
                />
                <MapLegend items={[["site", tm("site")], ["ok", tm("visitNear", { m: FAR_METERS })], ["far", tm("visitFar", { m: FAR_METERS })]]} />
              </>
            ) : null}
            {!site && <p className="rounded-xl bg-warning-soft px-3 py-2 text-[12px]">{data.canSetSite ? tm("noSiteSetHere") : tm("noSiteForVisits")}</p>}
            {data.canSetSite && (
              <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setEditSite(true)}>
                <MapPin /> {site ? (data.siteOwn ? tm("editProjectSite") : tm("setProjectSite")) : tm("setProjectSite")}
              </Button>
            )}
            {site && <p className="text-[12px] text-muted-foreground">{data.siteOwn ? tm("siteIsProject") : data.siteSource === "survey" ? tm("siteIsSurvey") : tm("siteIsClient")}</p>}
            {editSite && (
              <ProjectSiteDialog
                initial={data.siteOwn ? site : null}
                clientSite={!data.siteOwn ? site : null}
                onClose={() => setEditSite(false)}
                readLink={actions?.readSiteLink}
                save={actions?.saveSite && ((p) => actions.saveSite!({ contract_id: data.contract.id, latitude: p?.lat ?? null, longitude: p?.lng ?? null }))}
              />
            )}
            {data.visits.length === 0 && <p className="text-[13px] text-muted-foreground">{t("noVisits")}</p>}
            <ul className="grid gap-2">
              {data.visits.map((v) => {
                const far = pins.find((p) => p.id === v.id)?.distance ?? null;
                return (
                  <li key={v.id} className="grid gap-0.5 rounded-2xl bg-surface-sunken/60 px-3 py-2 text-[13px]">
                    <p className="font-bold">
                      {fmt.dateTime(v.checked_in_at)}
                      {v.by && <span className="font-normal text-muted-foreground"> · {v.by}</span>}
                    </p>
                    {v.latitude != null ? (
                      <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                        <a className="inline-flex items-center gap-1 text-primary underline" href={`https://maps.google.com/?q=${v.latitude},${v.longitude}`} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="size-3" /> {t("onMap")}
                        </a>
                        {v.accuracy_m != null && <span>± {fmt.number(v.accuracy_m, 0)} {unitText("m")}</span>}
                        {far != null && <span className={cn(far > FAR_METERS && "font-bold text-danger")}>{t("fromSite", { m: fmt.number(far, 0) })}</span>}
                      </p>
                    ) : (
                      <p className="text-danger">{t("noLocation")}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          </Fold>}

          {/* payments: the contract page's rows (its own payments + accepted additional works), received / left with finance.view */}
          {all && data.payments.length > 0 && (() => {
            const { rows, totals } = contractPaymentRows(
              [
                ...data.payments.map((p) => ({ ...p, label: p.kind === "measurement" ? tms("settlementLabel") : p.label })),
                ...addendumPaymentRows((data.addenda ?? []).map((a) => ({ ...a, id: a.id ?? a.number, status: "accepted" }))),
              ],
              { accepted: true },
            );
            return (
              <section id="payments" className="grid scroll-mt-24 gap-2 rounded-3xl border border-border bg-surface p-5" data-testid="project-payments">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[15px] font-bold">{t("payments")}</p>
                  {data.canSeeMoney && <p className="text-[12px] text-muted-foreground">{tk("paymentsTotals", { paid: fmt.money(totals.paid), left: fmt.money(totals.left) })}</p>}
                </div>
                {rows.map((p) => (
                  <div key={p.seq} className="grid gap-0.5 text-[13px]">
                    <p className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {p.seq < 1000 && `${p.seq}. `}
                        {p.kind === "measurement" ? p.label : dueOf({ ...p, seq: null }).line}
                        {!!p.adjust && <span className="ms-1 text-[12px] text-muted-foreground">({tms("adjusted", { amount: fmt.money(p.adjust) })})</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-latin tabular-nums">{fmt.money(p.amount)}</span>
                        <Badge tone={p.status === "paid" ? "success" : p.status === "requested" ? "warning" : "neutral"}>{t(`pay_${p.status}` as "pay_pending")}</Badge>
                      </span>
                    </p>
                    {data.canSeeMoney && p.paid > 0 && p.left > 0 && <p className="text-[12px] text-muted-foreground">{tk("paymentPartial", { paid: fmt.money(p.paid), left: fmt.money(p.left) })}</p>}
                  </div>
                ))}
                {!!data.transferWaiting && (
                  // confirmed on the contract's payments card (quotes.view), else on the collections page
                  <Link
                    href={data.canViewContract ? `${base}/projects/${data.contract.number}?tab=payments#payments` : `${base}/reports`}
                    className="justify-self-start rounded-xl bg-warning-soft/60 px-3 py-2 text-[13px] font-semibold hover:underline"
                    data-testid="project-transfer-waiting"
                  >
                    {tt("waiting", { count: data.transferWaiting })}
                  </Link>
                )}
                {data.canViewContract && (
                  <Link href={`${base}/projects/${data.contract.number}?tab=payments#payments`} className="justify-self-start text-[13px] text-primary hover:underline">
                    {t("paymentsOnContract")}
                  </Link>
                )}
              </section>
            );
          })()}

          {/* the accepted additional works: their documents (the print page needs quotes.view) */}
          {data.canViewContract && (data.addenda ?? []).length > 0 && (
            <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5 text-[13px]" data-testid="project-addenda">
              <p className="text-[15px] font-bold">{t("addendaDocs")}</p>
              <ul className="grid gap-1.5">
                {data.addenda!.map((a) => (
                  <li key={a.number}>
                    <Link href={`${base}/print/addenda/${a.number}`} target="_blank" className="flex flex-wrap items-center gap-2 hover:text-primary">
                      <DocNo className="font-bold">{a.number}</DocNo>
                      <span>{a.title}</span>
                      <span className="text-muted-foreground">{t("addendumDays", { n: a.extra_days })}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* subcontractors and cost: in the project file they sit on the costs tab (amounts) or here (field: progress only) */}
          {(all || data.canSeePrices === false || !data.cost) && !!data.subcontractors?.length && <SubsCard data={data} base={base} />}
          {all && data.cost && <ProjectCostCard data={data} base={base} />}

          {all && <div className="flex flex-wrap gap-2">
            {data.canSeePurchases && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/purchases?project=${data.contract.number}`}>
                  <ShoppingCart /> {t("projectPurchases")}
                </Link>
              </Button>
            )}
            {data.canSchedule && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/schedule?contract=${data.contract.number}${data.bookTeam ? `&team=${data.bookTeam}` : ""}`}>
                  <CalendarDays /> {t("openSchedule")}
                </Link>
              </Button>
            )}
            {/* maintenance belongs to the warranty: none without one */}
            {data.contract.warranty_months > 0 && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`${base}/maintenance?contract=${data.contract.number}`}>
                  <Wrench /> {t("openMaintenance")}
                  {(data.openMaintenance ?? 0) > 0 && <Badge tone="warning">{data.openMaintenance}</Badge>}
                </Link>
              </Button>
            )}
          </div>}
          {all && data.canViewContract && (
            <Link href={`${base}/projects/${data.contract.number}`} className="text-[13px] text-primary underline">
              {t("openContract")}
            </Link>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Check-in on site (owner, Nov 2026): the phone's position, ≤ 150 m accurate, within 300 m of the site — the
 * database refuses anything else; the screen says why before and after asking. */
export function CheckIn({ data, actions, hint, size = "lg", quiet = false }: {
  data: ProjectDetail; actions?: ProjectActions; hint?: boolean; size?: "lg" | "md";
  /** outline: another clay button on the screen already says it (the project file's next step) */
  quiet?: boolean;
}) {
  const t = useTranslations("projects");
  const tm = useTranslations("maps");
  const { fmt } = useFormatter();
  const { errorText } = useActionRunner();
  const router = useRouter();
  const site = data.site ?? null;
  const [locating, setLocating] = React.useState(false);
  const [gpsNote, setGpsNote] = React.useState<string | null>(null);
  const failure = useFailureText();
  const [checking, setChecking] = React.useState(false);
  const checkIn = () => {
    if (!actions) return;
    setGpsNote(null);
    if (!site) return setGpsNote(tm("visitNoSite"));
    if (!("geolocation" in navigator)) return setGpsNote(t("gpsUnavailable"));
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocating(false);
        if (pos.coords.accuracy > 150) return setGpsNote(tm("visitInaccurate"));
        setChecking(true);
        const r = await settle(() =>
          actions.checkIn({ contract_id: data.contract.id, latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: pos.coords.accuracy, note: null }),
        );
        setChecking(false);
        if (r.ok) {
          toast.success(tm("visitRecorded"));
          router.refresh();
          return;
        }
        const [key, m] = r.error.split(":");
        if (key === "visitTooFar") return setGpsNote(tm("visitTooFar", { m: fmt.number(Number(m), 0), max: FAR_METERS }));
        if (["visitNoSite", "visitNeedsLocation", "visitInaccurate"].includes(key)) return setGpsNote(tm(key as "visitNoSite"));
        setGpsNote(failure(r.error) ?? errorText(r.error));
      },
      () => {
        setLocating(false);
        setGpsNote(t("gpsDenied"));
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button size={size} variant={quiet ? "secondary" : "primary"} loading={locating || checking} onClick={checkIn} data-testid="check-in">
          <MapPin /> {t("checkIn")}
        </Button>
        {hint && <p className="text-[12px] text-muted-foreground">{t("checkInHint")}</p>}
      </div>
      {gpsNote && <p className="rounded-2xl bg-warning-soft px-4 py-2 text-[13px]">{gpsNote}</p>}
    </div>
  );
}

/** Subcontractors on the project: amounts with costs.view; a field supervisor sees who and how far only. */
function SubsCard({ data, base }: { data: ProjectDetail; base: string }) {
  const t = useTranslations("projects");
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  const money = data.canSeePrices !== false && !!data.cost;
  return (
    <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5 text-[13px]" data-testid="project-subs">
      <p className="flex items-center gap-2 text-[15px] font-bold">
        <HardHat className="size-4" /> {t("subsTitle")}
      </p>
      {data.subcontractors!.map((x) => (
        <div key={`${x.number}-${x.scope}`} className="grid gap-1 border-t border-border/60 pt-2">
          {money ? (
            <Link href={`${base}/projects/subcontractors/${x.number}`} className="font-bold hover:text-primary hover:underline">
              {x.name} · <DocNo>{x.number}</DocNo>
            </Link>
          ) : (
            <p className="font-bold">{x.name}</p>
          )}
          <p className="text-muted-foreground">{x.scope}</p>
          {money ? (
            <p className="flex flex-wrap gap-x-3 font-latin tabular-nums">
              <span>{t("subsAgreed", { v: fmt.money(x.agreed) })}</span>
              <span>{t("subsEarned", { v: fmt.money(x.earned) })}</span>
              <span>{t("subsPaid", { v: fmt.money(x.paid) })}</span>
            </p>
          ) : x.progress ? (
            <p className="font-latin tabular-nums" data-testid="sub-progress">
              {x.progress.unit === "percent"
                ? t("subsDonePercent", { p: fmt.number(x.progress.done, 0) })
                : t("subsDoneArea", { done: fmt.number(x.progress.done, 1), of: x.progress.of == null ? "—" : fmt.number(x.progress.of, 1), unit: unitText("m2") })}
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** The project's cost (costs.view): estimated vs actual materials, the full actual, profit and the partner's reward. */
function ProjectCostCard({ data, base }: { data: ProjectDetail; base: string }) {
  const t = useTranslations("projects");
  const { fmt } = useFormatter();
  const cost = data.cost!;
  return (
    // with the partner's reward the card isn't one link (its partner / voucher links stay): the costs page gets its own
    <CostCard href={data.canOpenCosts && !cost.reward ? `${base}/purchases/costs` : null}>
      <span className="flex items-center gap-2 text-[15px] font-bold">
        <Wallet className="size-4" /> {t("costTitle")}
      </span>
      {/* the estimate is materials only: said under the materials line, never as one of the items that add up
          to the actual cost (Sara, Dec 2026) */}
      <span className="grid gap-0.5">
        <span className="flex flex-wrap justify-between gap-2">
          <span className="text-muted-foreground">{t("costMaterialsActual")}</span>
          <span className="font-latin font-bold tabular-nums">{fmt.money(cost.materials)}</span>
        </span>
        {cost.estimated != null && (
          <span className="text-[12px] text-muted-foreground" data-testid="cost-estimate">
            {t("costMaterialsOf", { amount: fmt.money(cost.estimated) })}
          </span>
        )}
      </span>
      {/* what else the actual cost holds besides materials (Sara, Dec 2026) — each line only when there is one */}
      {cost.parts && ([["costPartSubs", cost.parts.subcontractors], ["costPartLabour", cost.parts.labour], ["costPartMaintenance", cost.parts.maintenance], ["costPartRewards", cost.parts.commission]] as const)
        .filter(([, v]) => (v ?? 0) > 0)
        .map(([k, v]) => (
          <span key={k} className="flex flex-wrap justify-between gap-2" data-testid={`cost-part-${k}`}>
            <span className="text-muted-foreground">{t(k)}</span>
            <span className="font-latin font-bold tabular-nums">{fmt.money(v ?? 0)}</span>
          </span>
        ))}
      {/* a repair's cost taken off the subcontractor who declined it (piece 4هـ-2) */}
      {(cost.parts?.backcharged ?? 0) > 0 && (
        <span className="flex flex-wrap justify-between gap-2" data-testid="cost-part-backcharged">
          <span className="text-muted-foreground">{t("costPartBackcharged")}</span>
          <span className="font-latin font-bold whitespace-nowrap tabular-nums">{"−\u00a0"}{fmt.money(cost.parts?.backcharged ?? 0)}</span>
        </span>
      )}
      <span className="flex flex-wrap justify-between gap-2 border-t border-border pt-2">
        <span className="font-bold">{t("costActualTotal")}</span>
        <span className="font-latin font-bold tabular-nums">{fmt.money(cost.actual)}</span>
      </span>
      {cost.revenue != null && <ProfitLine revenue={cost.revenue} actual={cost.actual} labourHidden={cost.labourHidden} running={!data.stages.some((s) => s.is_final && s.status === "confirmed")} />}
      {cost.reward && <RewardLine reward={cost.reward} base={base} />}
      {cost.reward && data.canOpenCosts && (
        <Link href={`${base}/purchases/costs`} className="justify-self-start py-2 text-primary hover:underline" data-testid="cost-open">{t("costsOpen")}</Link>
      )}
    </CostCard>
  );
}

/** A field supervisor's view of the measurement sheets: metres only (the sheets carry prices). */
function FieldMeasurements({ sheets }: { sheets: Measurement[] }) {
  const t = useTranslations("measure");
  const name = useWorkTypeName();
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  if (!sheets.length) return null;
  return (
    <section id="measurements" className="grid scroll-mt-24 gap-2 rounded-3xl border border-border bg-surface p-5 text-[13px]" data-testid="field-measurements">
      <p className="text-[15px] font-bold">{t("title")}</p>
      {sheets.map((m) => (
        <div key={m.id} className="grid gap-1 border-t border-border/60 pt-2">
          <p className="flex flex-wrap items-center gap-2 font-bold">
            <DocNo>{m.number}</DocNo>
            <Badge tone={m.status === "approved" ? "success" : m.status === "objected" ? "danger" : "warning"}>{t(measureStatusKey(m))}</Badge>
          </p>
          {m.lines.map((l) => (
            <p key={l.work_type} className="flex flex-wrap justify-between gap-2">
              <span>{name(l.work_type)}</span>
              <span className="font-latin tabular-nums">
                {fmt.number(l.measured_area, 2)} / {fmt.number(l.agreed_area, 2)} {unitText("m2")}
              </span>
            </p>
          ))}
          {m.status === "objected" && m.client_note && <p className="rounded-xl bg-danger-soft/60 px-3 py-2">{m.client_note}</p>}
        </div>
      ))}
    </section>
  );
}

/** Warn (don't block) before the final handover: items not measured yet, or a sheet still with the client. */
function FinalMeasureWarning({ data }: { data: ProjectDetail }) {
  const t = useTranslations("measure");
  const m = data.measure;
  if (!m?.basis || !canMeasure(m.basis)) return null;
  const open = m.sheets.some((x) => x.status === "sent");
  const missing = measurableTypes(m.basis, m.sheets).length > 0 || m.sheets.some((x) => x.status === "draft" || x.status === "objected");
  if (!open && !missing) return null;
  return (
    <p className="rounded-xl bg-warning-soft px-3 py-2 text-[12px]">
      {open ? t("finalSheetOpen") : t("finalNotMeasured")}{" "}
      <a href="#measurements" className="font-bold text-primary underline">
        {t("title")}
      </a>
    </p>
  );
}

/**
 * The service's stages changed after this contract was accepted (owner, Dec 2026): a project keeps
 * the stages copied at acceptance; while nothing has started it can take the new list.
 */
export function StageSyncCard({
  contractId,
  sync,
  canManage,
  resync,
}: {
  contractId: string;
  sync: ProjectDetail["stageSync"] | null;
  canManage: boolean;
  resync?: (i: { contract_id: string }) => Promise<ActionResult<{ count: number }>>;
}) {
  const t = useTranslations("projects");
  const tc = useTranslations("common");
  const { run, pending } = useActionRunner();
  const [confirm, setConfirm] = React.useState(false);
  const sep = useListSep();
  if (!sync?.differs) return null;
  const canUpdate = canManage && !sync.started;
  const lost = sync.lost_payments ?? [];
  // the client's open remarks on stages the new list doesn't have: answered first (else they'd lose their stage)
  const openNotes = sync.open_notes ?? [];
  return (
    // once work started there's nothing to do: a quiet note, not a warning
    <div data-testid="stage-sync" className={cn("grid gap-2 rounded-2xl px-4 py-3 text-[13px]", sync.started ? "bg-surface-sunken text-muted-foreground" : "bg-warning-soft")}>
      <p className="font-bold">{t("stageSyncTitle")}</p>
      <p>{sync.started ? t("stageSyncStarted") : canUpdate ? t("stageSyncBody") : t("stageSyncNoAccess")}</p>
      {canUpdate && (
        <>
          <ol className="list-inside list-decimal text-muted-foreground">
            {sync.template.map((name, i) => (
              <li key={i}>{name}</li>
            ))}
          </ol>
          {lost.length > 0 && (
            <p data-testid="stage-sync-lost" className="font-bold">
              {t("stageSyncLost", { payments: lost.map((p) => `«${p.label}»`).join(sep) })}
            </p>
          )}
          {openNotes.length > 0 ? (
            <p data-testid="stage-sync-notes" className="font-bold">
              {t("stageSyncNotes", { stages: openNotes.map((n) => `«${n}»`).join(sep) })}
            </p>
          ) : (
            <div>
              <Button size="sm" variant="secondary" data-testid="stage-sync-button" onClick={() => setConfirm(true)}>
                <ClipboardList /> {t("stageSyncButton")}
              </Button>
            </div>
          )}
          <Dialog open={confirm} onOpenChange={setConfirm}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("stageSyncButton")}</DialogTitle>
                <DialogDescription>{t("stageSyncConfirm")}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setConfirm(false)}>
                  {tc("cancel")}
                </Button>
                <Button
                  loading={pending}
                  onClick={() => run(resync && (() => resync({ contract_id: contractId })), { onSuccess: () => setConfirm(false) })}
                >
                  {t("stageSyncDo")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

function StageCard({ stage: s, open, onToggle, data, actions, line = false, folded = false }: {
  stage: StageView; open: boolean; onToggle: () => void; data: ProjectDetail; actions?: ProjectActions; line?: boolean;
  /** the project file: the stage worked on starts closed, its form opens on «تحديث المرحلة» (Sara, Dec 2026) */
  folded?: boolean;
}) {
  const tw = useTranslations("wa");
  const t = useTranslations("projects");
  const tk = useTranslations("contract");
  const te = useTranslations("errors");
  const failure = useFailureText();
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [progress, setProgress] = React.useState(s.progress);
  const [note, setNote] = React.useState("");
  // a photo is either uploaded (path) or, when there's no connection, kept on the device (blob)
  const [photos, setPhotos] = React.useState<{ key: string; path?: string; blob?: Blob; preview: string }[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [visible, setVisible] = React.useState(true);
  const [aiUsed, setAiUsed] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const camera = React.useRef<HTMLInputElement>(null);
  const library = React.useRef<HTMLInputElement>(null);
  const locked = s.status === "confirmed" || !data.canManage;
  const sentToClient = s.status === "awaiting_client";
  // «توريد فقط» (Saleh, 17 Dec 2026): one delivery & receipt — photos of the items on site, no progress, no report
  const supply = !!data.contract.supply;
  const period = tk(`period_${stagePeriod(data.contract.accepted_at)}`);
  // an earlier stage still with us: this one waits for it (never offered, said instead)
  const waitsFor = sentToClient ? null : stageWaitsFor(data.stages, s);

  /** Photos kept on the device (taken offline) are uploaded first; `missing` = some still aren't. */
  const uploadWaiting = async (): Promise<{ paths: string[]; missing: boolean }> => {
    let paths = photos.flatMap((p) => (p.path ? [p.path] : []));
    const waiting = photos.filter((p) => p.blob && !p.path);
    if (!waiting.length || !actions) return { paths, missing: false };
    if (!navigator.onLine) return { paths, missing: true };
    const up = await Promise.all(
      waiting.map(async (p) => {
        const fd = new FormData();
        fd.set("contract_id", data.contract.id);
        fd.set("file", p.blob!);
        const r = await settle(() => actions.uploadPhoto(fd));
        return r.ok && r.data ? { key: p.key, path: r.data.path } : null;
      }),
    );
    const sent = new Map(up.flatMap((u) => (u ? [[u.key, u.path] as const] : [])));
    if (sent.size) setPhotos((x) => x.map((p) => (sent.has(p.key) ? { key: p.key, preview: p.preview, path: sent.get(p.key) } : p)));
    paths = [...paths, ...sent.values()];
    return { paths, missing: sent.size < waiting.length };
  };

  const clear = () => {
    setNote("");
    setPhotos([]);
    setAiUsed(false);
  };

  /**
   * One form (owner, Dec 2026): «حفظ التحديث» saves it; «إرسال التقرير» also shows the text on the
   * client's page and tells him there's an update (no handover); «تسليم المرحلة» only at 100 %.
   */
  const save = async (send: "none" | "update" | "handover") => {
    setErr(null);
    const text = note.trim() || null;
    if (send !== "none") {
      if (actions && !navigator.onLine) return setErr(t("sendNeedsConnection"));
      const { paths, missing } = await uploadWaiting();
      if (missing) return setErr(t("sendPhotosWaiting"));
      run(actions && (() => actions.saveProgress({ stage_id: s.id, contract_id: data.contract.id, stage_name: s.name, progress: supply ? 100 : progress, note: text, photos: paths, visible: supply || visible, send, ai: aiUsed })), {
        silent: true,
        onSuccess: () => {
          clear();
          toast.success(t(supply ? "supplySent" : send === "update" ? "reportSent" : "stageSent"));
        },
      });
      return;
    }
    const draft = { contractId: data.contract.id, stageId: s.id, label: s.name, progress, note: text, visible, paths: photos.flatMap((p) => (p.path ? [p.path] : [])), blobs: photos.flatMap((p) => (p.blob ? [p.blob] : [])) };
    const keepOffline = async () => {
      await outboxAdd(draft);
      clear();
      toast(t("savedOffline"));
    };
    if (actions && (!navigator.onLine || draft.blobs.length)) return keepOffline();
    run(
      actions &&
        (() =>
          actions.saveProgress({ stage_id: s.id, contract_id: data.contract.id, stage_name: s.name, progress, note: draft.note, photos: draft.paths, visible }).catch(async (e: unknown): Promise<ActionResult> => {
            // the connection dropped while sending: keep it on the device instead of losing it
            if (!isNetworkError(e)) throw e;
            await outboxAdd(draft);
            return { ok: true };
          })),
      { onSuccess: clear },
    );
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length || !actions) return;
    setUploading(true);
    setErr(null);
    for (const f of [...files].slice(0, 12 - photos.length)) {
      const small = await shrinkImage(f, 1800);
      const local = { key: crypto.randomUUID(), preview: URL.createObjectURL(small) };
      if (!navigator.onLine) {
        setPhotos((p) => [...p, { ...local, blob: small }]);
        continue;
      }
      const fd = new FormData();
      fd.set("contract_id", data.contract.id);
      fd.set("file", small);
      try {
        const r = await actions.uploadPhoto(fd);
        if (r.ok && r.data) setPhotos((p) => [...p, { ...local, path: r.data!.path }]);
        else setErr(t("photoFailed"));
      } catch (e) {
        if (isNetworkError(e)) setPhotos((p) => [...p, { ...local, blob: small }]);
        else setErr(t("photoFailed"));
      }
    }
    setUploading(false);
  };

  return (
    <article id={folded ? "stage-current" : undefined} className={cn("rounded-3xl border bg-surface", open ? "border-primary/40" : "border-border")}>
      <button type="button" onClick={onToggle} className={cn("grid w-full gap-2 text-start", line && !open ? "min-h-12 px-4 py-2.5" : "p-5")} aria-expanded={open} data-testid={line && !open ? "stage-line" : "stage-card"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-bold">
            {s.status === "confirmed" ? <CheckCircle2 className="size-5 text-success" /> : <span className="flex size-6 items-center justify-center rounded-full bg-surface-sunken text-[12px]">{s.seq}</span>}
            {/* the supply stage is the system's own name: said in the page's language */}
            <bdi>{supply && s.name === SUPPLY_STAGE ? t("supplyStages") : s.name}</bdi>
            {s.is_final && !supply && <Badge tone="info">{t("finalStage")}</Badge>}
          </p>
          {/* taken as received (no signer) is never «أكّدها العميل» (Sara, round 2); supply has its own words */}
          <Badge tone={TONE[s.status]} data-testid="stage-status">{supply && s.status === "awaiting_client" && stageRemarked(s, data.notes) ? t("supplyStRemarkedShort") : t(`st_${s.status === "confirmed" && !s.confirmed_name ? "deemed" : s.status}${supply ? "Supply" : ""}` as "st_pending")}</Badge>
        </div>
        {!(line && !open) && !supply && <Progress value={s.status === "confirmed" ? 100 : s.progress} />}
        {supply && s.status === "pending" && <p className="text-[12px] text-muted-foreground" data-testid="supply-waiting">{t("supplyWaiting")}</p>}
        {s.status === "confirmed" && s.confirmed_at && (
          <p className="text-[12px] text-success" data-testid="stage-confirmed">
            {/* no name = taken as received when the period passed without remarks */}
            {s.confirmed_name
              ? t(supply ? "supplyReceivedBy" : "confirmedBy", { name: s.confirmed_name, date: fmt.dateTime(s.confirmed_at) })
              : t(supply ? "supplyDeemed" : "confirmedAuto", { date: fmt.dateTime(s.confirmed_at), period })}
          </p>
        )}
        {s.status === "awaiting_client" && (!s.is_final || supply) && stageRemarked(s, data.notes) && <p className="text-[12px] text-warning-foreground">{t(supply ? "supplyRemarked" : "autoStopped")}</p>}
        {deemedAt(s, data.notes, data.stages, supply) && <p className="text-[12px] text-muted-foreground" data-testid="stage-deemed-at">{t(supply ? "supplyDeemedAt" : "autoAt", { date: fmt.dateTime(deemedAt(s, data.notes, data.stages, supply)!) })}</p>}
      </button>
      {folded && !open && !locked && (
        <div className="px-5 pb-5">
          {/* outline: the clay button of the screen is the file's own next step */}
          <Button variant="secondary" onClick={onToggle} data-testid="open-stage-form">
            {t(supply ? "supplyTitle" : "addUpdate")}
          </Button>
        </div>
      )}

      {open && (
        <div className="grid gap-4 border-t border-border p-5">
          {!locked && (
            <div className="grid gap-3 rounded-2xl bg-surface-sunken/50 p-4">
              <p className="text-[14px] font-bold">{supply ? t("supplyTitle") : s.is_final ? t("finalReportTitle") : t("addUpdate")}</p>
              {!supply && <>
              <label className="grid gap-2 text-[13px]">
                <span className="flex justify-between">
                  {t("progress")} <span className="font-latin font-bold tabular-nums">{progress}%</span>
                </span>
                {/* a stage with the client is complete: its progress stays 100 % (the database refuses less) */}
                <input type="range" min={0} max={100} step={5} value={progress} disabled={sentToClient} onChange={(e) => setProgress(Number(e.target.value))} className="h-8 accent-[var(--primary)]" />
              </label>
              {/* one tap with a thumb on site: the usual steps (Sara, Dec 2026) */}
              <div className="grid grid-cols-4 gap-2" data-testid="progress-quick">
                {[25, 50, 75, 100].map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={sentToClient}
                    aria-pressed={progress === v}
                    onClick={() => setProgress(v)}
                    className={cn(
                      "min-h-11 rounded-xl border text-[14px] font-latin font-bold tabular-nums transition-colors disabled:opacity-50",
                      progress === v ? "border-foreground bg-foreground text-background" : "border-border bg-surface hover:border-primary/40",
                    )}
                  >
                    {v}%
                  </button>
                ))}
              </div>
              </>}
              {/* «توريد فقط»: what must be on site, to count before sending (Sara, round 2) */}
              {supply && <SupplyItems items={data.contract.supplyItems ?? []} hint={t("supplyCheckItems")} />}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" loading={uploading} onClick={() => camera.current?.click()}>
                  <Camera /> {t("addPhotos")}
                </Button>
                <Button type="button" variant="secondary" disabled={uploading} onClick={() => library.current?.click()}>
                  <Images /> {t("pickPhotos")}
                </Button>
                {/* the camera on the first; the photo library on the second (capture hides it on iPhone / iPad) */}
                <input ref={camera} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => addPhotos(e.target.files).then(() => { e.target.value = ""; })} />
                <input ref={library} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files).then(() => { e.target.value = ""; })} />
                {photos.map((p) => (
                  <span key={p.key} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.preview} alt="" className="size-16 rounded-xl object-cover" />
                    <button type="button" aria-label={t("removePhoto")} onClick={() => setPhotos((x) => x.filter((y) => y.key !== p.key))} className="absolute -end-1 -top-1 rounded-full bg-ink p-0.5 text-ink-foreground">
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
              {/* the whole line switches it: a finger's size (Sara, Dec 2026) */}
              {!supply && <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px]">
                <span>{t("visibleToClient")}</span>
                <Switch checked={visible} onCheckedChange={setVisible} aria-label={t("visibleToClient")} />
              </label>}
              {/* one text: the client's report when visible, an internal note otherwise (owner, Dec 2026) */}
              <Field id={`n-${s.id}`} label={supply ? t("supplyNote") : visible ? t("reportTitle") : t("internalNote")} optional={t("optional")}>
                <Textarea value={note} onChange={(e) => { setNote(e.target.value); setAiUsed(false); }} rows={supply ? 2 : 3} maxLength={1000} placeholder={visible && !supply ? t("reportPlaceholder") : undefined} />
              </Field>
              {visible && data.aiEnabled && !supply && (
                <Button
                  type="button"
                  variant="soft"
                  className="justify-self-start"
                  loading={drafting}
                  disabled={uploading || pending}
                  onClick={async () => {
                    if (!actions) return;
                    setDrafting(true);
                    setErr(null);
                    // photos kept on the device (taken offline) are uploaded first, so the draft sees them
                    const { paths, missing } = await uploadWaiting();
                    if (missing) setErr(t("aiPhotosNotSent"));
                    const r = await settle(() =>
                      actions.draftReport({
                        // the form as it is now — the report must match the progress, note and photos just entered
                        stage_id: s.id,
                        progress,
                        visible: true,
                        ...(note.trim() ? { note: note.trim() } : {}),
                        photos: paths,
                      }),
                    );
                    setDrafting(false);
                    if (r.ok && r.data) {
                      setNote(r.data.text.slice(0, 1000));
                      setAiUsed(true);
                    } else setErr((!r.ok && (r.error === "stagesChanged" ? te("stagesChanged") : failure(r.error))) || t("aiFailed"));
                  }}
                >
                  <Sparkles /> {t("aiDraft")}
                </Button>
              )}
              {err && <p className="text-[13px] text-danger">{err}</p>}
              {supply ? (
                <SupplySend
                  sent={sentToClient} pending={pending} uploading={uploading} hasPhoto={photos.length > 0} onSend={() => save("handover")} period={period}
                  whatsapp={sentToClient ? (
                    <WhatsAppButton phone={data.client.phone} label={tw("btnNotify")}
                      text={tw("supplyDelivered", { name: data.client.name, project: waProjectName(data.contract.title, data.contract.number), org: data.orgName ?? "", period, until: s.deemed_at ? tw("stageUntil", { date: fmt.dateTime(s.deemed_at) }) : "" })} />
                  ) : null}
                />
              ) : <>
              {visible && progress === 100 && waitsFor && (
                <p className="text-[13px] text-muted-foreground" data-testid="stage-waits">{t("stageWaitsFor", { stage: iso(waitsFor.name) })}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant={visible && note.trim() ? "secondary" : "primary"} loading={pending} disabled={uploading} onClick={() => save("none")}>
                  <Check /> {t("saveUpdate")}
                </Button>
                {/* a report on a stage still under way · never a handover */}
                {visible && !sentToClient && progress < 100 && (
                  <Button data-testid="send-report" variant={note.trim() ? "primary" : "secondary"} loading={pending} disabled={uploading || !note.trim()} onClick={() => save("update")}>
                    <Send /> {t("sendReport")}
                  </Button>
                )}
                {/* only a complete stage goes to the client to confirm, and only after the stages before it (owner, Dec 2026) */}
                {visible && progress === 100 && !waitsFor && (
                  <Button data-testid="send-stage" variant={note.trim() ? "primary" : "secondary"} loading={pending} disabled={uploading || !note.trim()} onClick={() => save("handover")}>
                    <Send /> {sentToClient ? t("resend") : s.is_final ? t("sendFinal") : t("sendToClient")}
                  </Button>
                )}
                {/* a progress report from the owner's own WhatsApp too (automatic messages may be off) */}
                {!sentToClient && s.report_sent_at && (
                  <WhatsAppButton phone={data.client.phone} label={tw("btnNotify")} text={tw("stageUpdate", { name: data.client.name, stage: s.name, project: waProjectName(data.contract.title, data.contract.number), org: data.orgName ?? "" })} />
                )}
                {sentToClient && (
                  <WhatsAppButton
                    phone={data.client.phone}
                    label={tw("btnNotify")}
                    text={
                      // the notice states the remark period (the final handover needs his signature instead)
                      s.is_final
                        ? tw("stageFinal", { name: data.client.name, stage: s.name, project: waProjectName(data.contract.title, data.contract.number), org: data.orgName ?? "" })
                        : tw("stage", { name: data.client.name, stage: s.name, project: waProjectName(data.contract.title, data.contract.number), org: data.orgName ?? "", period: tk(`period_${stagePeriod(data.contract.accepted_at)}`), until: s.deemed_at ? tw("stageUntil", { date: fmt.dateTime(s.deemed_at) }) : "" })
                    }
                  />
                )}
              </div>
              {/* held back by an earlier stage: «تُسلَّم بعد …» says it, no handover hint (Sara, Dec 2026) */}
              {!(visible && progress === 100 && waitsFor) && <p className="text-[12px] text-muted-foreground">
                {!visible
                  ? t("internalHint")
                  : progress < 100 && !sentToClient
                    ? t("reportHint")
                    : s.is_final
                      ? t(data.contract.warranty_months > 0 ? "finalHint" : "finalHintNoWarranty")
                      : t("sendHint", { period: tk(`period_${stagePeriod(data.contract.accepted_at)}`) })}
              </p>}
              {s.is_final && progress === 100 && <FinalMeasureWarning data={data} />}
              </>}
            </div>
          )}
          {/* under the form (a stage the viewer can update) what came before folds away: the form stays one screen (Sara, Dec 2026) */}
          <Fold folded={!locked} title={t("stageHistory")} count={(s.report ? 1 : 0) + s.updates.length} testId="stage-history">
          {/* what the client reads on his page now */}
          {!locked && s.report && (
            <div className="grid gap-1 rounded-2xl border border-border p-4">
              <p className="text-[12px] text-muted-foreground">{t("lastReport")}</p>
              <p className="whitespace-pre-line text-[14px] leading-7">{s.report}</p>
            </div>
          )}
          {locked && s.report && <p className="whitespace-pre-line rounded-2xl bg-surface-sunken/60 p-4 text-[14px] leading-7">{s.report}</p>}

          {/* history */}
          {s.updates.length > 0 && (
            <ul className="grid gap-3">
              {s.updates.map((u) => (
                <li key={u.id} className="grid gap-2 border-s-2 border-border ps-3 text-[13px]">
                  <p className="text-muted-foreground">
                    {fmt.dateTime(u.created_at)} · <span className="font-latin font-bold tabular-nums">{u.progress}%</span>
                    {!u.visible && ` · ${t("internal")}`}
                  </p>
                  {u.note && <p>{u.note}</p>}
                  {u.photos.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {u.photos.map((p) =>
                        p.url ? (
                          <a key={p.path} href={p.url} target="_blank" rel="noopener noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt="" className="size-20 rounded-xl object-cover" />
                          </a>
                        ) : null,
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          </Fold>
        </div>
      )}
    </article>
  );
}

/** A supply-only order's one button: record the delivery with its photos and send it to the client. */
function SupplySend({ sent, pending, uploading, hasPhoto, onSend, period, whatsapp }: {
  sent: boolean; pending: boolean; uploading: boolean; hasPhoto: boolean; onSend: () => void; period: string; whatsapp: React.ReactNode;
}) {
  const t = useTranslations("projects");
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button data-testid="send-supply" variant={hasPhoto ? "primary" : "secondary"} loading={pending} disabled={uploading || !hasPhoto} onClick={onSend}>
          <Send /> {t(sent ? "resendSupply" : "sendSupply")}
        </Button>
        {whatsapp}
      </div>
      <p className="text-[12px] text-muted-foreground" data-testid="supply-hint">{hasPhoto ? t("supplyHint", { period }) : t("supplyPhotoFirst")}</p>
    </>
  );
}

function NoteCard({ note: n, stages, canManage, update }: { note: ProjectDetail["notes"][number]; stages: StageView[]; canManage: boolean; update?: (i: Record<string, unknown>) => Promise<ActionResult> }) {
  const t = useTranslations("projects");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [reply, setReply] = React.useState(n.reply ?? "");
  const stage = stages.find((s) => s.id === n.stage_id);
  return (
    <div className={cn("grid gap-2 rounded-2xl p-3 text-[13px]", n.status === "new" ? "bg-warning-soft/70" : "bg-surface-sunken/60")}>
      <p className="text-[12px] text-muted-foreground">
        {fmt.dateTime(n.created_at)}
        {stage && ` · ${iso(stage.name)}`}
      </p>
      <p className="whitespace-pre-line">{n.body}</p>
      {n.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {n.photos.map((p) =>
            p.url ? (
              <a key={p.path} href={p.url} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" className="size-16 rounded-xl object-cover" />
              </a>
            ) : null,
          )}
        </div>
      )}
      {canManage && n.status !== "resolved" ? (
        <>
          <Textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} placeholder={t("replyPlaceholder")} />
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" loading={pending} onClick={() => run(update && (() => update({ id: n.id, status: "resolved", reply: reply.trim() || null })))}>
              <Check /> {t("resolve")}
            </Button>
            {n.status === "new" && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(update && (() => update({ id: n.id, status: "seen", reply: reply.trim() || null })))}>
                {t("markSeen")}
              </Button>
            )}
          </div>
        </>
      ) : (
        n.reply && <p className="rounded-xl bg-surface px-3 py-2">↳ {n.reply}</p>
      )}
    </div>
  );
}

/** The project's cost card: opens the costs page only for those who may (costs.view + purchases.view). */
function CostCard({ href, children }: { href: string | null; children: React.ReactNode }) {
  const cls = "grid gap-1 rounded-3xl border border-border bg-surface p-5 text-[13px]";
  return href ? (
    <Link href={href} className={cn(cls, "hover:border-primary/40")}>
      {children}
    </Link>
  ) : (
    <section className={cls}>{children}</section>
  );
}

/** «موقع هذا المشروع»: a pin of its own (a client with two villas); clearing goes back to the client's site. */
function ProjectSiteDialog({
  initial,
  clientSite,
  onClose,
  save,
  readLink,
}: {
  initial: LatLng | null;
  clientSite: LatLng | null;
  onClose: () => void;
  save?: (p: LatLng | null) => Promise<ActionResult>;
  readLink?: (i: { url: string }) => Promise<ActionResult<LatLng | null>>;
}) {
  const tm = useTranslations("maps");
  const tc = useTranslations("common");
  const { run, pending } = useActionRunner();
  const [pin, setPin] = React.useState<LatLng | null>(initial ?? clientSite);
  const [link, setLink] = React.useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && !pending && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{tm("projectSiteTitle")}</DialogTitle>
          <DialogDescription>{tm("projectSiteHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-3">
          <SitePinField id="ps-site" value={pin} onChange={setPin} link={link} onLinkChange={setLink} readLink={readLink} />
        </DialogBody>
        <DialogFooter>
          <Button loading={pending} disabled={!pin} onClick={() => run(save && (() => save(pin)), { onSuccess: onClose })}>
            {tc("save")}
          </Button>
          {initial && (
            <Button variant="secondary" disabled={pending} onClick={() => run(save && (() => save(null)), { onSuccess: onClose })}>
              {tm("useClientSite")}
            </Button>
          )}
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {tc("cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
