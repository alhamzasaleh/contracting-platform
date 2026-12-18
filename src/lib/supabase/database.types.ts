/**
 * Database types for the Supabase client.
 * Hand-maintained until the project is linked; then regenerate with
 *   npx supabase gen types typescript --linked > src/lib/supabase/database.types.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Timestamps = { created_at: string };

export type Brand = { primary: string; accent?: string | null; source?: "logo" | "manual" | "default" };

export type OrganizationRow = Timestamps & {
  id: string;
  name: string;
  legal_name: string | null;
  /** the legal name in English (public site footer) */
  legal_name_en?: string | null;
  whatsapp_auto?: boolean;
  /** the company's WhatsApp Cloud API number id (set by the database; the webhook finds the org by it) */
  wa_phone_number_id?: string | null;
  cr_number: string | null;
  vat_number: string | null;
  /** when the company got its VAT number (set by the database) */
  vat_since?: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  address: string | null;
  signatory_name: string | null;
  signatory_title: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  bank_iban: string | null;
  logo_path: string | null;
  /** approved logo as SVG text (full / Arabic-only), set by migrations — preferred over logo_path */
  logo_svg?: string | null;
  logo_compact_svg?: string | null;
  /** the company's WhatsApp number (digits) shown on the public site and to clients */
  whatsapp?: string | null;
  brand: Brand;
  default_locale: "ar" | "en";
  timezone: string;
  currency: string;
  created_by: string | null;
  updated_at: string;
};

export type ProfileRow = Timestamps & {
  id: string;
  full_name: string | null;
  phone: string | null;
  locale: "ar" | "en";
  numerals: "latn" | "arab";
  theme: "system" | "light" | "dark";
  default_organization_id: string | null;
  updated_at: string;
};

export type MembershipRow = Timestamps & {
  id: string;
  organization_id: string;
  user_id: string;
  role: "owner" | "supervisor" | "field" | "finance" | "viewer";
  status: "active" | "suspended";
  permission_overrides: { grant?: string[]; deny?: string[] };
  project_scope: "all" | "assigned";
  approval_limit: number | null;
  created_by: string | null;
  updated_at: string;
};

export type InvitationRow = Timestamps & {
  id: string;
  organization_id: string;
  phone: string;
  full_name: string | null;
  role: "supervisor" | "field" | "finance" | "viewer";
  expires_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
  revoked_at: string | null;
  created_by: string | null;
  /** the invitation was made for this employee (linked to the account on acceptance) */
  employee_id?: string | null;
};

export type AuditRow = Timestamps & {
  id: number;
  organization_id: string | null;
  actor_id: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  before: Json | null;
  after: Json | null;
};


export type PricingSettingsRow = {
  organization_id: string;
  overhead_percent: number;
  min_margin_percent: number;
  default_margin_percent: number;
  vat_percent: number;
  default_waste_percent: number;
  default_warranty_months: number;
  purchase_approval_limit: number | null;
  working_days_per_month: number;
  first_payment_material_cover_percent: number;
  /** price alerts (owner, Nov 2026) */
  price_rise_percent?: number;
  price_drop_percent?: number;
  price_stale_days?: number;
  created_at: string;
  created_by: string | null;
  updated_at: string;
};

type OrgRow = Timestamps & { id: string; organization_id: string; created_by: string | null };
type Upd = { updated_at: string };

export type ServiceRow = OrgRow & Upd & {
  code: string;
  name_ar: string;
  name_en: string | null;
  description: string | null;
  unit: "m2" | "m" | "piece" | "lump";
  waste_percent: number | null;
  is_active: boolean;
  sort_order: number;
  /** shown on the company website (Settings → Company) */
  show_on_site?: boolean;
  /** area = the pricing engine (gypsum / paint); items = a list of items with their cost (cameras, network…) */
  pricing?: "area" | "items";
  /** the subcontractor who supplies and installs an items service */
  subcontractor_id?: string | null;
  /** an items service's usual duration (days) and warranty (months) */
  order_days?: number | null;
  warranty_months?: number | null;
};

/** an item of a service priced by items: our cost per unit before VAT (costs.view) */
export type ServiceItemRow = OrgRow & Upd & {
  service_id: string;
  name: string;
  model: string | null;
  brand: string | null;
  unit: "pcs" | "m" | "m2" | "set" | "lump";
  cost: number;
  sub_vat: boolean;
  notes: string | null;
  is_active: boolean;
  sort_order: number;
  /** whose quote the cost came from and the day it was read (database only: apply_service_items) */
  cost_from?: string | null;
  cost_on?: string | null;
};

export type ServiceStageRow = OrgRow & Upd & {
  service_id: string;
  sort_order: number;
  kind: "prep" | "work" | "handover";
  name_ar: string;
  name_en: string | null;
  productivity_per_day: number | null;
  fixed_days: number;
  notes: string | null;
};

export type SpecTemplateRow = OrgRow & Upd & {
  service_id: string;
  title: string;
  body: string;
  is_default: boolean;
  sort_order: number;
};

export const MATERIAL_UNITS = ["piece", "m2", "m", "kg", "liter", "gallon", "bag", "roll", "box", "bucket", "sheet", "carton", "ton"] as const;
export type MaterialUnit = (typeof MATERIAL_UNITS)[number];

export type MaterialRow = OrgRow & Upd & {
  name_ar: string;
  name_en: string | null;
  category: string | null;
  unit: MaterialUnit;
  scope: "general" | "project";
  sku: string | null;
  is_active: boolean;
  notes: string | null;
  brand: string | null;
  package_desc: string | null;
  coverage_per_unit: number | null;
  preferred_supplier_id: string | null;
};

export type SupplierRow = OrgRow & Upd & {
  /** SU- (given by the database) */
  number: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  vat_number: string | null;
  /** unified number / commercial registration, 10 digits */
  cr_number: string | null;
  address: string | null;
  city: string | null;
  notes: string | null;
  is_active: boolean;
};

export type MaterialPriceRow = OrgRow & {
  material_id: string;
  unit_price: number;
  effective_from: string;
  source: string | null;
  supplier_id: string | null;
};

export type MaterialCurrentPriceRow = {
  material_id: string;
  organization_id: string;
  unit_price: number;
  effective_from: string;
  created_at: string;
  supplier_id: string | null;
};

export type RecipeRow = OrgRow & Upd & {
  service_id: string;
  material_id: string;
  qty_per_unit: number | null;
  waste_percent: number | null;
  notes: string | null;
  calc_mode: "fixed" | "coverage";
  coats: number;
};

export type LabourRateRow = OrgRow & Upd & {
  service_id: string | null;
  name: string;
  basis: "external_per_unit" | "external_lump";
  rate: number;
  notes: string | null;
  is_active: boolean;
  /** the same contractor in subcontractors/teams (linked by a trigger) */
  subcontractor_id?: string | null;
};

export type ExtraCostItemRow = OrgRow & Upd & {
  name: string;
  unit: "lump" | "day" | "trip" | "month";
  default_amount: number;
  is_active: boolean;
};

export type EmployeeRow = OrgRow & Upd & {
  full_name: string;
  is_saudi: boolean;
  nationality: string | null;
  job_title: string | null;
  phone: string | null;
  id_number: string | null;
  id_expiry: string | null;
  passport_expiry: string | null;
  insurance_expiry: string | null;
  start_date: string | null;
  basic_salary: number;
  housing_allowance: number;
  transport_allowance: number;
  other_allowances: number;
  iban: string | null;
  status: "active" | "on_leave" | "final_exit";
  notes: string | null;
  /** the employee's sign-in account — set only by the database when his invitation is accepted */
  user_id?: string | null;
};

export type EmployeeCostItemRow = OrgRow & Upd & {
  code: string;
  name_ar: string;
  applies_to: "all" | "saudi" | "non_saudi";
  basis: "percent" | "monthly" | "annual" | "one_time";
  value: number;
  amortize_months: number | null;
  is_active: boolean;
  /** an accrual (end-of-service, annual leave): part of the loaded cost, not monthly cash */
  is_provision: boolean;
  last_reviewed_at: string | null;
  sort_order: number;
};


export const PRODUCT_CATEGORIES = [
  "putty", "primer", "sealer", "finish_paint", "ceiling_paint", "profile_texture", "spray_paint", "moisture_paint",
  "decorative", "exterior_primer", "exterior_putty", "exterior_paint", "crack_material", "sundry", "masking_tape",
  "gypsum_board", "c_channel", "omega", "stud", "track", "hanger_rod", "vertical_hanger", "angle",
  "trough_angle", "shadow_profile", "screws", "washers", "anchors", "clips", "tape", "joint_compound",
  "insulation", "hatch", "other",
] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export type ProductFamily = "paint" | "gypsum" | "other";
const PAINT_CATEGORIES: readonly ProductCategory[] = [
  "putty", "primer", "sealer", "finish_paint", "ceiling_paint", "profile_texture", "spray_paint", "moisture_paint", "decorative",
  "exterior_primer", "exterior_putty", "exterior_paint", "crack_material",
];
const GYPSUM_CATEGORIES: readonly ProductCategory[] = [
  "gypsum_board", "c_channel", "omega", "stud", "track", "hanger_rod", "vertical_hanger", "angle", "trough_angle",
  "shadow_profile", "screws", "washers", "anchors", "clips", "tape", "joint_compound", "insulation", "hatch",
];
/** Which family a product category belongs to — brands supply families (paint brands don't make boards). */
export function familyOf(c: ProductCategory): ProductFamily {
  return PAINT_CATEGORIES.includes(c) ? "paint" : GYPSUM_CATEGORIES.includes(c) ? "gypsum" : "other";
}
export const PURCHASE_UNITS = ["L", "kg", "piece", "sheet", "bar", "box", "roll", "bag", "pack", "m2", "m"] as const;
export type PurchaseUnit = (typeof PURCHASE_UNITS)[number];

