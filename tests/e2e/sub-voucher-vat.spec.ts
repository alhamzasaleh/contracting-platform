import { expect, test } from "@playwright/test";

/* Piece 2b (Saleh, Dec 2026): each voucher carries his VAT; his tax invoice number is optional. */
test("a registered subcontractor's payment asks for his tax invoice number; one who isn't, doesn't", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("pay-vat")).toContainText("F-4471");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  // asked once an amount carrying his VAT is typed (Sara, round 4)
  await expect(page.getByRole("dialog").getByTestId("pay-invoice")).toHaveCount(0);
  await page.getByRole("dialog").getByTestId("pay-amount").fill("1150");
  await expect(page.getByRole("dialog").getByTestId("pay-invoice")).toBeVisible();
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByTestId("pay-amount").fill("1150");
  await expect(page.getByRole("dialog").getByTestId("pay-invoice")).toHaveCount(0);
});

test("the printed voucher splits the amount and names his invoice", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-002");
  const vat = page.getByTestId("voucher-vat");
  await expect(vat).toContainText(/2,413\.04/);
  await expect(vat).toContainText(/361\.96/);
  await expect(page.getByText("F-4471")).toBeVisible();
});

test("a payment with VAT and no invoice is flagged and takes his invoice number later (Sara / Munira)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-005");
  const line = page.getByTestId("pay-no-invoice");
  await expect(line).toContainText("بدون فاتورة ضريبية");
  await line.getByTestId("add-invoice").click();
  const dialog = page.getByRole("dialog");
  // the dialog names the voucher it writes on (Sara, round 2)
  await expect(dialog).toContainText("SP-2026-004");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await dialog.getByTestId("add-invoice-input").fill("F-٤٤٨٠");
  await expect(dialog).toContainText(/ينحفظ: \u2066?F-4480/);
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
  // his invoice's own date (Saleh, Dec 2026): the payment day until typed
  await expect(dialog.getByTestId("add-invoice-date")).toHaveValue("2026-12-12");
});

test("paying with his invoice number asks its date too, the payment day until changed (Saleh, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("pay-amount").fill("1150");
  await expect(dialog.getByTestId("pay-invoice-date")).toHaveCount(0);
  await dialog.getByTestId("pay-invoice").fill("F-77");
  const date = dialog.getByTestId("pay-invoice-date");
  await expect(date).toBeVisible();
  const paid = await dialog.locator('input[type="date"]').first().inputValue();
  await expect(date).toHaveValue(paid);
});

test("the voucher prints his invoice's date", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-008");
  await expect(page.getByText("تاريخ فاتورة المقاول")).toBeVisible();
});

test("the payment dialog says the VAT in it as the amount is typed, his invoice number right under it", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  // nothing said before an amount is typed (Sara: «بدون ضريبة» read as «not registered»)
  await expect(dialog.getByText(/منها ضريبة|بدون ضريبة/)).toHaveCount(0);
  await dialog.getByTestId("pay-amount").fill("1150");
  await expect(dialog.getByText(/منها ضريبة تقريباً/)).toContainText(/150\.00/);
  await expect(dialog.getByText("رقم الحوالة أو الشيك")).toBeVisible();
});

test("a cancelled voucher prints no VAT lines", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-006");
  await expect(page.getByTestId("voucher-cancelled-stamp")).toBeVisible();
  await expect(page.getByTestId("voucher-vat")).toHaveCount(0);
});

test("a voucher with VAT prints on one A4 page with its signatures, iPad margins too (Sara, rounds 2–3)", async ({ page }) => {
  // A4 with 15 mm margins each side: 180 × 267 mm ≈ 680 × 1009 px
  for (const n of ["SP-2026-002", "SP-2026-004", "SP-2026-008"]) {
    await page.setViewportSize({ width: 680, height: 1009 });
    await page.goto(`/dev/preview/print/sub-payments/${n}`);
    await page.emulateMedia({ media: "print" });
    const h = await page.getByTestId("sub-voucher").evaluate((a) => a.getBoundingClientRect().height);
    expect(h, n).toBeLessThanOrEqual(1009);
    // the clay corner never covers the title (Sara, round 4)
    const overlap = await page.getByTestId("sub-voucher").evaluate((a) => {
      const c = a.querySelector("span[aria-hidden].bg-clay")!.getBoundingClientRect();
      const title = a.querySelector("[data-testid=doc-title]")!.getBoundingClientRect();
      return !(c.right <= title.left || c.left >= title.right || c.bottom <= title.top || c.top >= title.bottom);
    });
    expect(overlap, n).toBe(false);
  }
});
test("part of a voucher taxable: the rest is printed apart", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-004");
  const vat = page.getByTestId("voucher-vat");
  await expect(vat).toContainText("غير خاضع للضريبة");
  await expect(vat).toContainText(/869\.57/);
  // no tax invoice of his yet: the VAT is marked estimated (Saleh, Dec 2026)
  await expect(page.getByTestId("voucher-vat-estimated")).toBeVisible();
  await expect(vat).toContainText("(تقديرية)");
});

