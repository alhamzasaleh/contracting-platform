import { BrandStyle } from "@/components/brand-style";
import { AppShell } from "@/components/shell/app-shell";
import { aiConfigured } from "@/lib/ai/invoice";
import { can, getSession } from "@/lib/auth/session";
import { loadInboxUnread } from "@/lib/data/inbox";
import { loadBell } from "@/lib/data/notifications";
import { orgCompactLogoUrl, orgLogoUrl } from "@/lib/org";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const inbox = can(session, "inbox.manage");
  const [logoUrl, notifications, unread] = await Promise.all([orgLogoUrl(session.organization), loadBell(session), inbox ? loadInboxUnread(session).catch(() => 0) : Promise.resolve(0)]);

  return (
    <>
      <BrandStyle primary={session.organization.brand.primary} accent={session.organization.brand.accent} />
      <AppShell
        data={{
          user: { name: session.profile.full_name, phone: session.phone },
          org: { name: session.organization.name, logoUrl, compactLogoUrl: orgCompactLogoUrl(session.organization) },
          role: session.role,
          permissions: session.permissions,
          notifications,
          inbox: inbox ? { unread } : undefined,
          assistant: can(session, "finance.view") ? { ready: aiConfigured() } : undefined,
        }}
      >
        {children}
      </AppShell>
    </>
  );
}