export type BrandRow = OrgRow & Upd & { name: string; is_active: boolean; families: ProductFamily[] };
export type EquivalenceGroupRow = OrgRow & Upd & {
  /** MT- (given by the database) */
  number: string;
  role: string;
  name: string;
  description: string | null;
  category: ProductCategory | null;
  purchase_unit: PurchaseUnit | null;
  coverage_per_unit: number | null;
  length_m: number | null;
  contents_per_pack: number | null;
  area_m2: number | null;
  colour_specific: boolean;
  waste_percent: number | null;
  /** the board type (normal / moisture / fire) and sheet size stay the material's; gauge / width /
   *  thickness are the option's (products, Dec 2026) */
  board_type?: "normal" | "moisture" | "fire" | null;
  sheet_size?: string | null;
  /** MT numbers of materials merged into this one (old links still open) */
  former_numbers?: string[];
};
export type ProductRow = OrgRow & Upd & {
  brand_id: string | null;
  equivalence_group_id: string | null;
  name: string;
  category: ProductCategory;
  purchase_unit: PurchaseUnit;
  ref_pack_size: number | null;
  coverage_per_pack: number | null;
  surface_factor: number;
  length_m: number | null;
  contents_per_pack: number | null;
  area_m2: number | null;
  colour_specific: boolean;
  application: "interior" | "exterior" | "both";
  sheen: string | null;
  specs: Json;
  waste_percent: number | null;
  show_on_quote: boolean;
  datasheet_path: string | null;
  notes: string | null;
  is_active: boolean;
  legacy_material_id: string | null;
  coverage_per_unit: number | null;
  /** the maker's own name for this material (NEWTEX…) */
  trade_name: string | null;
  /** the option (owner, Dec 2026: one material, its thicknesses underneath): steel gauge (bars),
   *  web width (studs / tracks), board thickness — null = none on file */
  gauge_mm?: number | null;
  width_mm?: number | null;
  thickness_mm?: number | null;
};
export type ProductPackRow = OrgRow & { product_id: string; size: number; label: string | null };
export type PriceSourceKind = "manual" | "invoice" | "supplier_quote";
export type ProductPriceRow = OrgRow & {
  product_id: string;
  pack_id: string | null;
  supplier_id: string | null;
  /** with VAT (the database converts a price typed before VAT) */
  unit_price: number;
  effective_from: string;
  source: string | null;
  vat_included?: boolean;
  vat_percent?: number;
  /** before VAT — set by the database */
  price_net?: number;
  source_kind?: PriceSourceKind;
  purchase_id?: string | null;
  /** the invoice line a price was taken from */
  purchase_line_id?: string | null;
  /** a supplier quote's last valid day */
  valid_until?: string | null;
  document_path?: string | null;
  note?: string | null;
};
export type ProductCurrentPriceRow = {
  id: string;
  product_id: string;
  pack_id: string | null;
  supplier_id: string | null;
  organization_id: string;
  unit_price: number;
  price_net: number;
  vat_included: boolean;
  vat_percent: number;
  effective_from: string;
  source_kind: PriceSourceKind;
  purchase_id: string | null;
  created_at: string;
  /** a supplier quote's last valid day */
  valid_until?: string | null;
  document_path?: string | null;
};
export type SupplierAliasRow = { id: string; organization_id: string; supplier_id: string; alias: string; alias_key: string; pack_id: string; created_at: string; created_by: string | null; updated_at: string };
export type PackPreferredSupplierRow = {
  pack_id: string;
  organization_id: string;
  supplier_id: string;
  created_at: string;
  created_by: string | null;
  updated_at: string;
};
export type SystemKind = "gypsum_ceiling" | "gypsum_partition" | "interior_paint" | "exterior_paint";
export type SystemRow = OrgRow & Upd & {
  service_id: string | null;
  code: string;
  kind: SystemKind;
  name: string;
  spec_text: string | null;
  params: Json;
  is_active: boolean;
  sort_order: number;
};
export type SystemVariantRow = OrgRow & Upd & {
  system_id: string;
  code: string;
  name: string;
  params: Json;
  spec_text: string | null;
  is_default: boolean;
  sort_order: number;
};
export type SystemComponentRow = OrgRow & Upd & {
  system_id: string;
  role: string;
  equivalence_group_id: string | null;
  product_id: string | null;
  coats: number | null;
  formula: string | null;
  sort_order: number;
  inclusion: "always" | "on" | "off";
  variant_codes: string[] | null;
};
export type RateSection = "gypsum" | "interior" | "exterior" | "labour" | "commercial";
export type ConsumptionRateRow = OrgRow & Upd & {
  key: string;
  value: number;
  unit: string | null;
  label: string;
  section: RateSection;
  sort_order: number;
  last_reviewed_at: string | null;
};

export type PricingTemplateRow = OrgRow & Upd & { service: "gypsum" | "interior" | "exterior"; data: Json };


export type ClientRow = OrgRow & Upd & {
  number: string;
  name: string;
  phone: string | null;
  city: string | null;
  district: string | null;
  id_number: string | null;
  location_url: string | null;
  /** project site pin (with longitude); null = not set */
  latitude?: number | null;
  longitude?: number | null;
  /** the map link still has to be read on the server (short link) */
  pin_pending?: boolean;
  /** failed server reads of the current link (given up after 5) */
  pin_tries?: number;
  pin_tried_at?: string | null;
  notes: string | null;
  is_active: boolean;
  /** «جاء عن طريق» — the success partner (marketers) */
  marketer_id?: string | null;
};
export type SurveyRow = OrgRow & Upd & {
  number: string;
  client_id: string;
  title: string | null;
  mode: "total" | "rooms";
  visit_date: string | null;
  /** booked visit time ("HH:MM:SS") */
  visit_time?: string | null;
  /** the survey's own site (a second villa); null = the client's */
  latitude?: number | null;
  longitude?: number | null;
  site_city?: string | null;
  site_district?: string | null;
  /** reviewed façades read from the elevations (Facade[]) */
  facades?: Json | null;
  totals: Json;
  notes: string | null;
};
export type SurveyRoomRow = OrgRow & Upd & {
  survey_id: string;
  name: string;
  unit_label: string | null;
  length_m: number;
  width_m: number;
  height_m: number;
  openings_m2: number;
  gypsum_ceiling: boolean;
  ceiling_board: "normal" | "moisture" | "fire";
  paint_walls: boolean;
  paint_ceiling: boolean;
  wall_zone: "normal" | "wet" | "decorative";
  sort_order: number;
  /** C channels along the length / width; null = automatic (cheaper way) */
  c_along: "length" | "width" | null;
  /** the room's shape beyond its main rectangle (owner, Dec 2026): [{kind, length, width, open}] */
  parts: { kind: "add" | "cut"; length: number; width: number; open: number }[];
  open_m: number;
  area_m2: number | null;
  perimeter_m: number | null;
};
export type QuoteStatus = "draft" | "pending_approval" | "issued" | "accepted" | "rejected" | "expired";
export type QuoteOption = { version: number; label: string };
export type QuoteRow = OrgRow & Upd & {
  number: string;
  /** the success partner of the current version (set only by save_quote_version) */
  marketer_id?: string | null;
  /** true once a priced version chose (or removed) the partner */
  marketer_set?: boolean;
  /** 2–3 versions offered side by side (null = a single quote) */
  options?: QuoteOption[] | null;
  client_id: string;
  survey_id: string | null;
  /** items = a service priced by items (service_id names it) */
  service: "gypsum" | "interior" | "exterior" | "items";
  service_id?: string | null;
  title: string | null;
  status: QuoteStatus;
  current_version: number;
  valid_until: string | null;
  /** the client's answer on his page (written only by the portal functions) */
  client_decision?: "accepted" | "changes_requested" | "rejected" | null;
  client_decided_at?: string | null;
  /** the version (option) the client accepted */
  client_version?: number | null;
  client_name?: string | null;
  /** change request / reason for declining */
  client_note?: string | null;
  client_ip?: string | null;
  client_user_agent?: string | null;
  /** an items quote's subcontractor (set only by set_quote_subcontractor; his terms: quote_sub_terms, costs.view) */
  subcontractor_id?: string | null;
};
export type QuoteVersionRow = OrgRow & {
  quote_id: string;
  version: number;
  selection: Json;
  quantities: Json;
  client_view: Json;
  pricing_method: "unit" | "lump";
  estimated: boolean;
  discount: number;
  subtotal: number;
  vat_percent: number;
  vat: number;
  total: number;
  notes: string | null;
  /** unpriced items when saved (issue_quote refuses a version with any) */
  problems: number;
};
export type QuoteVersionCostRow = {
  quote_version_id: string;
  organization_id: string;
  cost: number;
  cost_with_contingency: number;
  margin_percent: number;
  lines: Json;
  purchase_list: Json;
  /** the success partner's reward frozen with the version (internal) */
  marketer_id?: string | null;
  commission_percent?: number;
  commission_amount?: number;
  created_at: string;
  created_by: string | null;
};
export type ApprovalRow = OrgRow & Upd & {
  kind: "quote_margin" | "quote_discount" | "purchase_limit" | "addendum";
  entity: "quote" | "purchase" | "addendum";
  entity_id: string;
  details: Json;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
};


