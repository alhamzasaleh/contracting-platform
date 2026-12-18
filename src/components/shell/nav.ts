import { CalendarClock, MessageCircle, Boxes, Calculator, Coins, Factory, Gauge, HardHat as Hat, Inbox, Map as MapIcon, Package, Percent, PiggyBank, Ruler, SlidersHorizontal, TrendingUp, Truck, Wallet, Wrench,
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
  /** false = reached from the quick search and its section, not listed in the side menu */
  sidebar?: false;
};

export type NavGroup = { key: string | null; items: NavItem[] };

export const NAV: NavGroup[] = [
  { key: null, items: [{ key: "home", href: "/dashboard", icon: LayoutDashboard }] },
  {
    key: "work",
    items: [
      { key: "clients", href: "/clients", icon: Users, permission: "clients.view" },
      // an icon with its unread count in the top bar (owner, Dec 2026)
      { key: "inbox", href: "/inbox", icon: MessageCircle, permission: "inbox.manage", sidebar: false },
      { key: "quotations", href: "/quotations", icon: FileText, permission: "quotes.view" },
      { key: "projects", href: "/projects", icon: HardHat, anyPermission: ["projects.view", "quotes.view"] },
      { key: "schedule", href: "/schedule", icon: CalendarDays, permission: "schedule.view" },
    ],
  },
  {
    key: "finance",
    items: [
      { key: "purchases", href: "/purchases", icon: ShoppingCart, permission: "purchases.view" },
      // «المالية»: collections, profit and purchase VAT, with invoices and success partners as its tabs
      { key: "reports", href: "/reports", icon: BarChart3, anyPermission: ["finance.view", "marketers.manage"] },
      { key: "invoices", href: "/invoices", icon: Receipt, permission: "finance.view", sidebar: false },
      { key: "marketers", href: "/partners", icon: Handshake, anyPermission: ["marketers.manage", "finance.view"], sidebar: false },
      // the floating button on every page
      { key: "assistant", href: "/assistant", icon: Sparkles, permission: "finance.view", sidebar: false },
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
const UNDER: Record<string, string[]> = { "/projects": ["/maintenance", "/contracts"], "/reports": ["/invoices", "/partners", "/marketers"] };

/** The side menu: its sections, «المالية» opening the partners' page for a partners-only member. */
export function sidebarItems(permissions: readonly string[]): NavItem[] {
  return NAV.flatMap((g) => g.items)
    .filter((i) => i.sidebar !== false && !i.phase && navVisible(i, permissions))
    .map((i) => (i.key === "reports" && !permissions.includes("finance.view") ? { ...i, href: "/partners" } : i));
}

/** The quick search: every page the member may open. */
export function commandItems(permissions: readonly string[]): NavItem[] {
  return NAV.flatMap((g) => g.items).filter((i) => !i.phase && navVisible(i, permissions) && !(i.key === "reports" && !permissions.includes("finance.view")));
}

/**
 * Pages inside a section, reached from the quick search (Sara, Dec 2026: with nine sections the search
 * is the short way to «ضريبة المشتريات» or «الموردين»). `all` = every permission the page's own guard
 * asks for. Labels and search words in messages `navSearch.<key>` / `navSearch.kw_<key>`.
 */
export type SearchPage = { key: string; href: string; icon: LucideIcon; all: Permission[]; /** the owner only (his own money, piece 5د-1) */ owner?: true };

export const SEARCH_PAGES: SearchPage[] = [
  { key: "requests", href: "/clients/requests", icon: Inbox, all: ["clients.view"] },
  { key: "maintenance", href: "/maintenance", icon: Wrench, all: ["projects.view"] },
  { key: "projectsMap", href: "/projects/map", icon: MapIcon, all: ["projects.view"] },
  { key: "profit", href: "/reports?tab=profit", icon: TrendingUp, all: ["finance.view"] },
  { key: "cashTransfers", href: "/reports?tab=cash", icon: Wallet, all: ["finance.view"] },
  { key: "vat", href: "/reports?tab=vat", icon: Percent, all: ["finance.view", "purchases.view"] },
  { key: "ownerAccount", href: "/reports?tab=owner", icon: Wallet, all: ["finance.view"], owner: true },
  { key: "inventory", href: "/purchases/inventory", icon: Boxes, all: ["purchases.view"] },
  { key: "subcontractors", href: "/projects/subcontractors", icon: Hat, all: ["purchases.view", "costs.view"] },
  { key: "pettyCash", href: "/purchases/petty-cash", icon: Wallet, all: ["purchases.view"] },
  { key: "projectCosts", href: "/purchases/costs", icon: Coins, all: ["purchases.view", "costs.view"] },
  { key: "products", href: "/catalogue/products", icon: Package, all: ["catalogue.view"] },
  { key: "suppliers", href: "/catalogue/suppliers", icon: Truck, all: ["catalogue.view"] },
  { key: "calculator", href: "/catalogue/calculator", icon: Calculator, all: ["catalogue.view", "costs.view"] },
  { key: "labour", href: "/catalogue/labour", icon: Factory, all: ["catalogue.view", "costs.view"] },
  { key: "rates", href: "/catalogue/rates", icon: Ruler, all: ["catalogue.view", "costs.view"] },
  { key: "pricingSettings", href: "/catalogue/settings", icon: SlidersHorizontal, all: ["catalogue.view", "costs.view"] },
  { key: "calibration", href: "/catalogue/calibration", icon: Gauge, all: ["catalogue.view", "costs.view"] },
  { key: "payroll", href: "/team/payroll", icon: PiggyBank, all: ["hr.view"] },
];

/** The quick search's pages inside sections, plus the settings pages, that the member may open. */
export function searchPages(permissions: readonly string[], owner = false): { key: string; href: string; icon: LucideIcon; settings?: true }[] {
  const own = SEARCH_PAGES.filter((p) => (!p.owner || owner) && p.all.every((q) => permissions.includes(q)));
  // «الشركة» is /settings itself, already in the search as «الإعدادات»
  const settings = SETTINGS_NAV.filter((i) => i.key !== "company" && (!i.permission || permissions.includes(i.permission))).map((i) => ({ key: i.key, href: i.href, icon: i.icon, settings: true as const }));
  return [...own, ...settings];
}

export function isActive(pathname: string, href: string) {
  return [href, ...(UNDER[href] ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
}
