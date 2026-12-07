import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BrandStyle } from "@/components/brand-style";
import { ClientPageView } from "@/components/portal/client-page";
import { PortalSeen } from "@/components/portal/portal-seen";
import { loadClientPage } from "@/lib/client-page";

// Private link: never indexed, never leaked to other sites through the Referer header.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** The client's own page: every project of his, each opening its own client page with the same link. */
export default async function ClientPage({ params }: { params: Promise<{ number: string; token: string }> }) {
  const { number, token } = await params;
  const t = await getTranslations("portal");
  const { data, logoUrl, limited, unavailable } = await loadClientPage(decodeURIComponent(number), token);
  if (!data) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background p-6">
        <div className="max-w-sm text-center">
          <p className="text-[20px] font-bold">{limited ? t("limitedTitle") : unavailable ? t("unavailableTitle") : t("invalidTitle")}</p>
          <p className="mt-2 text-[14px] text-muted-foreground">{limited ? t("limitedBody") : unavailable ? t("unavailableBody") : t("invalidBody")}</p>
        </div>
      </main>
    );
  }
  return (
    <>
      <BrandStyle primary={data.org.brand.primary} accent={data.org.brand.accent} />
      <ClientPageView data={data} logoUrl={logoUrl} token={token} />
      <PortalSeen number={data.client.number} token={token} path="/api/client-page/seen" />
    </>
  );
}
