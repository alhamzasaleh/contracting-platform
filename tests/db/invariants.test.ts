import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAdmin, closePool, resetDatabase } from "./db";

/**
 * Whole-database security invariants (§7). A new migration that forgets RLS,
 * search_path, or opens a function to anonymous callers fails here.
 */
beforeAll(resetDatabase);
afterAll(closePool);

const rows = (sql: string) => asAdmin((q) => q<{ name: string }>(sql)).then((r) => r.rows.map((x) => x.name).sort());

// SECURITY DEFINER functions signed-in users may call — each checks permissions itself.
// Adding one here means you reviewed its checks.
const AUTHENTICATED_DEFINER = [
  "accept_pending_invitations", "wa_reply_target", "wa_mark_read", "approve_payroll_run", "confirm_transfer_proof", "reject_transfer_proof", "record_payment_with_proof", "can_create_organization", "claim_push_subscription", "close_input_vat_period", "reopen_input_vat_period", "confirm_service_request", "contract_warranties", "create_organization", "create_payroll_run",
  "cancel_sub_payment", "set_sub_invoice_number", "set_sub_invoice_file", "delete_client", "delete_marketer", "delete_quote", "delete_survey",
  "issue_marketer_link", "issue_portal_link", "issue_quote", "issue_quote_link", "ensure_subcontractor", "set_quote_subcontractor", "items_service_stages", "marketer_choices", "mark_payroll_paid", "move_stock", "my_permissions", "project_labour_costs", "project_vat_recovered", "input_vat_vouchers", "sub_vouchers_closed", "project_site_list", "project_contracts", "project_quantities", "project_supply_items", "project_measurements_field", "project_addenda_field", "project_subcontractors_field", "sub_agreement_warranties", "sub_payday", "forward_maintenance", "withdraw_maintenance_forward", "record_sub_backcharge", "decide_sub_backcharge", "cancel_sub_backcharge", "backcharge_tax_of", "record_sub_receipt", "cancel_sub_receipt", "record_owner_movement", "cancel_owner_movement", "record_cash_transfer", "cancel_cash_transfer", "record_sub_credit_note", "remove_sub_credit_note", "sub_credits_expected", "offer_sub_order", "withdraw_sub_order", "sub_order_list", "input_vat_sub_credits", "sub_credits_closed", "maintenance_forward_list", "maintenance_forward_choices", "maintenance_costs", "inventory_move_costs", "project_stage_sync", "reset_project_site", "resync_project_stages", "survey_contracts", "qoyod_backfill", "quote_version_quantities", "quote_selections", "quote_version_facts", "pricing_template_choices", "qoyod_retry", "qoyod_set_key", "qoyod_wake_waiting",
  "record_addendum_payment", "record_client_payment", "record_commission_payment", "record_measurement_refund", "send_measurement", "measurement_basis", "issue_subcontractor_link", "extend_subcontractor_link", "send_sub_agreement", "withdraw_sub_agreement", "sub_agreement_draft", "sub_agreement_deliveries", "revoke_subcontractor_links", "issue_share_link", "revoke_marketer_links", "record_purchase_payment", "submit_purchase_paid", "cash_movements", "cash_custody", "cancel_custody_voucher", "reject_service_request", "request_contract_payment", "requestable_payments", "save_contract_schedule", "service_stage_names", "payments_waiting", "payments_late_from",
  "link_member_employee", "member_employee_links", "schedule_roster", "staff_employee_names", "notification_feed", "unlink_employee_account", "seed_employee_cost_items", "set_site_services", "seed_pricing_engine", "seed_starter_catalogue", "submit_addendum", "submit_purchase", "team_cost_month",
];

// private SECURITY DEFINER helpers (not trigger functions) signed-in users can execute — RLS
// policies and invoker triggers call them as the user. Each answers only about the caller's own
// organizations (membership filter, or auth.uid()-based). Adding one here means you checked that.
const AUTHENTICATED_PRIVATE_DEFINER = [
  "contract_state",
  "agreement_contract", "can_access_contract", "contract_site", "has_permission", "is_member", "is_owner",
        "items_service_ok", "member_permissions",
  "purchase_contract", "quote_has_open_approvals", "quote_status", "quote_version_total", "shares_organization",
  "stage_deadline_for",
  // the audit log's rules: what the caller himself may read (his own memberships), and whether he sees a row's projects
  "audit_visible", "audit_row_project_ok",
  // piece 5ب: a staff edit of an agreement withdraws the version waiting for his signature (checks purchases.manage + project)
  "sub_agreement_withdraw_edited",
  // «توريد فقط» (Dec 2026): the stage trigger (security invoker) asks whether the order is supply only — a boolean, nothing else
  "is_supply_only",
];

describe("security invariants", () => {
  it("every public table has row level security", async () => {
    expect(await rows("select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity")).toEqual([]);
  });

  it("anonymous callers have no table privileges", async () => {
    expect(await rows("select distinct table_name as name from information_schema.role_table_grants where grantee = 'anon' and table_schema in ('public','private')")).toEqual([]);
  });

  it("no public function is callable by anonymous callers", async () => {
    expect(await rows("select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')")).toEqual([]);
  });

  it("every SECURITY DEFINER function pins its search_path", async () => {
    expect(
      await rows(
        "select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosecdef and n.nspname in ('public','private') and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')",
      ),
    ).toEqual([]);
  });

  it("signed-in users can call only the reviewed SECURITY DEFINER functions", async () => {
    expect(await rows("select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')")).toEqual(
      [...AUTHENTICATED_DEFINER].sort(),
    );
  });

  it("signed-in users can call only the reviewed private SECURITY DEFINER helpers", async () => {
    expect(
      await rows(
        "select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.prosecdef and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')",
      ),
    ).toEqual([...AUTHENTICATED_PRIVATE_DEFINER].sort());
  });

  it("the private schema is not reachable by signed-in users", async () => {
    expect(await rows("select distinct table_name as name from information_schema.role_table_grants where grantee = 'authenticated' and table_schema = 'private'")).toEqual([]);
  });
});
