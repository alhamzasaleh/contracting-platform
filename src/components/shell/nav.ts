import { CalendarClock, MessageCircle,
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  ClipboardList,
  FileSignature,
  FileText,
  Handshake,
  HardHat,
  IdCard,
  LayoutDashboard,
  Link2,
  Layers,
  Receipt,
  Settings,
  Sparkles,
  ShoppingCart,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
  key: string; // messages key under "nav"
  href: string;
  icon: LucideIcon;
  permission?: Permission;
  /** shown with ANY of these (instead of one permission) */
  anyPermission?: Permission[];
  phase?: number; // not built yet → shown as "soon"
};

export type NavGroup = { key: string | null; items: NavItem[] };

export const NAV: NavGroup[] = [
  { key: null, items: [{ key: "home", href: "/", icon: LayoutDashboard }] },
  {
    key: "work",
    items: [
      { key: "clients", href: "/clients", icon: Users, permission: "clients.view" },
      { key: "inbox", href: "/inbox", icon: MessageCircle, permission: "inbox.manage" },
      { key: "quotations", href: "/quotations", icon: FileText, permission: "quotes.view" },
      { key: "projects", href: "/projects", icon: HardHat, anyPermission: ["projects.view", "quotes.view"] },
      { key: "schedule", href: "/schedule", icon: CalendarDays, permission: "schedule.view" },
    ],
  },
  {
    key: "finance",
    items: [
      { key: "purchases", href: "/purchases", icon: ShoppingCart, permission: "purchases.view" },
      { key: "invoices", href: "/invoices", icon: Receipt, permission: "finance.view" },
      { key: "marketers", href: "/partners", icon: Handshake, anyPermission: ["marketers.manage", "finance.view"] },
      { key: "reports", href: "/reports", icon: BarChart3, permission: "finance.view" },
      { key: "assistant", href: "/assistant", icon: Sparkles, permission: "finance.view" },
    ],
  },
  {
    key: "setup",
    items: [
      { key: "catalogue", href: "/catalogue", icon: Layers, permission: "catalogue.view" },
      { key: "team", href: "/team", icon: IdCard, permission: "hr.view" },
      { key: "settings", href: "/settings", icon: Settings },
    ],
  },
];

export const SETTINGS_NAV = [
  { key: "company", href: "/settings", icon: Building2, permission: undefined },
  { key: "branding", href: "/settings/branding", icon: Layers, permission: undefined },
  { key: "members", href: "/settings/members", icon: Users, permission: undefined },
  { key: "preferences", href: "/settings/preferences", icon: Settings, permission: undefined },
  { key: "notifications", href: "/settings/notifications", icon: Bell, permission: undefined },
  { key: "contract", href: "/settings/contract", icon: FileSignature, permission: "settings.manage" as Permission },
  { key: "booking", href: "/settings/booking", icon: CalendarClock, permission: "settings.manage" as Permission },
  { key: "qoyod", href: "/settings/qoyod", icon: Link2, permission: "settings.manage" as Permission },
  { key: "audit", href: "/settings/audit", icon: ClipboardList, permission: "audit.view" as Permission },
] as const;

/** One rule for the sidebar and the command menu. */
export function navVisible(item: NavItem, permissions: readonly string[]): boolean {
  if (item.anyPermission) return item.anyPermission.some((p) => permissions.includes(p));
  return !item.permission || permissions.includes(item.permission);
}

/** pages that sit under another item (maintenance is a tab of the projects since Dec 2026) */
const UNDER: Record<string, string[]> = { "/projects": ["/maintenance", "/contracts"] };

export function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return [href, ...(UNDER[href] ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
}
