"use client";
import { Languages, LogOut, Menu, MessageCircle, Monitor, Moon, Search, Settings2, Sun } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import * as React from "react";
import { toast } from "sonner";
import { updatePreferences } from "@/app/actions/preferences";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useFormatter } from "@/components/formatter-provider";
import { NotificationBell } from "@/components/notifications/bell";
import { CommandMenu } from "./command-menu";
import { BrandLogo } from "@/components/brand-logo";
import { cn } from "@/lib/utils";
import { displayPhone } from "@/lib/phone-display";
import { currentPushSubscription } from "@/lib/client/device";
import { SidebarBrand, SidebarNav } from "./sidebar";
import type { ShellData } from "./types";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

export function Topbar({ data }: { data: ShellData }) {
  const t = useTranslations();
  const router = useRouter();
  const locale = useLocale();
  const { fmt } = useFormatter();
  const { theme, setTheme } = useTheme();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const failure = useFailureText();
  const base = data.basePath ?? "";
  const preview = Boolean(data.basePath);

  const switchLocale = () =>
    startTransition(async () => {
      const r = await settle(() => updatePreferences({ locale: locale === "ar" ? "en" : "ar" }));
      if (!r.ok) return void toast.error(failure(r.error) ?? t("common.error"));
      router.refresh();
    });

  const signOut = async () => {
    // A plain <form> inside the menu is unmounted before it submits (the menu closes
    // on select), so the request is sent directly, then to /login with fresh data.
    // a shared iPad: this device stops receiving the signed-out user's notifications
    const sub = await currentPushSubscription();
    try {
      const res = await fetch("/auth/signout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub ? { endpoint: sub.endpoint } : {}),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      // still signed in (offline / refused): say so instead of pretending
      toast.error(t("user.signOutFailed"));
      return;
    }
    // the server row is gone; the browser subscription goes too, so the next person turns it on for himself
    await sub?.unsubscribe().catch(() => undefined);
    router.replace("/login");
    router.refresh();
  };

  const changeTheme = (v: string) => {
    const before = theme;
    setTheme(v);
    if (preview) return;
    // the theme applies at once; if it can't be saved, go back to the saved one and say so
    void settle(() => updatePreferences({ theme: v as "system" | "light" | "dark" })).then((r) => {
      if (r.ok) return;
      if (before) setTheme(before);
      toast.error(failure(r.error) ?? t("common.error"));
    });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-surface pt-[env(safe-area-inset-top)]">
      <div className="flex h-16 items-center gap-2 px-4 sm:px-6">
        {/* Mobile: menu + company */}
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 lg:hidden"
          onClick={() => setMenuOpen(true)}
          aria-label={t("nav.openMenu")}
        >
          <Menu className="!size-[20px]" />
        </Button>
        {/* the logo gives way when space is short (a large phone font, owner Dec 2026): it shrinks, nothing sits on it */}
        <div className="flex min-w-0 shrink items-center gap-2.5 text-foreground lg:hidden">
          {data.org.logoUrl ? (
            <BrandLogo
              src={data.org.compactLogoUrl ?? data.org.logoUrl}
              label={data.org.name}
              className={cn("min-w-[36px] shrink", data.org.compactLogoUrl ? "w-[min(72px,22vw)]" : "w-[min(120px,28vw)]")}
              fit="h-auto w-full max-h-[36px]"
            />
          ) : (
            <span className="truncate text-[15px] font-semibold">{data.org.name}</span>
          )}
        </div>

        {/* Search — on a very narrow screen (a phone zoomed by its large-text setting: 360 / 1.3 ≈ 277 px) it moves into
            the account menu, so nothing is ever drawn over the logo (owner, Dec 2026) */}
        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          className="ms-auto flex max-[359px]:hidden size-[40px] shrink-0 max-sm:pointer-coarse:size-[44px] items-center justify-center gap-2.5 rounded-lg text-sm text-subtle-foreground transition-colors hover:text-foreground sm:ms-0 sm:h-11 sm:w-full sm:max-w-sm sm:justify-start sm:rounded-full sm:border sm:border-border sm:bg-surface sm:px-4 sm:hover:border-border-strong lg:max-w-md"
          aria-label={t("nav.commandHint")}
        >
          <Search className="size-[16px] shrink-0" />
          <span className="hidden flex-1 text-start sm:inline">{t("nav.commandPlaceholder")}</span>
          <kbd className="hidden rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-latin text-[11px] text-muted-foreground sm:inline ltr-inline">
            ⌘K
          </kbd>
        </button>

        <div className="flex shrink-0 items-center gap-1 max-[359px]:ms-auto sm:ms-auto">
          {data.inbox && (
            <Tooltip content={t("nav.inbox")}>
              <Link
                href={`${base}/inbox`}
                aria-label={data.inbox.unread > 0 ? t("nav.inboxUnread", { count: data.inbox.unread }) : t("nav.inbox")}
                className="relative flex size-[40px] items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground pointer-coarse:size-[44px]"
                data-testid="topbar-inbox"
              >
                <MessageCircle className="size-[20px]" />
                {data.inbox.unread > 0 && (
                  <span className="absolute -top-0.5 -end-0.5 flex min-w-[20px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-[20px] text-primary-foreground">
                    {fmt.number(Math.min(data.inbox.unread, 99))}
                  </span>
                )}
              </Link>
            </Tooltip>
          )}
          {data.notifications && <NotificationBell data={data.notifications} base={base} preview={preview} />}
          {/* on a phone the language moves into the account menu (room for the logo) */}
          <Tooltip content={t("nav.switchLanguage")}>
            <Button variant="ghost" size="icon" className="max-sm:hidden" onClick={switchLocale} loading={pending} aria-label={t("nav.switchLanguage")}>
              {!pending && <Languages />}
            </Button>
          </Tooltip>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="ms-1 flex items-center gap-2.5 rounded-full p-0.5 pointer-coarse:p-1 transition-shadow hover:ring-4 hover:ring-primary-soft focus-visible:outline-2"
                aria-label={t("user.profile")}
              >
                <Avatar name={data.user.name} className="size-[36px] text-[13px]" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <div className="flex items-center gap-3 px-2.5 py-2">
                <Avatar name={data.user.name} className="size-10" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{data.user.name ?? "—"}</p>
                  {data.user.phone && (
                    <p className="ltr-inline text-xs text-muted-foreground">{fmt.digits(displayPhone(data.user.phone) ?? "")}</p>
                  )}
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t("settings.theme")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={theme} onValueChange={changeTheme}>
                <DropdownMenuRadioItem value="system">
                  <Monitor /> {t("settings.themeSystem")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="light">
                  <Sun /> {t("settings.themeLight")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">
                  <Moon /> {t("settings.themeDark")}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="min-[360px]:hidden" onSelect={() => setCmdOpen(true)}>
                <Search /> {t("nav.commandPlaceholder")}
              </DropdownMenuItem>
              <DropdownMenuItem className="sm:hidden" onSelect={switchLocale}>
                <Languages /> {t("nav.switchLanguage")}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`${base}/settings/preferences`}>
                  <Settings2 /> {t("user.preferences")}
                </Link>
              </DropdownMenuItem>
              {!preview && (
                <DropdownMenuItem destructive onSelect={signOut}>
                  <LogOut className="rtl:-scale-x-100" /> {t("user.signOut")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogContent
          side="start"
          closeLabel={t("common.close")}
          aria-describedby={undefined}
          className="flex flex-col border-ink-3 bg-ink text-ink-foreground [&>button:last-child]:text-ink-muted [&>button:last-child]:hover:bg-ink-2"
        >
          <SidebarBrand data={data} />
          <div className="flex-1 overflow-y-auto px-3 py-4">
            <span className="sr-only" id="mobile-nav-title">{t("nav.menu")}</span>
            <SidebarNav data={data} onNavigate={() => setMenuOpen(false)} />
          </div>
        </DialogContent>
      </Dialog>

      <CommandMenu data={data} open={cmdOpen} onOpenChange={setCmdOpen} />
    </header>
  );
}