export type ContractStatus = "draft" | "sent" | "accepted" | "cancelled";
export type MarketerRow = OrgRow & Upd & { number: string; name: string; phone: string | null; commission_percent: number; iban: string | null; notes: string | null; is_active: boolean };
export type MarketerCommissionRow = OrgRow & Upd & {
  contract_id: string; marketer_id: string; base: number; percent: number; amount: number; status: "expected" | "due" | "paid" | "cancelled";
  due_at: string | null; paid_at: string | null; cancelled_at: string | null;
  /** paid so far (several vouchers when a signed measurement raised it after it was paid) */
  paid_amount: number;
};
export type CommissionPaymentRow = OrgRow & {
  number: string; commission_id: string; marketer_id: string; contract_id: string; amount: number; paid_on: string; method: "transfer" | "cash" | "cheque"; reference: string | null; note: string | null;
  /** the base / % it was paid on, and what earlier vouchers of the same reward paid */
  base: number | null; percent: number | null; paid_before: number;
};
export type MarketerPortalLinkRow = OrgRow & { marketer_id: string; token_hash: string; expires_at: string; revoked_at: string | null };
export type ContractRow = OrgRow & Upd & {
  number: string;
  /** an items order «توريد فقط» (database only, from the agreed version) */
  supply_only?: boolean;
  /** the bank account it was sent with (database only; null while a draft) */
  bank?: Json | null;
  /** the project's place when its survey has its own site (set by the database) */
  site_own?: boolean;
  site_city?: string | null;
  site_district?: string | null;
  /** the agreed version's success partner (set by the database) */
  marketer_id?: string | null;
  /** copied from the quote; the client picks one while accepting */
  options?: QuoteOption[] | null;
  /** editable clauses (ContractTermsConfig), frozen after acceptance */
  terms?: Json;
  quote_id: string;
  quote_version: number;
  client_id: string;
  /** items = an order opened by the client's acceptance of an items quote (no contract text) */
  service: "gypsum" | "interior" | "exterior" | "items";
  project_type: "full" | "labour" | "supply";
  start_date: string;
  duration_days: number;
  warranty_months: number;
  total: number;
  status: ContractStatus;
  notes: string | null;
  accepted_at: string | null;
  accepted_name: string | null;
  accepted_ip: string | null;
  accepted_user_agent: string | null;
  accepted_signature: string | null;
  /** the client's ID number the contract was signed with (set by the database on acceptance) */
  client_id_number?: string | null;
  /** the project's name, from its quote (database only) */
  title?: string | null;
};
export type ContractPaymentRow = OrgRow & Upd & {
  contract_id: string;
  seq: number;
  label: string;
  percent: number;
  amount: number;
  due_event: "signing" | "material_supply" | "board_closing" | "primer_done" | "handover" | "custom";
  status: "pending" | "requested" | "paid";
  paid_at: string | null;
  expected_date: string | null;
  requested_at: string | null;
  paid_amount: number | null;
  paid_method: "transfer" | "cash" | "cheque" | "card" | null;
  /** schedule = agreed payment; measurement = «تسوية الأمتار» (0 %, made by the database) */
  kind: "schedule" | "measurement";
  /** what approved measurement sheets took off this payment (≤ 0; database only) */
  measure_adjust: number;
  paid_reference: string | null;
};
export type PortalLinkRow = OrgRow & {
  /** a link for someone else: this project only, view only */
  single?: boolean;
  /** null while the link belongs to the quote only (issued from the quote, before a contract) */
  contract_id: string | null;
  quote_id?: string | null;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  /** stamped by the server when the link went out from the company's WhatsApp number */
  wa_sent_at?: string | null;
  last_opened_at: string | null;
  open_count: number;
  first_seen_at: string | null;
};

type Table<Row, Insert = Partial<Row>, Update = Partial<Row>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type TeamRow = OrgRow & Upd & {
  name: string;
  kind: "inhouse" | "external";
  services: ("gypsum" | "interior" | "exterior")[];
  color: string;
  contact_phone: string | null;
  is_active: boolean;
  subcontractor_id?: string | null;
  notes: string | null;
};
export type TeamMemberRow = OrgRow & { team_id: string; employee_id: string };
export type ScheduleEntryRow = OrgRow & Upd & {
  team_id: string;
  contract_id: string | null;
  kind: "work" | "leave" | "other";
  title: string | null;
  start_date: string;
  end_date: string;
  notes: string | null;
};

export type InventoryItemRow = OrgRow & Upd & { name: string; unit: string; product_id: string | null; is_general: boolean };
export type PurchaseStatus = "draft" | "pending_approval" | "recorded" | "rejected" | "cancelled";
export type PurchaseRow = OrgRow & Upd & {
  number: string;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_vat: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  contract_id: string | null;
  status: PurchaseStatus;
  subtotal: number;
  vat: number;
  total: number;
  attachment_path: string | null;
  ai_extracted: boolean;
  ai_flags: Json;
  notes: string | null;
  recorded_at: string | null;
  addendum_id: string | null;
  /** supplier paid (set only by record_purchase_payment) */
  paid_on?: string | null;
  paid_from?: "bank" | "cash" | null;
  paid_reference?: string | null;
  /** «مدفوعة الآن» waiting for approval (set only by submit_purchase_paid; paid when recorded) */
  pay_now_on?: string | null;
  pay_now_from?: "bank" | "cash" | null;
  /** whether its VAT was part of the cost when it was recorded (set only by the database) */
  vat_in_cost?: boolean | null;
};
/** a quarter of purchase VAT closed as «حصّلتها» (only through close_input_vat_period / reopen_input_vat_period) */
export type InputVatPeriodRow = {
  id: string;
  organization_id: string;
  period: string;
  expected: number;
  /** its parts when closed (piece 2c: purchases / subcontractors' vouchers) */
  expected_purchases: number;
  expected_subs: number;
  /** the company's VAT registration day when it was closed */
  vat_since: string | null;
  recovered: number;
  recovered_on: string;
  note: string | null;
  closed_at: string;
  created_at: string;
  created_by: string | null;
};
export type PurchaseLineRow = OrgRow & {
  purchase_id: string;
  seq: number;
  kind: "material" | "expense";
  item_id: string | null;
  description: string;
  colour: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  amount: number;
  /** the bill-of-quantities product this line stands for (a substitute linked by the user) */
  plan_product_id: string | null;
  plan_size: number | null;
};
export type InventoryMovementRow = OrgRow & {
  item_id: string;
  contract_id: string | null;
  kind: "purchase" | "issue" | "return" | "transfer" | "adjust";
  quantity: number;
  unit_cost: number;
  purchase_line_id: string | null;
  transfer_group: string | null;
  note: string | null;
};

export type StageStatus = "pending" | "in_progress" | "awaiting_client" | "confirmed";
export type ProjectStageRow = OrgRow & Upd & {
  contract_id: string;
  addendum_id: string | null;
  seq: number;
  name: string;
  payment_event: string | null;
  is_final: boolean;
  status: StageStatus;
  progress: number;
  report: string | null;
  report_ai: boolean;
  report_sent_at?: string | null;
  sent_at: string | null;
  deemed_at: string | null;
  confirmed_at: string | null;
  confirmed_name: string | null;
  confirmed_ip: string | null;
  confirmed_user_agent: string | null;
  confirmed_signature: string | null;
};
export type SiteVisitRow = OrgRow & { contract_id: string; latitude: number | null; longitude: number | null; accuracy_m: number | null; note: string | null; checked_in_at: string };
/** a project's own site pin (else the client's) */
export type ProjectSiteRow = { contract_id: string; organization_id: string; latitude: number; longitude: number; from_survey?: boolean; from_client?: boolean; snapshot_from?: "survey" | "client" | null; survey_latitude?: number | null; survey_longitude?: number | null; created_at: string; created_by: string | null; updated_at: string };
export type ProgressUpdateRow = OrgRow & { contract_id: string; stage_id: string; progress: number; note: string | null; photos: string[]; visible_to_client: boolean };
export type ClientNoteRow = OrgRow & Upd & { contract_id: string; stage_id: string | null; body: string; photos: string[]; status: "new" | "seen" | "resolved"; reply: string | null };

export type AddendumStatus = "draft" | "pending_approval" | "approved" | "sent" | "accepted" | "rejected" | "cancelled";
export type AddendumRow = OrgRow & Upd & {
  number: string;
  /** piece 4ز: priced from this maintenance request (the warranty doesn't cover it) */
  maintenance_request_id?: string | null;
  /** the bank account it was sent with (database only) */
  bank?: Json | null;
  contract_id: string;
  title: string;
  description: string;
  amount: number;
  vat_percent: number;
  vat: number;
  total: number;
  extra_days: number;
  status: AddendumStatus;
  payment_status: "pending" | "requested" | "paid";
  accepted_at: string | null;
  accepted_name: string | null;
  accepted_ip: string | null;
  accepted_user_agent: string | null;
  accepted_signature: string | null;
  paid_at: string | null;
  paid_amount: number | null;
  /** set only by record_addendum_payment */
  paid_method: "transfer" | "cash" | "cheque" | "card" | null;
  paid_reference: string | null;
};
export type SubcontractorRow = OrgRow & Upd & {
  /** SC- (database only) */
  number: string;
  name: string;
  phone: string | null;
  services: ("gypsum" | "interior" | "exterior")[];
  vat_number: string | null;
  /** the day his VAT registration took effect (with vat_number; never in the future) */
  vat_since?: string | null;
  vat_since_estimated?: boolean;
  /** the unified number (10 digits) */
  cr_number?: string | null;
  /** his address and city: the buyer on our tax invoice for a repair deduction (piece 4هـ-3) */
  address?: string | null;
  city?: string | null;
  iban: string | null;
  notes: string | null;
  is_active: boolean;
};
export type SubAgreementRow = OrgRow & Upd & {
  subcontractor_id: string;
  /** an accepted addendum grew the project: review this agreement (cleared by any staff edit) */
  review_addendum_id?: string | null;
  /** a signed measurement sheet changed the m²: review this agreement (cleared by any staff edit) */
  review_measurement_id?: string | null;
  contract_id: string;
  scope: string;
  basis: "lump" | "per_m2";
  rate: number;
  quantity_m2: number | null;
  schedule: "weekly" | "progress" | "stages";
  status: "active" | "closed";
  auto_progress: boolean;
  /** the agreed price includes his VAT (fixed once a voucher exists; stage agreements always) */
  price_includes_vat?: boolean;
  /** set by the database: confirm whether the price includes VAT (any staff save clears it) */
  vat_review?: boolean;
  /** SA- number (database only, piece 5ب) */
  number?: string;
  /** who supplies the materials: us (labour only) or him (supply and install) */
  supplies?: "us" | "sub" | null;
  starts_on?: string | null;
  ends_on?: string | null;
  /** terms staff edited since his last signature (database only) */
  terms_edited?: string[];
};
/** a version of his agreement sent for his signature (piece 5ب): written only by the database */
export type SubAgreementVersionRow = {
  id: string; organization_id: string; agreement_id: string; contract_id: string; subcontractor_id: string; version: number;
  terms: Json; status: "sent" | "signed" | "withdrawn"; sent_at: string; sent_by: string | null; signed_at: string | null;
  signed_name: string | null; signature: string | null; id_number: string | null; user_agent: string | null;
  remark: string | null; remark_at: string | null; withdrawn_at: string | null; withdrawn_reason: "replaced" | "edited" | "staff" | "cancelled" | null;
  created_at: string; created_by: string | null;
};
/** amount = the total his balance counts; base = the price side; net + vat its split (database only) */
export type SubWorkRow = OrgRow & { agreement_id: string; work_date: string; quantity_m2: number | null; percent: number | null; amount: number; base?: number; net?: number; vat?: number; note: string | null; auto: boolean; /** each later increase of its amount, written only by the database (Abdulaziz, Dec 2026) */ raises?: unknown };
export type SubPaymentRow = OrgRow & { /** SP- voucher number (database only; null on an offset — every reader names `method`) */ number: string; agreement_id: string; paid_on: string; amount: number; method: "transfer" | "cash" | "cheque" | "offset"; /** 4هـ-3: the repair deduction an offset settles (database only) */ backcharge_id?: string | null; reference: string | null; note: string | null; /** the bank's transfer proof (transfer-proofs bucket), owner Dec 2026 */ proof_path?: string | null; proof_type?: "image/jpeg" | "image/png" | "application/pdf" | null; /** the payment dialog's own key: one dialog = one payment (Dec 2026) */ client_key?: string | null; /** his account on that project when paid (database only, Dec 2026) */ earned_then?: number | null; paid_before?: number | null; /** repair costs taken off him by its day (database only, piece 4هـ-2) */ taken_then?: number; /** his VAT in it and the part that carries it (database only, piece 2b) */ taxable?: number; vat?: number; /** his tax invoice number (optional) and its own date */ invoice_number?: string | null; invoice_date?: string | null; /** the work to its day carries VAT (database only) */ earned_vat?: boolean; /** the VAT on his invoice (option «أ») and its review flag (database) */ invoice_vat?: number | null; invoice_vat_estimate?: number | null; invoice_review?: boolean; invoice_vat_now?: number | null; /** when his invoice was last written (database only, piece 2c) */ invoice_set_at?: string | null };
/** a voucher the owner cancelled (database only, Dec 2026): kept with its number and reason, counted nowhere */
export type SubPaymentVoidRow = SubPaymentRow & { cancelled_at: string; cancelled_by: string | null; reason: string };
export type PettyAccountRow = OrgRow & Upd & { holder_id: string; name: string; is_active: boolean };
export type PettyEntryRow = OrgRow & {
  account_id: string;
  kind: "topup" | "expense" | "return";
  entry_date: string;
  amount: number;
  contract_id: string | null;
  description: string;
  supplier_name: string | null;
  attachment_path: string | null;
  ai_extracted: boolean;
  /** where a top-up's cash came from / a return's went to (cash sheet piece 2); null for an expense */
  cash_side: "bank" | "cash" | null;
  /** CU- voucher number of a top-up / return (cash sheet piece 3; database only), null for an expense */
  number: string | null;
  /** the holder's balance before the voucher, frozen when recorded (database only) */
  balance_before: number | null;
  /** the dialog's key: sending it again finds the voucher made */
  client_key: string | null;
};