test("«(شامل الضريبة)» only when the work done carries VAT (Sara, round 3)", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-004");
  await expect(page.getByTestId("voucher-account")).not.toContainText("شامل الضريبة");
  await page.goto("/dev/preview/print/sub-payments/SP-2026-002");
  await expect(page.getByTestId("voucher-account")).toContainText("شامل الضريبة");
});

test("his invoice number is corrected or removed from the voucher's «⋯» (Sara, round 3)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByTestId("voucher-more").first().click();
  await page.getByTestId("edit-invoice").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("add-invoice-input")).toHaveValue("F-4471");
  await expect(dialog.getByTestId("remove-invoice")).toBeVisible();
});

test("a registered subcontractor's payment covering his work before registration says why it has no VAT", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-002");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("pay-amount").fill("500");
  await expect(dialog.getByText("بدون ضريبة: يغطي أعمالاً قبل تسجيله")).toBeVisible();
  // and no tax invoice asked for a payment without VAT (Sara, round 4)
  await expect(dialog.getByTestId("pay-invoice")).toHaveCount(0);
});

test("his invoice's VAT: filled with the estimate once his number is typed, corrected by hand, capped (Saleh, «أ»)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("pay-amount").fill("1150");
  await expect(dialog.getByTestId("pay-invoice-vat")).toHaveCount(0);
  await dialog.getByTestId("pay-invoice").fill("F-5001");
  const vat = dialog.getByTestId("pay-invoice-vat");
  await expect(vat).toBeVisible();
  await expect(vat).not.toHaveValue("");
  // the amount's line names his invoice's VAT, not a second estimate (Sara)
  await vat.fill("120");
  await expect(dialog).toContainText(/منها ضريبة فاتورته \u200f?120\.00/);
  // until edited the field holds our estimate: the amount's line says so (Sara, round 12)
  // empty is never taken as 0 (Sara)
  await vat.fill("");
  await expect(dialog).toContainText("اكتب ضريبة فاتورته (0 إذا ما فيها ضريبة)");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  // more than 1150 can hold at 15 % (150.00): refused before sending, with the figure
  await vat.fill("150.01");
  await expect(dialog).toContainText(/تتجاوز أقصى ضريبة يحملها مبلغ السند \(\u200f?150\.00/);
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await vat.fill("120");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
});

test("work changed after his invoice: the review compares his invoice with its work now; keep it as it is, capped like the payment (Sara)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  const flag = page.getByTestId("pay-invoice-review");
  await expect(flag).toContainText("تغيّرت ضريبة الأعمال");
  await flag.getByTestId("add-invoice").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("مراجعة فاتورته");
  await expect(dialog.getByTestId("invoice-compare")).toContainText(/361\.96.*320\.87/);
  // his invoice above the work's VAT now: a credit note for the difference; no field takes the focus (Sara, round 12)
  await expect(dialog.getByTestId("invoice-diff")).toContainText(/41\.09.*إشعاراً دائناً/);
  await expect(dialog.getByTestId("add-invoice-input")).not.toBeFocused();
  await expect(dialog.getByTestId("add-invoice-vat")).toHaveValue(/361\.96/);
  await expect(dialog.getByRole("button", { name: "اعتمدها كما هي" })).toBeEnabled();
  // 2,775 holds at most 361.96
  await dialog.getByTestId("add-invoice-vat").fill("9999");
  await expect(dialog).toContainText(/تتجاوز أقصى ضريبة يحملها مبلغ السند \(\u200f?361\.96/);
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
});
