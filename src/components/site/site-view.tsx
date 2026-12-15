import * as React from "react";
import { Rights } from "@/components/rights";
import { StandaloneHome } from "@/components/site/standalone-home";
import { BrickWall, CalendarCheck, Palette, Sparkles, FileSignature, Grid3x3, Hammer, LayoutDashboard, LayoutPanelTop, LogIn, MessageCircle, PaintRoller, Ruler, ShieldCheck, Smartphone, Wallet, Warehouse } from "lucide-react";
import Link from "next/link";
import { SiteMotion } from "./site-motion";
import { SiteLanguage } from "./site-language";
import { useLocale, useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand-logo";
import { RequestForm } from "@/components/site/request-form";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";
import type { BookingConfig, ServiceRequestInput, SiteCompany, SiteService } from "@/lib/site";

const ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  gypsum: LayoutPanelTop,
  "interior-paint": PaintRoller,
  "exterior-paint": Warehouse,
  plaster: BrickWall,
  tiling: Grid3x3,
};
const KNOWN = new Set(Object.keys(ICONS));

/** The «last coat» drawn: layers of a wall, the top one in clay. Decoration only. */
function Layers() {
  const layers = ["bg-sand/25", "bg-sand/40", "bg-sand/60", "bg-sand/80"];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-[26rem] max-lg:hidden">
      <div className="relative grid gap-2.5">
        {layers.map((c, i) => (
          <div key={c} className={`h-12 rounded-2xl ${c}`} style={{ marginInlineStart: `${(3 - i) * 1.25}rem` }} />
        ))}
        <div className="relative h-16 rounded-2xl bg-clay shadow-[0_20px_40px_-12px_rgb(181_101_62/0.6)]">
          <span className="absolute inset-y-0 end-5 my-auto h-1.5 w-16 rounded-full bg-gypsum/70" />
        </div>
      </div>
    </div>
  );
}

/**
 * The public site at lastcoat.sa (owner, Nov 2026): a short, confident page that leads to one
 * thing — booking a survey. Every promise is something the system really does (written quote,
 * contract, client page, warranty); no invented figures or photos.
 */