/** a cancelled custody voucher (written only by cancel_custody_voucher) */
export type PettyEntryVoidRow = {
  id: string; organization_id: string; account_id: string; kind: "topup" | "return"; entry_date: string; amount: number; description: string;
  cash_side: "bank" | "cash" | null; number: string; balance_before: number | null; client_key: string | null; created_at: string; created_by: string | null;
  cancelled_at: string; cancelled_by: string | null; reason: string;
};

export type FinanceSettingsRow = { organization_id: string; cash_balance: number; cash_balance_on: string; box_balance: number | null; box_balance_on: string | null; /** the box figure was written before the custody split (cash sheet piece 2; database only — cleared when the box is written again) */ box_has_custody: boolean; payday: number; /** subcontractors' weekday, 0 = Sunday (piece 4d) */ sub_payday: number; created_at: string; created_by: string | null; updated_at: string };

export type EmployeeAdvanceRow = OrgRow & { employee_id: string; given_on: string; amount: number; note: string | null; deducted_in_run: string | null; /** settled by payroll runs so far (set by approve_payroll_run) */ deducted_amount: number };
export type PayrollRunRow = OrgRow & Upd & { month: string; status: "draft" | "approved" | "paid"; approved_at: string | null; approved_by: string | null; paid_on: string | null };
export type PayrollLineRow = OrgRow & Upd & {
  run_id: string;
  employee_id: string;
  full_name: string;
  iban: string | null;
  basic: number;
  housing: number;
  transport: number;
  other: number;
  overtime: number;
  deductions: number;
  advances: number;
  net: number;
  note: string | null;
};

export type NotificationKind = "approval" | "client_note" | "stage_confirmed" | "contract_accepted" | "addendum_accepted" | "payment_received" | "payment_late" | "doc_expiry" | "approval_reminder" | "maintenance_request"
  | "project_delay" | "project_over_budget" | "project_losing" | "missed_visit" | "agreement_review"
  | "quote_accepted" | "quote_changes_requested" | "quote_rejected" | "commission_due"
  | "measurement_approved" | "measurement_objected" | "measurement_waiting" | "measurement_credit" | "commission_overpaid"
  | "price_rise" | "price_drop" | "price_stale" | "quote_price_rise" | "quote_opened" | "contract_opened" | "service_request" | "transfer_proof" | "wa_message" | "quote_needs_vat" | "subcontractor_due" | "subcontractor_payday" | "maintenance_sub_reply" | "sub_backcharge" | "sub_link_expiring" | "sub_payment_not_received" | "sub_agreement_signed" | "owner_advance" | "sub_order_answer";
export type WaThreadRow = {
  id: string; organization_id: string; phone: string; profile_name: string | null; client_id: string | null;
  last_message_at: string; last_in_at: string | null; last_in_wa_id: string | null; last_preview: string | null; last_direction: "in" | "out" | null; last_kind: string | null;
  unread: number; created_at: string; created_by: string | null;
};
export type WaMessageRow = {
  id: string; organization_id: string; thread_id: string; contract_id: string | null; wa_id: string | null; direction: "in" | "out";
  kind: "text" | "image" | "document" | "audio" | "video" | "sticker" | "location" | "contacts" | "button" | "interactive" | "reaction" | "template" | "unsupported" | "outside";
  body: string | null; template: string | null; media_id: string | null; media_mime: string | null; media_name: string | null; media_path: string | null; media_size: number | null; media_tries: number;
  latitude: number | null; longitude: number | null; reply_to: string | null; status: "received" | "sent" | "delivered" | "read" | "failed"; error: string | null;
  sent_at: string; created_at: string; created_by: string | null;
};
export type ContractMeasurementRow = OrgRow & Upd & {
  contract_id: string;
  number: string;
  status: "draft" | "sent" | "approved" | "objected";
  lines: { work_type: string; measured_area: number; agreed_area?: number; price_per_m2?: number; diff_area?: number; diff_amount?: number }[];
  notes: string | null;
  photos: string[];
  diff_subtotal: number;
  diff_vat: number;
  diff_total: number;
  sent_at: string | null;
  sent_by: string | null;
  client_decided_at: string | null;
  client_name: string | null;
  client_note: string | null;
  client_ip: string | null;
  client_user_agent: string | null;
  client_signature: string | null;
  applied: Json | null;
  credit_amount: number;
  refunded_at: string | null;
  refunded_method: "transfer" | "cash" | "cheque" | "card" | null;
  refunded_reference: string | null;
  refunded_by: string | null;
  sent_snapshot: Json | null;
};
export type CreditNoteRow = OrgRow & {
  number: string; contract_id: string; invoice_id: string; measurement_id: string | null; payment_id: string | null; kind: "tax" | "simple";
  /** a client's, or ours to a subcontractor cancelling a repair deduction (piece 4هـ-3) */
  party: "client" | "subcontractor"; backcharge_id?: string | null; subcontractor_id?: string | null;
  issue_date: string; description: string; seller: InvoiceParty; buyer: InvoiceParty; subtotal: number; vat_percent: number; vat: number; total: number;
};
export type NotificationRow = { id: string; organization_id: string; user_id: string; kind: NotificationKind; params: Json; link: string | null; dedupe_key: string | null; read_at: string | null; created_at: string };
export type NotificationPrefRow = { organization_id: string; user_id: string; kind: NotificationKind; in_app: boolean; whatsapp: boolean; push: boolean; updated_at: string };
export type PushSubscriptionRow = { id: string; organization_id: string; user_id: string; endpoint: string; p256dh: string; auth: string; device: string | null; failures: number; last_success_at: string | null; created_at: string; created_by: string | null };
export type NotificationDeliveryRow = { id: string; notification_id: string; organization_id: string; channel: "whatsapp" | "push"; phone: string | null; user_id: string | null; status: "queued" | "sent" | "failed"; attempts: number; last_error: string | null; sent_at: string | null; created_at: string; claimed_until: string | null };

