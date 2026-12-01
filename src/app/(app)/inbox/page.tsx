import { getTranslations } from "next-intl/server";
import { InboxView } from "@/components/inbox/inbox-view";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadInbox } from "@/lib/data/inbox";
import { markThreadRead, replyWhatsApp } from "./actions";

export async function generateMetadata() {
  const t = await getTranslations("inbox");
  return { title: t("title") };
}

/** «الرسائل»: clients' WhatsApp messages to the company's number (inbox.manage). `?t=` = the open conversation. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const session = await requirePermission("inbox.manage");
  const [{ t: picked }, t] = await Promise.all([searchParams, getTranslations("inbox")]);
  const data = await loadInbox(session, typeof picked === "string" ? picked : null);
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <InboxView data={data} onReply={replyWhatsApp} onMarkRead={markThreadRead} />
    </div>
  );
}