export function SiteView({
  name,
  logoUrl,
  services,
  booking,
  whatsappHref,
  followHref,
  onSubmit,
  onCityCenter,
  onLanguage,
  company = null,
  base = "",
  signedIn = false,
}: {
  /** «English / العربية» in the header (the same language cookie as the system) */
  onLanguage?: (input: { locale: "ar" | "en" }) => Promise<ActionResult>;
  /** footer: legal name, unified number and VAT number (only when set) */
  company?: SiteCompany | null;
  onCityCenter?: (input: { name: string }) => Promise<ActionResult<{ lat: number; lng: number } | null>>;
  name: string;
  logoUrl: string | null;
  services: SiteService[];
  booking: BookingConfig;
  /** «تواصل واتساب»: the company's WhatsApp with a greeting (null = no number set) */
  whatsappHref: string | null;
  /** «تابع مشروعك»: the company's WhatsApp asking for the project link */
  followHref: string | null;
  onSubmit?: (input: ServiceRequestInput) => Promise<ActionResult<{ number: string }>>;
  /** /dev/preview prefix for links */
  base?: string;
  /** a member of the company is signed in: «لوحة التحكم» instead of «دخول الموظفين» */
  signedIn?: boolean;
}) {
  const t = useTranslations("site");
  const locale = useLocale();
  // no service shown on the site (Settings → Company): no booking, WhatsApp instead
  const canBook = services.length > 0;
  // the «something else?» card closes the grid's last row, whatever number of services is shown
  const cards = services.length + 1;
  const otherSpan = [cards % 2 === 1 ? "sm:col-span-2" : "", cards % 3 === 1 ? "lg:col-span-3" : cards % 3 === 2 ? "lg:col-span-2" : "lg:col-span-1"].join(" ");
  const bookHref = canBook ? "#book" : (whatsappHref ?? "#top");
  const year = new Date().getFullYear();
  const logo = (tone: "light" | "dark", fit: string) =>
    logoUrl ? (
      <BrandLogo src={logoUrl} label={name} className={tone === "dark" ? "text-gypsum" : "text-basalt dark:text-gypsum"} fit={fit} />
    ) : (
      <span className={tone === "dark" ? "font-latin text-xl font-extrabold tracking-[0.2em] text-gypsum" : "font-latin text-lg font-extrabold tracking-[0.2em]"}>{name}</span>
    );
  const proofs = [
    { icon: Palette, key: "proof1" },
    { icon: Wallet, key: "proof2" },
    { icon: Smartphone, key: "proof3" },
    { icon: ShieldCheck, key: "proof4" },
  ] as const;
  const whys = [
    { icon: Palette, key: "why1" },
    { icon: Sparkles, key: "why2" },
    { icon: CalendarCheck, key: "why3" },
    { icon: ShieldCheck, key: "why4" },
  ] as const;
  const steps = [
    { icon: CalendarCheck, key: "step1" },
    { icon: Ruler, key: "step2" },
    { icon: FileSignature, key: "step3" },
    { icon: Hammer, key: "step4" },
  ] as const;

  return (
    <div className="min-h-dvh bg-background pb-[calc(var(--site-bar,5rem)+1rem)] text-foreground md:pb-0">
      {signedIn && <StandaloneHome href={`${base}/dashboard`} />}
      {/* Top bar */}
      <header data-site-header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <a href="#top" className="flex items-center" aria-label={name}>
            {logo("light", "h-auto w-[min(140px,36vw)] max-h-7")}
          </a>
          <nav aria-label={t("navLabel")} className="hidden items-center gap-7 text-[14px] font-semibold text-muted-foreground md:flex">
            <a href="#services" className="hover:text-foreground">{t("navServices")}</a>
            <a href="#how" className="hover:text-foreground">{t("navHow")}</a>
            {followHref && (
              <a href={followHref} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">
                {t("ctaFollow")}
              </a>
            )}
          </nav>
          <div className="flex items-center gap-1">
            {onLanguage && <SiteLanguage onSwitch={onLanguage} />}
            <Button asChild variant="ghost" size="sm">
              {/* the address itself is always the site: a signed-in member goes to his dashboard (Saleh, Dec 2026) */}
              <Link href={`${base}${signedIn ? "/dashboard" : "/login"}`} data-testid="site-staff">
                {signedIn ? <LayoutDashboard /> : <LogIn />} <span className="max-sm:sr-only">{t(signedIn ? "dashboard" : "staffLogin")}</span>
              </Link>
            </Button>
            <Button asChild size="sm" className="max-md:hidden">
              <a href={bookHref}>{t("ctaBook")}</a>
            </Button>
          </div>
        </div>
      </header>

      <SiteMotion />
      <main id="top">
        {/* Hero */}
        <section data-stack className="relative flex min-h-[calc(100svh-var(--site-header,57px))] max-md:min-h-[calc(100svh-var(--site-header,57px)-var(--site-bar,5rem))] flex-col overflow-hidden bg-ink text-ink-foreground">
          <span aria-hidden className="absolute end-0 top-0 size-20 bg-clay [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)] sm:size-28" />
          <div className="mx-auto grid w-full max-w-6xl flex-1 content-center items-center gap-12 px-4 pt-8 pb-6 sm:px-6 sm:pt-20 sm:pb-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:pt-24 lg:pb-24">
            <div>
              <h1 data-reveal style={{ "--reveal-i": 0 } as React.CSSProperties} className="text-[clamp(1.6rem,5.2vw,3.25rem)] leading-[1.25] font-extrabold text-balance text-gypsum">
                {t("heroTitle1")}
                <span className="mt-1 block text-clay">{t("heroTitle2")}</span>
              </h1>
              <p data-reveal style={{ "--reveal-i": 1 } as React.CSSProperties} className="mt-3 max-w-xl text-[clamp(0.95rem,2.3vw,1.25rem)] sm:mt-6 leading-relaxed text-ink-muted">{t("heroBody")}</p>
              <div data-reveal style={{ "--reveal-i": 2 } as React.CSSProperties} className="mt-5 flex flex-col gap-2.5 sm:mt-9 sm:flex-row sm:gap-3">
                <Button asChild size="lg" className="sm:min-h-14 sm:px-7 sm:text-base">
                  <a href={bookHref}>
                    <CalendarCheck /> {t("ctaBook")}
                  </a>
                </Button>
                {whatsappHref && (
                  <Button asChild size="lg" variant="secondary" className="sm:min-h-14 sm:px-7 sm:text-base border-gypsum/20 bg-transparent text-gypsum hover:bg-gypsum/10">
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
                      <MessageCircle /> {t("whatsapp")}
                    </a>
                  </Button>
                )}
              </div>
            </div>
            <Layers />
          </div>
          {/* proof strip */}
          <div className="border-t border-gypsum/10">
            <ul className="mx-auto grid max-w-6xl grid-cols-2 gap-x-3 gap-y-3 px-4 py-4 sm:gap-x-6 sm:gap-y-5 sm:px-6 sm:py-7 lg:grid-cols-4">
              {proofs.map(({ icon: Icon, key }) => (
                <li key={key} className="flex items-center gap-1.5 text-[12px] leading-snug font-semibold text-gypsum min-[360px]:whitespace-nowrap min-[400px]:text-[13px] sm:gap-3 sm:text-[14px] sm:whitespace-normal">
                  <Icon className="size-4 shrink-0 text-clay sm:size-5" />
                  <span>{t(key)}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Why us · what a Saudi homeowner weighs before he lets anyone into his house */}
        <section data-stack data-layer className="flex min-h-[calc(100svh-var(--site-header,57px))] max-md:min-h-[calc(100svh-var(--site-header,57px)-var(--site-bar,5rem))] flex-col justify-center bg-background py-14 sm:py-24">
          <div data-reveal className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <p className="text-[13px] font-bold tracking-wide text-primary">{t("whyEyebrow", { name })}</p>
            <h2 className="mt-3 max-w-2xl text-[clamp(1.45rem,4.5vw,2.75rem)] leading-tight font-extrabold text-balance">{t("whyTitle")}</h2>
            <ul className="mt-7 grid gap-3 sm:mt-12 sm:grid-cols-2 sm:gap-4">
              {whys.map(({ icon: Icon, key }, i) => (
                <li key={key} data-reveal style={{ "--reveal-i": i } as React.CSSProperties} className={`flex gap-4 rounded-3xl p-5 ring-1 sm:gap-5 sm:rounded-[1.75rem] sm:p-7 ring-border ${i === 0 ? "bg-ink text-gypsum ring-0" : "bg-surface"}`}>
                  <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl sm:size-12 sm:rounded-2xl ${i === 0 ? "bg-clay text-gypsum" : "bg-primary-soft text-primary"}`}>
                    <Icon className="size-5 sm:size-6" strokeWidth={1.75} />
                  </span>
                  <div>
                    <h3 className="text-[16px] font-extrabold text-balance sm:text-[19px]">{t(`${key}Title`)}</h3>
                    <p className={`mt-1.5 text-[14px] leading-relaxed sm:mt-2 sm:text-[15px] ${i === 0 ? "text-ink-muted" : "text-muted-foreground"}`}>{t(`${key}Body`)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Services */}
        <span id="services" aria-hidden className="block scroll-mt-[var(--site-header,57px)]" />
        <section data-section="services" data-stack data-layer className="flex min-h-[calc(100svh-var(--site-header,57px))] max-md:min-h-[calc(100svh-var(--site-header,57px)-var(--site-bar,5rem))] flex-col justify-center bg-[color-mix(in_oklab,var(--surface-2)_60%,var(--background))] py-14 sm:py-24">
          <div data-reveal className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <p className="text-[13px] font-bold tracking-wide text-primary">{t("servicesEyebrow")}</p>
            <h2 className="mt-3 max-w-xl text-[clamp(1.45rem,4.5vw,2.75rem)] leading-tight font-extrabold text-balance">{t("servicesTitle")}</h2>
            <ul className="mt-7 grid gap-3 sm:mt-12 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
              {services.map((s, i) => {
                const Icon = ICONS[s.code] ?? PaintRoller;
                return (
                  <li key={s.code} data-reveal style={{ "--reveal-i": i } as React.CSSProperties} className={`group relative overflow-hidden rounded-3xl p-5 ring-1 ring-border transition-shadow sm:rounded-[1.75rem] sm:p-7 hover:shadow-lg ${i === 0 ? "bg-ink text-ink-foreground ring-0" : "bg-surface"}`}>
                    <span className={`flex size-10 items-center justify-center rounded-xl sm:size-12 sm:rounded-2xl ${i === 0 ? "bg-clay text-gypsum" : "bg-primary-soft text-primary"}`}>
                      <Icon className="size-5 sm:size-6" strokeWidth={1.75} />
                    </span>
                    <h3 className={`mt-4 text-[17px] font-extrabold sm:mt-6 sm:text-[20px] ${i === 0 ? "text-gypsum" : ""}`}>{locale === "en" && s.name_en ? s.name_en : s.name_ar}</h3>
                    {KNOWN.has(s.code) && <p className={`mt-1.5 text-[14px] leading-relaxed sm:mt-2 sm:text-[15px] ${i === 0 ? "text-ink-muted" : "text-muted-foreground"}`}>{t(`svc_${s.code.replace("-", "_")}`)}</p>}
                  </li>
                );
              })}
              <li className={`flex flex-col justify-between gap-4 rounded-3xl border-2 border-dashed border-border-strong p-5 sm:rounded-[1.75rem] sm:p-7 ${otherSpan}`}>
                <div>
                  <h3 className="text-[17px] font-extrabold sm:text-[20px]">{t("svcOtherTitle")}</h3>
                  <p className="mt-1.5 text-[14px] leading-relaxed sm:mt-2 sm:text-[15px] text-muted-foreground">{t("svcOtherBody")}</p>
                </div>
                {whatsappHref && (
                  <Button asChild variant="secondary" className="self-start">
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
                      <MessageCircle /> {t("whatsapp")}
                    </a>
                  </Button>
                )}
              </li>
            </ul>
          </div>
        </section>

        {/* Booking */}
        <section id="book" data-layer className="scroll-mt-[var(--site-header,57px)] bg-[color-mix(in_oklab,var(--sand)_30%,var(--background))] py-14 sm:py-24 dark:bg-surface-2">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
            <div className="lg:sticky lg:top-24 lg:self-start">
              <p className="text-[13px] font-bold tracking-wide text-primary">{t("bookEyebrow")}</p>
              <h2 className="mt-3 text-[clamp(1.45rem,4.5vw,2.75rem)] leading-tight font-extrabold text-balance">{t("bookTitle")}</h2>
              <p className="mt-4 text-[16px] leading-relaxed text-muted-foreground">{t("bookBody")}</p>
              <ul className="mt-8 grid gap-3 text-[15px]">
                {(["bookPoint1", "bookPoint2", "bookPoint3"] as const).map((k) => (
                  <li key={k} className="flex items-start gap-3">
                    <span className="mt-2 size-2 shrink-0 rounded-full bg-clay" />
                    {t(k)}
                  </li>
                ))}
              </ul>
            </div>
            {canBook ? (
              <RequestForm services={services} booking={booking} whatsappHref={whatsappHref} onSubmit={onSubmit} onCityCenter={onCityCenter} />
            ) : (
              <div className="flex flex-col items-start gap-5 rounded-[2rem] bg-surface p-8 ring-1 ring-border">
                <p className="text-[16px] leading-relaxed">{t("bookByWhatsapp")}</p>
                {whatsappHref && (
                  <Button asChild size="lg">
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
                      <MessageCircle /> {t("whatsapp")}
                    </a>
                  </Button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* How we work */}
        <section id="how" className="scroll-mt-20 bg-background py-14 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-[clamp(1.45rem,4.5vw,2.75rem)] leading-tight font-extrabold">{t("howTitle")}</h2>
            <ol className="mt-7 grid gap-6 sm:mt-12 sm:grid-cols-2 sm:gap-8 lg:grid-cols-4 lg:gap-6">
              {steps.map(({ icon: Icon, key }, i) => (
                <li key={key} data-reveal style={{ "--reveal-i": i } as React.CSSProperties} className="relative">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-full bg-ink text-gypsum sm:size-12">
                      <Icon className="size-5" />
                    </span>
                    <span aria-hidden className="h-px flex-1 bg-border-strong max-lg:hidden" style={{ visibility: i === steps.length - 1 ? "hidden" : undefined }} />
                  </div>
                  <h3 className="mt-3 text-[16px] font-extrabold sm:mt-5 sm:text-[18px]">{t(`${key}Title`)}</h3>
                  <p className="mt-1.5 text-[14px] leading-relaxed sm:mt-2 sm:text-[15px] text-muted-foreground">{t(`${key}Body`)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Final call */}
        <section className="bg-background px-4 pb-14 sm:px-6 sm:pb-24">
          <div data-reveal className="relative isolate mx-auto max-w-6xl overflow-hidden rounded-3xl bg-clay px-5 py-9 text-center sm:rounded-[2rem] sm:px-12 sm:py-16">
            <span aria-hidden className="absolute start-0 bottom-0 -z-10 size-14 sm:size-24 bg-basalt/15 [clip-path:polygon(0_100%,100%_100%,0_0)] rtl:[clip-path:polygon(100%_100%,0_100%,100%_0)]" />
            <h2 className="mx-auto max-w-2xl text-[clamp(1.4rem,4.5vw,2.6rem)] leading-tight font-extrabold text-balance text-gypsum">{t("finalTitle")}</h2>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Button asChild size="lg" className="sm:min-h-14 sm:px-7 sm:text-base bg-basalt text-gypsum hover:bg-basalt/90">
                <a href={bookHref}>
                  <CalendarCheck /> {t("ctaBook")}
                </a>
              </Button>
              {followHref && (
                <Button asChild size="lg" variant="secondary" className="sm:min-h-14 sm:px-7 sm:text-base border-gypsum/40 bg-transparent text-gypsum hover:bg-gypsum/10">
                  <a href={followHref} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> {t("ctaFollow")}
                  </a>
                </Button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-ink text-ink-foreground">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-4 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {logo("dark", "h-auto w-[min(160px,45vw)] max-h-8")}
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-[14px] font-semibold">
            {whatsappHref && (
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="text-gypsum hover:underline">
                {t("whatsapp")}
              </a>
            )}
            {followHref && (
              <a href={followHref} target="_blank" rel="noopener noreferrer" className="text-gypsum hover:underline">
                {t("ctaFollow")}
              </a>
            )}
            <Link href={`${base}${signedIn ? "/dashboard" : "/login"}`} className="text-gypsum hover:underline">
              {t(signedIn ? "dashboard" : "staffLogin")}
            </Link>
          </div>
        </div>
        {company && (
          <div className="border-t border-gypsum/10">
          <div className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-1 px-4 py-4 text-[13px] text-gypsum/80 sm:px-6" data-testid="site-company">
            <bdi lang="ar" className="font-semibold text-gypsum">{company.name}</bdi>
            {company.nameEn && (
              <bdi dir="ltr" lang="en" className="font-latin font-semibold text-gypsum">
                {company.nameEn}
              </bdi>
            )}
            {company.cr && (
              <span>
                {t("companyCr")}: <bdi dir="ltr">{company.cr}</bdi>
              </span>
            )}
            {company.vat && (
              <span>
                {t("companyVat")}: <bdi dir="ltr">{company.vat}</bdi>
              </span>
            )}
          </div>
          </div>
        )}
        <Rights year={year} className="border-t border-gypsum/10 px-4 py-4 text-ink-muted" />
      </footer>

      {/* phones: booking always one tap away */}
      <div data-site-bar className="fixed inset-x-0 bottom-0 z-40 print:hidden border-t border-border/70 bg-background/95 p-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] backdrop-blur md:hidden">
        <div className="flex gap-2">
          <Button asChild size="lg" className="flex-1">
            <a href={bookHref}>
              <CalendarCheck /> {t("ctaBook")}
            </a>
          </Button>
          {whatsappHref && (
            <Button asChild size="lg" variant="secondary" aria-label={t("whatsapp")}>
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
                <MessageCircle />
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