export type InvoiceParty = { name: string | null; legal_name?: string | null; cr_number?: string | null; vat_number?: string | null; id_number?: string | null; address?: string | null; city?: string | null; district?: string | null; phone?: string | null };
export type InvoiceRow = {
  /** the bank account it was issued with (database only) */
  bank?: Json | null;
  id: string; organization_id: string; number: string; contract_id: string; payment_id: string | null; addendum_id: string | null; kind: "tax" | "simple";
  /** a client's, or ours to a subcontractor for a repair deduction (piece 4هـ-3) — every read names it */
  party: "client" | "subcontractor"; backcharge_id?: string | null; subcontractor_id?: string | null;
  issue_date: string; due_date: string; description: string; seller: InvoiceParty; buyer: InvoiceParty; subtotal: number; vat_percent: number; vat: number; total: number;
  created_at: string; created_by: string | null;
};
export type ClientReceiptRow = {
  id: string; organization_id: string; number: string; contract_id: string; payment_id: string | null; addendum_id: string | null; label: string; amount: number;
  paid_on: string; method: "transfer" | "cash" | "cheque" | "card" | null; reference: string | null; created_at: string; created_by: string | null;
};
export type MaintenanceStatus = "open" | "in_progress" | "resolved" | "closed" | "rejected";
export type MaintenanceRow = {
  id: string; organization_id: string; number: string; contract_id: string; body: string; photos: string[]; source: "client" | "staff"; status: MaintenanceStatus;
  assigned_to: string | null; covered: boolean; cost: number; reply: string | null; internal_note: string | null; resolved_at: string | null; closed_at: string | null;
  /** the staff member who closed / rejected it (set by the database); null = open or closed by the client */
  closed_by: string | null;
  client_confirmed_at: string | null; created_at: string; created_by: string | null; updated_at: string;
};
export type ClientMessageRow = {
  id: string; organization_id: string; contract_id: string | null; phone: string; kind: import("@/lib/whatsapp/client-messages").ClientMessageKind; dedupe_key?: string | null; params: Json; status: "queued" | "sent" | "failed";
  attempts: number; last_error: string | null; sent_at: string | null; created_at: string; claimed_until: string | null;
};
export type QoyodSettingsRow = {
  organization_id: string; enabled: boolean; invoice_status: "Draft" | "Approved"; inventory_id: number | null; receive_account_id: number | null; expense_account_id: number | null;
  salary_account_id: number | null; cash_account_id: number | null; subcontract_account_id: number | null;
  commission_account_id?: number | null;
  /** last automatic pick of the rewards account (service role) */
  commission_setup_at?: string | null;
  service_products: Record<string, number>; addendum_product_id: number | null; sync_from: string | null; key_last4: string | null; key_set_at: string | null; updated_at: string; updated_by: string | null;
  /** the worker's last automatic setup run (service role only) */
  auto_setup_at: string | null;
};
export type AddendumCostRow = {
  addendum_id: string; organization_id: string; contract_id: string; material_cost: number; other_cost: number;
  created_at: string; created_by: string | null; updated_at: string;
};
export type QoyodJobKind = "customer" | "vendor" | "invoice" | "invoice_payment" | "bill" | "bill_payment" | "payroll" | "transfer" | "credit_note" | "credit_allocation" | "sub_refund" | "sub_credit_note" | "owner_movement" | "cash_transfer";
export type QoyodJobRow = {
  id: string; organization_id: string; kind: QoyodJobKind; entity_type: "client" | "supplier" | "subcontractor" | "contract_payment" | "addendum" | "purchase" | "payroll_run" | "subcontractor_payment" | "petty_cash" | "petty_cash_opening" | "marketer" | "commission_payment" | "credit_note" | "subcontractor_receipt" | "subcontractor_credit_note" | "owner_movement" | "cash_transfer"; entity_id: string; ref: string;
  amount: number | null; status: "queued" | "running" | "done" | "failed"; attempts: number; next_attempt_at: string; last_error: string | null; qoyod_id: number | null; done_at: string | null; created_at: string; updated_at: string;
  /** petty-cash jobs only: the account fixed when queued */
  route: "bank" | "cash" | null;
  /** petty cash routed "cash": the cash account it posts to; reconcile jobs: from / to (null = the bank) */
  cash_account_id: number | null; from_account_id: number | null; to_account_id: number | null;
  /** when the worker first claimed it (it may reach Qoyod from then on) */
  first_claimed_at: string | null;
};

