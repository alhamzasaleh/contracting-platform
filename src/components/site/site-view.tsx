import { ArrowLeft, ClipboardCheck, FileSignature, Hammer, LogIn, MessageCircle, Ruler, ShieldCheck, Smartphone, Wallet } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand-logo";
import { RequestForm } from "@/components/site/request-form";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";
import type { ServiceRequestInput, SiteService } from "@/lib/site";

const KNOWN = new Set(["gypsum", "interior-paint", "exterior-paint", "plaster", "tiling"]);

/**
 * The public site at lastcoat.sa (owner, Nov 2026): who we are, our services, how we work,
 * «طلب خدمة» with a suggested survey day, «تابع مشروعك» over WhatsApp and «دخول الموظفين».
 * Pure view (props only) so /dev/preview can render it. No figures or claims we can't back:
 * every promise here is something the system really does (client page, written contract,
 * warranty in the contract, measured quantities).
 */
export function SiteView({
  name,
  logoUrl,
  services,
  whatsappHref,
  followHref,
  onSubmit,
  base = "",
}: {
  /** /dev/preview prefix for links */
  base?: string;
  name: string;
  logoUrl: string | null;
  services: SiteService[];
  /** «تواصل واتساب»: the company's WhatsApp with a greeting (null = no number set) */
  whatsappHref: string | null;
  /** «تابع مشروعك»: the company's WhatsApp asking for the project link */
  followHref: string | null;
  onSubmit?: (input: ServiceRequestInput) => Promise<ActionResult<{ number: string }>>;
}) {
  const t = useTranslations("site");
  const locale = useLocale();
  const year = new Date().getFullYear();
  const Arrow = ArrowLeft;
  const logo = (tone: "light" | "dark", fit: string) =>
    logoUrl ? (
      <BrandLogo src={logoUrl} label={name} className={tone === "dark" ? "text-gypsum" : "text-basalt dark:text-gypsum"} fit={fit} />
    ) : (
      <span className={tone === "dark" ? "text-xl font-extrabold text-gypsum" : "text-lg font-extrabold"}>{name}</span>
    );

  const steps = [
    { icon: ClipboardCheck, key: "step1" },
    { icon: Ruler, key: "step2" },
    { icon: FileSignature, key: "step3" },
    { icon: Hammer, key: "step4" },
  ] as const;
  const promises = [
    { icon: Smartphone, key: "promise1" },
    { icon: FileSignature, key: "promise2" },
    { icon: Wallet, key: "promise3" },
    { icon: ShieldCheck, key: "promise4" },
  ] as const;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <a href="#top" className="flex items-center" aria-label={name}>
            {logo("light", "h-auto w-[min(150px,40vw)] max-h-8")}
          </a>
          <nav aria-label={t("navLabel")} className="hidden items-center gap-6 text-[14px] font-semibold text-muted-foreground md:flex">
            <a href="#services" className="hover:text-foreground">{t("navServices")}</a>
            <a href="#how" className="hover:text-foreground">{t("navHow")}</a>
            <a href="#request" className="hover:text-foreground">{t("navRequest")}</a>
          </nav>
          <Button asChild variant="ghost" size="sm">
            <Link href={`${base}/login`}>
              <LogIn /> {t("staffLogin")}
            </Link>
          </Button>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="relative overflow-hidden bg-ink text-ink-foreground">
          <span aria-hidden className="absolute end-0 top-0 size-16 bg-clay [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)] sm:size-24" />
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 sm:px-6 sm:py-24 lg:py-28">
            {logo("dark", "h-auto w-[min(280px,70vw)] max-h-12 sm:max-h-14")}
            <div className="max-w-3xl">
              <h1 className="text-[clamp(2rem,6vw,3.5rem)] leading-[1.15] font-extrabold text-balance text-gypsum">{t("heroTitle")}</h1>
              <p className="mt-5 max-w-2xl text-[clamp(1rem,2.2vw,1.2rem)] leading-relaxed text-ink-muted text-pretty">{t("heroBody")}</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="xl">
                <a href="#request">
                  {t("ctaRequest")} <Arrow className="ltr:rotate-180" />
                </a>
              </Button>
              {followHref && (
                <Button asChild size="xl" variant="secondary" className="border-gypsum/25 bg-transparent text-gypsum hover:bg-gypsum/10">
                  <a href={followHref} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> {t("ctaFollow")}
                  </a>
                </Button>
              )}
            </div>
          </div>
        </section>

        {/* Services */}
        <section id="services" className="scroll-mt-20 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-[clamp(1.6rem,4vw,2.25rem)] font-extrabold">{t("servicesTitle")}</h2>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">{t("servicesBody")}</p>
            <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((s) => (
                <li key={s.code} className="relative overflow-hidden rounded-3xl bg-surface p-6 shadow-sm ring-1 ring-border">
                  <span aria-hidden className="absolute end-0 top-0 size-6 bg-clay/80 [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)]" />
                  <h3 className="text-lg font-extrabold">{locale === "en" && s.name_en ? s.name_en : s.name_ar}</h3>
                  {KNOWN.has(s.code) && <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{t(`svc_${s.code.replace("-", "_")}`)}</p>}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* How we work */}
        <section id="how" className="scroll-mt-20 bg-sand/35 py-16 sm:py-20 dark:bg-surface-2">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-[clamp(1.6rem,4vw,2.25rem)] font-extrabold">{t("howTitle")}</h2>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map(({ icon: Icon, key }, i) => (
                <li key={key} className="rounded-3xl bg-surface p-6 shadow-sm ring-1 ring-border">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary">
                      <Icon className="size-5" />
                    </span>
                    <span className="font-latin text-[13px] font-bold text-subtle-foreground">0{i + 1}</span>
                  </div>
                  <h3 className="mt-4 text-[17px] font-extrabold">{t(`${key}Title`)}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{t(`${key}Body`)}</p>
                </li>
              ))}
            </ol>
            <ul className="mt-10 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {promises.map(({ icon: Icon, key }) => (
                <li key={key} className="flex items-start gap-3">
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
                  <p className="text-[15px] leading-relaxed">{t(key)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Request */}
        <section id="request" className="scroll-mt-20 py-16 sm:py-20">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 min-[1150px]:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <div>
              <h2 className="text-[clamp(1.6rem,4vw,2.25rem)] font-extrabold">{t("requestTitle")}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{t("requestBody")}</p>
              {whatsappHref && (
                <Button asChild variant="secondary" className="mt-6">
                  <a href={whatsappHref} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> {t("whatsapp")}
                  </a>
                </Button>
              )}
            </div>
            <RequestForm services={services} whatsappHref={whatsappHref} onSubmit={onSubmit} />
          </div>
        </section>
      </main>

      <footer className="bg-ink text-ink-foreground">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-6">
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
            <Link href={`${base}/login`} className="text-gypsum hover:underline">
              {t("staffLogin")}
            </Link>
          </div>
        </div>
        <p className="border-t border-gypsum/10 px-4 py-4 text-center text-[12px] text-ink-muted">{t("rights", { year, name })}</p>
      </footer>
    </div>
  );
}
