import { expect, test } from "@playwright/test";

/*
 * Paying a subcontractor safely (reviews of Dec 2026, Abdulaziz's sheet piece 1): the words for his
 * money are the same everywhere, work done is deleted only after saying what it does to his account,
 * a day after today is said in the dialog, and a voucher of the same amount on the same day is named.
 */
test("his card: work done, paid, still owed to him; deleting work asks first with the figures after it", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  const card = page.getByTestId("sub-agreement").first();
  await expect(card.getByText("قيمة الأعمال المنفذة")).toBeVisible();
  await expect(card.getByText("الرصيد المستحق")).toBeVisible();
  // SC-2026-001: 160 m² (2,400) on 22 Nov
  await card.getByTestId("delete-work").first().click();
  const confirm = page.getByTestId("delete-work-confirm");
  await expect(confirm).toContainText("2,400.00");
  await expect(confirm).toContainText(/بعد الحذف: قيمة الأعمال المنفذة \u200f?1,800\.00/);
  // going back changes nothing
  await page.getByRole("button", { name: "رجوع" }).click();
  await expect(confirm).toHaveCount(0);
});

test("the payment dialog names a voucher of the same amount on the same day, and refuses a day after today", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  const card = page.getByTestId("sub-agreement").first();
  await card.getByRole("button", { name: "تسجيل دفعة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("الرصيد المستحق");
  // SP-2026-001: 1,800 on 22 Nov
  await dialog.getByLabel("التاريخ").fill("2026-11-22");
  await dialog.getByLabel("المبلغ").fill("1800");
  await expect(dialog.getByTestId("pay-twin")).toContainText("SP-2026-001");
  // the bank balance entered on the home page is of 25 Nov: this payment isn't counted in it
  await expect(dialog.getByTestId("pay-before-balance")).toContainText("رصيد البنك");
  // cash with no box balance entered yet: the bank balance's day still applies (Abdulaziz's match, Dec 2026)
  await dialog.getByRole("radio", { name: "نقداً" }).click();
  await expect(dialog.getByTestId("pay-before-balance")).toContainText("رصيد البنك");
  await dialog.getByLabel("التاريخ").fill("2099-01-01");
  await expect(dialog.getByText("التاريخ ما يكون بعد اليوم")).toBeVisible();
});

test("his page speaks to him", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  await expect(page.getByText("قيمة أعمالك المنفذة").first()).toBeVisible();
  await expect(page.getByText("رصيدك المستحق").first()).toBeVisible();
  await expect(page.getByText(/المستحق (له|لك)/)).toHaveCount(0);
});

test("the owner cancels a voucher only with a reason; a cancelled one stays listed and printed «ملغى»", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  const card = page.getByTestId("sub-agreement").first();
  // SP-2026-003 was cancelled: listed with its reason, its amount struck through
  await expect(card.getByTestId("voucher-cancelled").first()).toBeVisible();
  await expect(card).toContainText(/مكرر، نفس حوالة SP-\u2060?2026-\u2060?001/);
  // the cancel sits behind the voucher's «⋯» (Sara: never one tap from a destructive action)
  await card.getByTestId("voucher-more").first().click();
  await page.getByRole("menuitem", { name: "إلغاء السند" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("cancel-voucher-confirm")).toContainText(/بعد الإلغاء: إجمالي المدفوع/);
  const submit = dialog.getByRole("button", { name: "إلغاء السند" });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("سبب الإلغاء").fill("سند مكرر");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/dev/preview/print/sub-payments/SP-2026-003");
  await expect(page.getByTestId("voucher-cancelled-stamp")).toContainText("سند ملغى");
  await expect(page.getByTestId("voucher-void-mark")).toBeVisible();
  // no account lines on a cancelled voucher, and no signature line for the receiver
  await expect(page.getByTestId("voucher-account")).toHaveCount(0);
});