export type BookingSettingsRow = {
  organization_id: string; cities: string[]; work_days: number[]; day_start: string; day_end: string; slot_minutes: number; days_ahead: number; updated_at: string;
};
/** a transfer receipt the client uploaded from his page (pending until finance confirms / rejects) */
export type TransferProofRow = {
  id: string;
  organization_id: string;
  contract_id: string;
  payment_id: string | null;
  addendum_id: string | null;
  amount: number;
  transfer_date: string;
  reference: string | null;
  file_path: string;
  file_type: string;
  file_hash: string;
  ai: Json | null;
  flags: string[];
  status: "pending" | "confirmed" | "rejected";
  reject_reason: string | null;
  recorded: boolean | null;
  decided_by: string | null;
  decided_at: string | null;
  client_ip: string | null;
  client_user_agent: string | null;
  created_at: string;
  created_by: string | null;
  by_staff: boolean;
};
export type ServiceRequestRow = {
  id: string; organization_id: string; number: string; name: string; phone: string; city: string; district: string | null; services: string[];
  latitude: number | null; longitude: number | null; visit_date: string | null; visit_time: string | null; notes: string | null;
  status: "new" | "confirmed" | "rejected"; client_id: string | null; survey_id: string | null; reject_reason: string | null;
  decided_by: string | null; decided_at: string | null; created_at: string; created_by: string | null; updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      organizations: Table<OrganizationRow>;
      profiles: Table<ProfileRow>;
      memberships: Table<MembershipRow, Pick<MembershipRow, "organization_id" | "user_id" | "role"> & Partial<MembershipRow>>;
      member_invitations: Table<
        InvitationRow,
        Pick<InvitationRow, "organization_id" | "phone" | "role"> & Partial<InvitationRow>
      >;
      audit_log: Table<AuditRow>;
      pricing_settings: Table<PricingSettingsRow>;
      services: Table<ServiceRow>;
      service_items: Table<ServiceItemRow, Pick<ServiceItemRow, "organization_id" | "service_id" | "name" | "cost"> & Partial<ServiceItemRow>>;
      service_stages: Table<ServiceStageRow>;
      spec_templates: Table<SpecTemplateRow>;
      materials: Table<MaterialRow>;
      material_prices: Table<MaterialPriceRow>;
      service_material_recipes: Table<RecipeRow>;
      labour_rates: Table<LabourRateRow>;
      extra_cost_items: Table<ExtraCostItemRow>;
      employees: Table<EmployeeRow>;
      employee_cost_items: Table<EmployeeCostItemRow>;
      suppliers: Table<SupplierRow>;
      brands: Table<BrandRow>;
      equivalence_groups: Table<EquivalenceGroupRow>;
      products: Table<ProductRow>;
      product_packs: Table<ProductPackRow>;
      product_prices: Table<ProductPriceRow>;
      pack_preferred_suppliers: Table<PackPreferredSupplierRow>;
      supplier_aliases: Table<SupplierAliasRow>;
      systems: Table<SystemRow>;
      system_variants: Table<SystemVariantRow>;
      system_components: Table<SystemComponentRow>;
      consumption_rates: Table<ConsumptionRateRow>;
      pricing_templates: Table<PricingTemplateRow>;
      clients: Table<ClientRow>;
      surveys: Table<SurveyRow>;
      service_requests: Table<ServiceRequestRow>;
      transfer_proofs: Table<TransferProofRow>;
      input_vat_periods: Table<InputVatPeriodRow>;
      wa_threads: Table<WaThreadRow>;
      wa_messages: Table<WaMessageRow>;
      booking_settings: Table<BookingSettingsRow>;
      survey_rooms: Table<SurveyRoomRow>;
      quotes: Table<QuoteRow>;
      quote_versions: Table<QuoteVersionRow>;
      quote_version_costs: Table<QuoteVersionCostRow>;
      approvals: Table<ApprovalRow>;
      contracts: Table<ContractRow>;
      contract_payments: Table<ContractPaymentRow>;
      contract_measurements: Table<ContractMeasurementRow>;
      credit_notes: Table<CreditNoteRow>;
      client_portal_links: Table<PortalLinkRow>;
      teams: Table<TeamRow>;
      team_members: Table<TeamMemberRow>;
      schedule_entries: Table<ScheduleEntryRow>;
      inventory_items: Table<InventoryItemRow>;
      purchases: Table<PurchaseRow>;
      purchase_lines: Table<PurchaseLineRow>;
      inventory_movements: Table<InventoryMovementRow>;
      project_stages: Table<ProjectStageRow>;
      site_visits: Table<SiteVisitRow>;
      project_sites: Table<ProjectSiteRow, Partial<ProjectSiteRow> & { contract_id: string; organization_id: string; latitude: number; longitude: number }>;
      progress_updates: Table<ProgressUpdateRow>;
      client_notes: Table<ClientNoteRow>;
      addenda: Table<AddendumRow>;
      subcontractors: Table<SubcontractorRow>;
      subcontractor_agreements: Table<SubAgreementRow>;
      subcontractor_work: Table<SubWorkRow>;
      quote_sub_terms: Table<{ quote_id: string; organization_id: string; terms: Json; created_at: string; created_by: string | null }>;
      subcontractor_dues: Table<{ id: string; organization_id: string; agreement_id: string; contract_id: string; seq: number; percent: number; amount: number; event: "signing" | "stage"; stage: string | null; due_at: string | null; work_id: string | null; created_at: string; created_by: string | null }>;
      service_subcontractors: Table<{ id: string; organization_id: string; service_id: string; subcontractor_id: string; created_at: string; created_by: string | null }, { organization_id: string; service_id: string; subcontractor_id: string }>;
      subcontractor_payments: Table<SubPaymentRow>;
      subcontractor_payments_void: Table<SubPaymentVoidRow>;
      /** his answer on a voucher from his page (piece 5أ); the IP is never selectable by users */
      subcontractor_agreement_versions: Table<SubAgreementVersionRow>;
      subcontractor_payment_acks: Table<{ payment_id: string; organization_id: string; agreement_id: string; contract_id: string | null; subcontractor_id: string; status: "received" | "reported"; received_at: string | null; reported_at: string | null; note: string | null; user_agent: string | null; created_at: string }>;
      subcontractor_orders: Table<{ id: string; organization_id: string; contract_id: string; addendum_id: string; maintenance_id: string | null; subcontractor_id: string; scope: string; amount: number; price_includes_vat: boolean; status: "offered" | "accepted" | "declined" | "withdrawn"; answered_at: string | null; decline_reason: string | null; withdraw_reason: string | null; withdrawn_at: string | null; withdrawn_by: string | null; agreement_id: string | null; created_at: string; created_by: string | null }>;
      subcontractor_receipts: Table<{ id: string; organization_id: string; number: string; subcontractor_id: string; agreement_id: string; contract_id: string; received_on: string; amount: number; method: "cash" | "transfer"; reference: string | null; proof_path: string | null; proof_type: string | null; about: "refund" | "repair" | "mixed"; client_key: string | null; earned_then: number; paid_before: number; received_before: number; taken_then: number; status: "live" | "cancelled"; cancel_reason: string | null; cancelled_at: string | null; cancelled_by: string | null; created_at: string; created_by: string | null }>;
      subcontractor_invoice_files: Table<{ id: string; organization_id: string; payment_id: string; agreement_id: string; contract_id: string; path: string; file_type: "image/jpeg" | "image/png" | "application/pdf"; created_at: string; created_by: string | null }>;
      subcontractor_credit_notes: Table<{ id: string; organization_id: string; subcontractor_id: string; agreement_id: string; contract_id: string; payment_id: string | null; invoice_number: string; note_number: string; note_date: string; net: number; vat: number; file_path: string | null; file_type: string | null; client_key: string | null; recorded_at: string; removed_at: string | null; removed_by: string | null; removed_reason: string | null; created_at: string; created_by: string | null }>;
      /** the owner's own money in and out (piece 5د-1): the owner alone reads it */
      cash_transfers: Table<{ id: string; organization_id: string; number: string; direction: "to_cash" | "to_bank"; amount: number; moved_on: string; reason: string; reference: string | null; bank: { bank_name: string | null; account_name: string | null; iban: string } | null; client_key: string | null; status: "live" | "cancelled"; cancel_reason: string | null; cancelled_at: string | null; cancelled_by: string | null; created_at: string; created_by: string | null }>;
      owner_movements: Table<{ id: string; organization_id: string; number: string; kind: "drawing" | "advance" | "repay" | "deposit"; account: "bank" | "cash"; amount: number; moved_on: string; reference: string | null; note: string | null; due_on: string | null; client_key: string | null; status: "live" | "cancelled"; cancel_reason: string | null; cancelled_at: string | null; cancelled_by: string | null; created_at: string; created_by: string | null }>;
      subcontractor_backcharges: Table<{ id: string; organization_id: string; subcontractor_id: string; agreement_id: string; contract_id: string; maintenance_id: string; forward_id: string; amount: number; /** 4هـ-3: the repair cost charged, our VAT on it (amount = net + vat) and our documents */ net: number; vat: number; vat_percent: number; taxed: boolean; invoice_id: string | null; credit_note_id: string | null; invoice_number: string | null; credit_note_number: string | null; note: string | null; status: "pending" | "approved" | "rejected" | "cancelled"; decided_at: string | null; decided_by: string | null; auto: boolean; cancel_reason: string | null; cancelled_at: string | null; cancelled_by: string | null; created_at: string; created_by: string | null }>;
      subcontractor_portal_links: Table<{ id: string; organization_id: string; subcontractor_id: string; token_hash: string; expires_at: string; revoked_at: string | null; created_at: string; created_by: string | null }>;
      petty_cash_accounts: Table<PettyAccountRow>;
      petty_cash_entries: Table<PettyEntryRow>;
      petty_cash_entries_void: Table<PettyEntryVoidRow>;
      finance_settings: Table<FinanceSettingsRow>;
      employee_advances: Table<EmployeeAdvanceRow>;
      payroll_runs: Table<PayrollRunRow>;
      payroll_lines: Table<PayrollLineRow>;
      notifications: Table<NotificationRow>;
      notification_preferences: Table<NotificationPrefRow>;
      notification_deliveries: Table<NotificationDeliveryRow>;
      push_subscriptions: Table<PushSubscriptionRow>;
      project_members: Table<{ organization_id: string; contract_id: string; user_id: string; created_at: string; created_by: string | null }>;
      qoyod_settings: Table<QoyodSettingsRow>;
      client_receipts: Table<ClientReceiptRow>;
      invoices: Table<InvoiceRow>;
      contract_templates: Table<{ organization_id: string; terms: Json; updated_at: string; updated_by: string | null }>;
      maintenance_requests: Table<MaintenanceRow>;
      client_messages: Table<ClientMessageRow>;
      qoyod_sync_jobs: Table<QoyodJobRow>;
      addendum_costs: Table<AddendumCostRow>;
      marketers: Table<MarketerRow>;
      marketer_commissions: Table<MarketerCommissionRow>;
      commission_payments: Table<CommissionPaymentRow>;
      marketer_portal_links: Table<MarketerPortalLinkRow>;
    };
    Views: {
      material_current_prices: { Row: MaterialCurrentPriceRow; Relationships: [] };
      material_supplier_prices: { Row: MaterialCurrentPriceRow; Relationships: [] };
      product_current_prices: { Row: ProductCurrentPriceRow; Relationships: [] };
    };
    Functions: {
      submit_service_request: {
        Args: { p_org: string; p_name: string; p_phone: string; p_city: string; p_district: string | null; p_services: string[]; p_latitude: number | null; p_longitude: number | null; p_date: string; p_time: string; p_notes: string | null };
        Returns: string;
      };
      confirm_service_request: { Args: { p_id: string; p_client: string | null; p_visit_date: string; p_visit_time: string | null }; Returns: Json };
      reject_service_request: { Args: { p_id: string; p_reason: string | null }; Returns: undefined };
      site_profile: { Args: Record<string, never>; Returns: Json | null };
      site_booking: { Args: { p_org: string }; Returns: Json };
      set_site_services: { Args: { p_org: string; p_codes: string[] }; Returns: undefined };
      create_organization: { Args: { p_name: string }; Returns: string };
      can_create_organization: { Args: Record<string, never>; Returns: boolean };
      accept_pending_invitations: { Args: Record<string, never>; Returns: number };
      my_permissions: { Args: { p_org: string }; Returns: string[] };
      session_context: { Args: Record<string, never>; Returns: Json | null };
      quote_version_quantities: { Args: { p_version: string }; Returns: Json };
      /** a version's pricing inputs (margin, costs): quotes.view + costs.view */
      /** a service's pricing template without the margin / risk reserve (catalogue.view) */
      pricing_template_choices: { Args: { p_org: string }; Returns: { service: string; data: Json }[] };
      quote_selections: { Args: { p_quote: string; p_versions: number[] }; Returns: { version: number; selection: Json }[] };
      /** what quotes.view may know of a version's inputs: project type + labour choice */
      quote_version_facts: { Args: { p_quote: string; p_versions: number[] }; Returns: { version: number; project_type: string; labour: { source: string | null; teamId: string | null; externalId: string | null } | null }[] };
      reset_project_site: { Args: { p_contract: string }; Returns: undefined };
      project_stage_sync: { Args: { p_contract: string }; Returns: { template: string[]; differs: boolean; started: boolean; lost_payments: { seq: number; label: string; due_event: string }[] } | null };
      resync_project_stages: { Args: { p_contract: string }; Returns: number };
      survey_contracts: { Args: { p_survey: string }; Returns: { number: string; status: string }[] };
      maintenance_costs: { Args: { p_org: string }; Returns: { id: string; contract_id: string; created_at: string; covered: boolean; cost: number }[] };
      inventory_move_costs: { Args: { p_org: string }; Returns: { id: string; item_id: string; contract_id: string | null; quantity: number; unit_cost: number; plan_product_id: string | null }[] };
      project_contracts: { Args: { p_org: string; p_number?: string | null }; Returns: { id: string; number: string; status: ContractStatus; client_id: string; client_number: string | null; client_name: string; client_phone: string | null; client_city: string | null; client_district: string | null; client_location_url: string | null; service: import("@/lib/pricing").QuoteService; project_type: string; start_date: string; duration_days: number; warranty_months: number; accepted_at: string | null; created_at: string; title: string | null; site_city: string | null; site_district: string | null; extra_days: number; supply_only: boolean }[] };
      project_quantities: { Args: { p_contract: string }; Returns: { quote_number: string; version: number; created_at: string; options: unknown; framing: unknown; has_rooms: boolean; items: unknown[]; needs: unknown[] } | null };
      project_supply_items: { Args: { p_contract: string }; Returns: { name: string; model: string | null; brand: string | null; unit: string; qty: number }[] };
      project_measurements_field: { Args: { p_contract: string }; Returns: { id: string; number: string; status: string; lines: { work_type: string; agreed_area: number; measured_area: number }[]; sent_at: string | null; client_decided_at: string | null; client_note: string | null; created_at: string }[] };
      project_addenda_field: { Args: { p_contract: string }; Returns: { id: string; number: string; title: string; description: string; extra_days: number; status: string; accepted_at: string | null }[] };
      sub_agreement_warranties: { Args: { p_org: string }; Returns: { agreement_id: string; months: number; handover_on: string | null; ends_on: string | null }[] };
      sub_agreement_draft: { Args: { p_agreement: string }; Returns: Json };
      sub_agreement_deliveries: { Args: { p_org: string }; Returns: { agreement_id: string; delivery: string }[] };
      send_sub_agreement: { Args: { p_agreement: string; p_supplies?: string | null; p_starts?: string | null; p_ends?: string | null }; Returns: Json };
      withdraw_sub_agreement: { Args: { p_agreement: string }; Returns: number };
      subcontractor_portal_agreement: { Args: { p_number: string; p_token: string; p_agreement: string }; Returns: Json };
      subcontractor_portal_sign_agreement: { Args: { p_number: string; p_token: string; p_agreement: string; p_version: number; p_action: string; p_name: string | null; p_signature: string | null; p_id_number: string | null; p_remark: string | null; p_ip: string | null; p_user_agent: string | null }; Returns: Json };
      project_subcontractors_field: { Args: { p_contract: string }; Returns: { agreement_id: string; subcontractor_id: string; subcontractor_number: string; name: string; scope: string; basis: "lump" | "per_m2"; quantity_m2: number | null; done_m2: number; done_percent: number; status: "active" | "closed" }[] };
      project_site_list: { Args: { p_org: string }; Returns: { contract_id: string; latitude: number | null; longitude: number | null; own: boolean; source: "project" | "survey" | "client" | null; city: string | null; district: string | null }[] };
      auth_phone_allowed: { Args: { p_phone: string }; Returns: boolean };
      check_rate_limit: { Args: { p_key: string; p_max: number; p_window_seconds: number }; Returns: boolean };
      seed_starter_catalogue: { Args: { p_org: string }; Returns: number };
      run_daily_reminders: { Args: Record<string, never>; Returns: number };
      run_price_reminders: { Args: Record<string, never>; Returns: number };
      auto_confirm_stages: { Args: Record<string, never>; Returns: number };
      submit_purchase_paid: { Args: { p_id: string; p_date: string; p_from: "bank" | "cash" }; Returns: string };
      cash_custody: { Args: { p_org: string }; Returns: { account_id: string; name: string; holder: string; balance: number; at_box: number | null }[] };
      cash_movements: { Args: { p_org: string; p_since: string }; Returns: { day: string; account: "bank" | "cash"; amount: number; kind: import("@/lib/finance/cash").CashMoveKind; number: string | null }[] };
      record_purchase_payment: { Args: { p_purchase: string; p_date: string; p_from: "bank" | "cash"; p_reference?: string | null }; Returns: undefined };
      auth_hook_secret: { Args: { p_name: string }; Returns: string | null };
      portal_bank: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_doc_banks: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_transfer_context: { Args: { p_number: string; p_token: string; p_hash: string | null }; Returns: Json };
      portal_keep_transfer_read: { Args: { p_number: string; p_token: string; p_hash: string; p_read: Json }; Returns: boolean };
      portal_add_transfer_proof: {
        Args: { p_number: string; p_token: string; p_target: string; p_amount: number; p_date: string; p_reference: string | null; p_path: string; p_type: string; p_ai: Json | null; p_flags: string[]; p_ip: string; p_user_agent: string; p_hash: string };
        Returns: string | null;
      };
      confirm_transfer_proof: { Args: { p_id: string; p_record: boolean; p_paid_on: string | null; p_amount: number | null; p_reference: string | null }; Returns: string };
      reject_transfer_proof: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      close_input_vat_period: { Args: { p_org: string; p_period: string; p_recovered: number; p_on: string; p_note: string | null }; Returns: string };
      reopen_input_vat_period: { Args: { p_id: string }; Returns: undefined };
      project_vat_recovered: { Args: { p_org: string }; Returns: { contract_id: string; amount: number }[] };
      sub_vouchers_closed: { Args: { p_org: string }; Returns: { id: string; period: string }[] };
      input_vat_vouchers: {
        Args: { p_org: string };
        Returns: { id: string; /** null on a repair-deduction offset (4هـ-3) */ number: string | null; contract_id: string | null; sub_number: string; sub_name: string; sub_vat: string | null; invoice_number: string | null; invoice_date: string | null; paid_on: string; invoice_set_at: string | null; taxable: number; vat: number; invoice_review: boolean }[];
      };
      run_transfer_reminders: { Args: Record<string, never>; Returns: number };
      run_client_reminders: { Args: Record<string, never>; Returns: number };
      wa_inbound: {
        Args: { p_phone_id: string; p_from: string; p_name: string | null; p_wa_id: string; p_kind: string; p_body: string | null; p_media: Json | null; p_reply_to: string | null; p_at: string | null };
        Returns: { id: string; thread: string; organization: string } | null;
      };
      wa_status: { Args: { p_phone_id: string; p_wa_id: string; p_status: string; p_error: string | null; p_recipient: string | null; p_at: string | null }; Returns: undefined };
      wa_record_out: { Args: { p_org: string; p_phone: string; p_wa_id: string; p_body: string; p_template: string; p_contract: string | null }; Returns: undefined };
      wa_note_sent: { Args: { p_phone_id: string; p_wa_id: string }; Returns: undefined };
      wa_claim_media: { Args: { p_limit: number }; Returns: WaMessageRow[] };
      wa_reply_target: { Args: { p_thread: string }; Returns: { phone: string; open: boolean; organization: string } };
      wa_record_reply: { Args: { p_thread: string; p_user: string; p_body: string; p_wa_id: string }; Returns: string };
      wa_mark_read: { Args: { p_thread: string }; Returns: string | null };
      background_hook_config: { Args: { p_url: string | null }; Returns: string | null };
      claim_deliveries: { Args: { p_channel: "whatsapp" | "push"; p_limit: number }; Returns: NotificationDeliveryRow[] };
      claim_client_messages: { Args: { p_limit: number }; Returns: ClientMessageRow[] };
      qoyod_defer_job: { Args: { p_job: string; p_minutes: number; p_reason: string }; Returns: undefined };
      push_vapid_keys: { Args: { p_public?: string | null; p_private?: string | null }; Returns: Json };
      qoyod_set_key: { Args: { p_org: string; p_key: string }; Returns: undefined };
      qoyod_api_key: { Args: { p_org: string }; Returns: string | null };
      qoyod_backfill: { Args: { p_org: string; p_from: string }; Returns: number };
      qoyod_claim_jobs: { Args: { p_limit: number }; Returns: QoyodJobRow[] };
      qoyod_retry: { Args: { p_org: string; p_job?: string | null }; Returns: number };
      portal_warranty: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_add_maintenance: { Args: { p_number: string; p_token: string; p_body: string; p_photos: string[] }; Returns: string | null };
      portal_confirm_maintenance: { Args: { p_number: string; p_token: string; p_request: string }; Returns: boolean };
      contract_warranties: { Args: { p_org: string }; Returns: { contract_id: string; number: string; client_name: string; handover_at: string | null; warranty_end: string | null }[] };
      portal_contract_terms: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_invoice_docs: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_receipts: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_invoices: { Args: { p_number: string; p_token: string }; Returns: Json };
      create_payroll_run: { Args: { p_org: string; p_month: string }; Returns: string };
      approve_payroll_run: { Args: { p_run: string }; Returns: undefined };
      mark_payroll_paid: { Args: { p_run: string; p_paid_on: string }; Returns: undefined };
      record_client_payment: { Args: { p_payment: string; p_paid_on: string; p_amount: number; p_method: string; p_reference: string | null }; Returns: string };
      record_payment_with_proof: { Args: { p_target: string; p_paid_on: string; p_amount: number; p_reference: string | null; p_path: string; p_type: string; p_hash: string }; Returns: string };
      save_contract_schedule: {
        Args: { p_contract: string; p_start: string; p_duration: number; p_warranty: number; p_notes: string | null; p_payments: { label: string; percent: number; due_event: string }[] };
        Returns: undefined;
      };
      payments_waiting: { Args: { p_org: string; p_contract?: string | null }; Returns: { payment_id: string; waits_for: number }[] };
      payments_late_from: { Args: { p_org: string; p_contract?: string | null }; Returns: { payment_id: string; late_from: string | null }[] };
      service_stage_names: { Args: { p_org: string; p_service: string }; Returns: { name: string; event: string | null }[] };
      ensure_subcontractor: { Args: { p_org: string; p_name: string; p_vat?: string | null; p_cr?: string | null; p_id?: string | null; p_service?: string | null }; Returns: { id: string; matched: "vat" | "cr" | "name" | "picked" | null; created: boolean }[] };
      set_quote_subcontractor: { Args: { p_quote: string; p_subcontractor: string | null; p_terms?: Json | null }; Returns: undefined };
      items_service_stages: { Args: { p_service: string; p_supply?: boolean }; Returns: { seq: number; name: string; payment_event: string | null }[] };
      run_sub_due_reminders: { Args: Record<string, never>; Returns: number };
      run_maintenance_forward_reminders: { Args: Record<string, never>; Returns: number };
      record_sub_backcharge: { Args: { p_request: string; p_sub: string; p_amount: number; p_note?: string | null }; Returns: string };
      decide_sub_backcharge: { Args: { p_id: string; p_approve: boolean }; Returns: undefined };
      cancel_sub_backcharge: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      record_sub_receipt: { Args: { p_agreement: string; p_day: string; p_amount: number; p_method: string; p_reference?: string | null; p_key?: string | null; p_proof_path?: string | null; p_proof_type?: string | null }; Returns: string };
      cancel_sub_receipt: { Args: { p_id: string; p_reason: string }; Returns: string };
      record_sub_credit_note: { Args: { p_agreement: string; p_payment: string; p_number: string; p_date: string; p_net: number; p_vat: number; p_key?: string | null; p_file_path?: string | null; p_file_type?: string | null }; Returns: string };
      record_owner_movement: { Args: { p_org: string; p_kind: string; p_account: string; p_amount: number; p_day: string; p_reference?: string | null; p_note?: string | null; p_due?: string | null; p_key?: string | null }; Returns: string };
      cancel_owner_movement: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      record_cash_transfer: { Args: { p_org: string; p_direction: string; p_amount: number; p_day: string; p_reason: string; p_reference?: string | null; p_key?: string | null }; Returns: string };
      cancel_cash_transfer: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      cancel_custody_voucher: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      run_owner_reminders: { Args: Record<string, never>; Returns: number };
      remove_sub_credit_note: { Args: { p_id: string; p_reason: string }; Returns: undefined };
      sub_credits_expected: { Args: { p_org: string }; Returns: { agreement_id: string; subcontractor_id: string; vat: number; net: number; payment_id: string; invoice_number: string; invoice_date: string }[] };
      sub_credits_closed: { Args: { p_org: string }; Returns: { id: string; period: string }[] };
      input_vat_sub_credits: { Args: { p_org: string }; Returns: { id: string; note_number: string; note_date: string; recorded_at: string; net: number; vat: number; contract_id: string; sub_number: string; sub_name: string; sub_vat: string | null; invoice_number: string | null; payment_number: string }[] };
      subcontractor_portal_receipt: { Args: { p_number: string; p_token: string; p_receipt: string }; Returns: Json };
      subcontractor_portal_backcharges: { Args: { p_number: string; p_token: string }; Returns: Json };
      subcontractor_portal_payment_ack: { Args: { p_number: string; p_token: string; p_voucher: string; p_action: string; p_note: string | null; p_ip: string | null; p_user_agent: string | null }; Returns: Json };
      subcontractor_portal_payment_acks: { Args: { p_number: string; p_token: string }; Returns: Json };
      forward_maintenance: { Args: { p_request: string; p_sub: string; p_body: string; p_photos: string[] }; Returns: string };
      withdraw_maintenance_forward: { Args: { p_forward: string; p_reason: string }; Returns: undefined };
      maintenance_forward_list: {
        Args: { p_org: string };
        Returns: { id: string; maintenance_id: string; subcontractor_id: string; subcontractor_number: string; subcontractor_name: string; body: string; photos: string[]; status: string; visit_on: string | null; decline_reason: string | null; answered_at: string | null; done_photos: string[]; done_at: string | null; withdraw_reason: string | null; withdrawn_at: string | null; created_at: string }[];
      };
      offer_sub_order: { Args: { p_addendum: string; p_sub: string; p_scope: string; p_amount: number; p_includes_vat: boolean }; Returns: string };
      withdraw_sub_order: { Args: { p_order: string; p_reason: string }; Returns: undefined };
      sub_order_list: {
        Args: { p_org: string };
        Returns: { id: string; addendum_id: string; maintenance_id: string | null; contract_id: string; subcontractor_id: string; subcontractor_name: string; subcontractor_number: string; scope: string; amount: number; price_includes_vat: boolean; net: number; vat: number; total: number; cost: number; status: string; answered_at: string | null; decline_reason: string | null; withdraw_reason: string | null; agreement_id: string | null; created_at: string }[];
      };
      subcontractor_portal_orders: { Args: { p_number: string; p_token: string }; Returns: Json };
      subcontractor_portal_answer_order: { Args: { p_number: string; p_token: string; p_order: string; p_accept: boolean; p_reason: string | null }; Returns: boolean };
      maintenance_forward_choices: { Args: { p_org: string }; Returns: { contract_id: string; subcontractor_id: string; number: string; name: string; reachable: boolean; link_live: boolean; scope: string | null; link_extendable: boolean; can_extend: boolean }[] };
      subcontractor_portal_maintenance: { Args: { p_number: string; p_token: string }; Returns: Json };
      subcontractor_portal_forward_target: { Args: { p_number: string; p_token: string; p_forward: string }; Returns: Json };
      subcontractor_portal_answer_maintenance: { Args: { p_number: string; p_token: string; p_forward: string; p_action: string; p_visit: string | null; p_reason: string | null; p_photos: string[] }; Returns: boolean };
      run_sub_payday: { Args: Record<string, never>; Returns: number };
      sub_payday: { Args: { p_org: string }; Returns: number | null };
      apply_service_items: { Args: { p_service: string; p_seen: number; p_ops: Json }; Returns: { added: number; updated: number } };
      create_contract: {
        Args: { p_quote: string; p_start: string; p_duration: number; p_warranty: number; p_notes: string | null; p_payments: { label: string; percent: number; due_event: string }[] };
        Returns: { id: string; number: string };
      };
      claim_push_subscription: { Args: { p_org: string; p_endpoint: string; p_p256dh: string; p_auth: string; p_device: string | null }; Returns: string };
      record_addendum_payment: { Args: { p_addendum: string; p_paid_on: string; p_amount: number; p_method: string; p_reference: string | null }; Returns: string };
      request_contract_payment: { Args: { p_payment: string }; Returns: undefined };
      requestable_payments: { Args: { p_org: string; p_contract?: string | null }; Returns: { payment_id: string }[] };
      save_quote_version: { Args: { p_user: string; p_quote: string; p_payload: Json }; Returns: { id: string; version: number }[] };
      save_new_quote: { Args: { p_user: string; p_new: Json; p_payload: Json }; Returns: { quote_id: string; quote_number: string; version_id: string; version: number }[] };
      save_items_quote: { Args: { p_user: string; p_quote: string | null; p_new: Json | null; p_payload: Json; p_sub: Json | null; p_terms: Json | null }; Returns: { quote_id: string; quote_number: string; version: number; subcontractor_id: string | null }[] };
      link_order_subcontractor: { Args: { p_quote: string; p_sub: Json; p_terms: Json | null }; Returns: undefined };
      qoyod_wake_waiting: { Args: { p_org: string }; Returns: number };
      issue_portal_link: { Args: { p_contract: string; p_token_hash: string; p_expires: string }; Returns: string };
      issue_quote: { Args: { p_quote: string; p_valid_until: string | null }; Returns: undefined };
      project_labour_costs: { Args: { p_org: string }; Returns: { contract_id: string; labour: number }[] };
      team_cost_month: { Args: { p_org: string }; Returns: { monthly: number; allocated: number; to_date: number }[] };
      submit_addendum: { Args: { p_id: string }; Returns: string };
      portal_addenda: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_seen: { Args: { p_number: string; p_token: string }; Returns: boolean };
      portal_addendum_doc: { Args: { p_number: string; p_token: string; p_addendum: string }; Returns: Json };
      portal_accept_addendum: { Args: { p_number: string; p_token: string; p_addendum: string; p_name: string; p_signature: string | null; p_ip: string; p_user_agent: string }; Returns: boolean };
      portal_execution: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_measurements: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_credit_notes: { Args: { p_number: string; p_token: string }; Returns: Json };
      subcontractor_portal_invoice: { Args: { p_number: string; p_token: string; p_doc: string }; Returns: Json };
      backcharge_tax_of: { Args: { p_org: string; p_subs: string[] }; Returns: { subcontractor_id: string; tax: "taxed" | "none" | "no_address"; rate: number }[] };
      issue_subcontractor_link: { Args: { p_sub: string; p_token_hash: string }; Returns: string };
      revoke_subcontractor_links: { Args: { p_sub: string }; Returns: number };
      extend_subcontractor_link: { Args: { p_sub: string }; Returns: { id: string; expires_at: string; changed: boolean } };
      client_message_sub_link: { Args: { p_message: string }; Returns: { found: boolean; until: string | null }[] };
      run_sub_link_reminders: { Args: Record<string, never>; Returns: number };
      subcontractor_portal_view: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_link_single: { Args: { p_number: string; p_token: string }; Returns: boolean };
      issue_share_link: { Args: { p_quote: string | null; p_contract: string | null; p_token_hash: string }; Returns: string };
      subcontractor_portal_voucher: { Args: { p_number: string; p_token: string; p_voucher: string }; Returns: Json };
      set_sub_invoice_file: { Args: { p_payment: string; p_path: string | null; p_type: string | null }; Returns: string | null };
      set_sub_invoice_number: { Args: { p_payment: string; p_number: string; p_vat?: number | null; p_date?: string | null }; Returns: string };
      subcontractor_portal_proof: { Args: { p_number: string; p_token: string; p_voucher: string }; Returns: string | null };
      portal_answer_measurement: {
        Args: { p_number: string; p_token: string; p_measurement: string; p_approve: boolean; p_name: string; p_note: string | null; p_signature: string | null; p_ip: string; p_user_agent: string };
        Returns: boolean;
      };
      measurement_basis: { Args: { p_contract: string }; Returns: Json };
      send_measurement: { Args: { p_id: string }; Returns: undefined };
      record_measurement_refund: { Args: { p_id: string; p_paid_on: string; p_method: string; p_reference: string | null }; Returns: undefined };
      portal_confirm_stage: { Args: { p_number: string; p_token: string; p_stage: string; p_name: string; p_signature: string | null; p_ip: string; p_user_agent: string }; Returns: boolean };
      portal_add_note: { Args: { p_number: string; p_token: string; p_stage: string | null; p_body: string; p_photos: string[] }; Returns: string | null };
      submit_purchase: { Args: { p_id: string }; Returns: string };
      move_stock: { Args: { p_item: string; p_quantity: number; p_from: string | null; p_to: string | null; p_note?: string | null }; Returns: string };
      member_employee_links: {
        Args: { p_org: string };
        Returns: { employee_id: string; full_name: string; job_title: string | null; phone: string | null; user_id: string | null; status: "active" | "on_leave" | "final_exit" }[];
      };
      link_member_employee: { Args: { p_employee: string; p_user: string }; Returns: undefined };
      unlink_employee_account: { Args: { p_employee: string }; Returns: undefined };
      marketer_choices: { Args: { p_org: string }; Returns: { id: string; number: string; name: string; is_active: boolean; commission_percent: number | null }[] };
      record_commission_payment: { Args: { p_commission: string; p_paid_on: string; p_method: string; p_reference?: string | null; p_note?: string | null }; Returns: string };
      issue_marketer_link: { Args: { p_marketer: string; p_token_hash: string }; Returns: string };
      revoke_marketer_links: { Args: { p_marketer: string }; Returns: number };
      marketer_portal_view: { Args: { p_number: string; p_token: string }; Returns: Json };
      marketer_portal_voucher: { Args: { p_number: string; p_token: string; p_voucher: string }; Returns: Json };
      delete_client: { Args: { p_client: string }; Returns: undefined };
      delete_marketer: { Args: { p_marketer: string }; Returns: undefined };
      cancel_sub_payment: { Args: { p_payment: string; p_reason: string }; Returns: string };
      subcontractor_portal_voids: { Args: { p_number: string; p_token: string }; Returns: Json };
      delete_survey: { Args: { p_survey: string }; Returns: undefined };
      delete_quote: { Args: { p_quote: string }; Returns: undefined };
      schedule_roster: { Args: { p_org: string }; Returns: { id: string; full_name: string; job_title: string | null }[] };
      notification_feed: { Args: { p_org: string; p_limit?: number }; Returns: { id: string; kind: string; params: Json; link: string | null; read_at: string | null; created_at: string; project: string | null; unread: number }[] };
      notification_project_of: { Args: { p_id: string }; Returns: string | null };
      client_message_project: { Args: { p_id: string }; Returns: Json | null };
      staff_employee_names: { Args: { p_org: string }; Returns: { user_id: string; full_name: string; job_title: string | null }[] };
      portal_view: { Args: { p_number: string; p_token: string }; Returns: Json };
      portal_accept: { Args: { p_number: string; p_token: string; p_name: string; p_signature: string | null; p_ip: string; p_user_agent: string; p_version?: number | null; p_id_number?: string | null }; Returns: boolean };
      portal_options: { Args: { p_number: string; p_token: string }; Returns: Json };
      issue_quote_link: { Args: { p_quote: string; p_token_hash: string }; Returns: string };
      portal_accept_quote: { Args: { p_number: string; p_token: string; p_name: string; p_ip: string; p_user_agent: string; p_version?: number | null; p_id_number?: string | null }; Returns: boolean };
      portal_request_quote_changes: { Args: { p_number: string; p_token: string; p_note: string; p_ip: string; p_user_agent: string }; Returns: boolean };
      portal_reject_quote: { Args: { p_number: string; p_token: string; p_reason: string | null; p_ip: string; p_user_agent: string }; Returns: boolean };
      seed_pricing_engine: { Args: { p_org: string }; Returns: { products: number; rates: number } };
      seed_employee_cost_items: { Args: { p_org: string }; Returns: number };
      log_event: {
        Args: { p_org: string; p_action: string; p_entity: string; p_entity_id: string; p_details?: Json };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
