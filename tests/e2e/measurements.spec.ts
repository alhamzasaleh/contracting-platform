import { expect, test } from "@playwright/test";

/*
 * Measurement sheets (owner, Nov 2026): staff record the actual m² per work type, the client signs or comments
 * on his page, the difference (contract price per m², discount, VAT) is settled in the final payment.
 */
test("project page: the sheets, the client's comment, edit with a live difference", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail");
  const card = page.locator("#measurements");
  await expect(card.getByText("كشوف القياس", { exact: true })).toBeVisible();
  await expect(card.getByText("وقّعه العميل")).toBeVisible();
  await expect(card.getByText(/القواطع 41 م²/)).toBeVisible();
  // the settlement payment is listed with the project's payments
  await expect(page.getByText("4. تسوية الأمتار")).toBeVisible();
  await card.getByRole("button", { name: "تعديل", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/قواطع/).fill("39");
  // owner, Dec 2026: fewer m² than the contract are never deducted (the client keeps the contract's m²)
  await expect(dialog.getByTestId("less-not-charged")).toBeVisible();
  await expect(dialog.getByText("المبلغ المخصوم للعميل")).toHaveCount(0);
  // +2 m² × 95 = 190 · VAT 15 % → 218.50 added to the final payment
  await dialog.getByLabel(/قواطع/).fill("42");
  await expect(dialog.getByText("المبلغ الإضافي على العميل")).toBeVisible();
  await expect(dialog.getByText(/218\.50/)).toBeVisible();
});

test("client page: the sheet is read first, then signed — or a comment is sent", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  // a stage to confirm comes first (taken as received after two working days); the line counts the rest
  await expect(page.getByTestId("portal-now")).toHaveAttribute("data-now", "confirm");
  await expect(page.getByTestId("portal-now-more")).toBeVisible();
  const target = (await page.getByTestId("portal-now-go").getAttribute("href"))!;
  expect(target).toBe("#stage-w4"); // the primer stage, waiting for him
  await page.getByTestId("portal-now-go").click();
  await expect(page.locator(target)).toBeInViewport();
  const box = page.locator("#measurements");
  await box.scrollIntoViewIfNeeded();
  await expect(box.getByRole("button", { name: "أوافق وأوقّع" })).toBeDisabled(); // no signature yet
  await box.getByRole("button", { name: "عندي ملاحظة" }).click();
  await expect(box.getByLabel("اكتب ملاحظتك على القياس")).toBeVisible();
  await expect(box.getByRole("button", { name: "إرسال الملاحظة" })).toBeDisabled();
});

test("printed sheet: agreed vs actual, the difference and the client's signature", async ({ page }) => {
  await page.goto("/dev/preview/print/measurements/MS-2026-001");
  await expect(page.getByText("كشف قياس الأعمال المنفذة")).toBeVisible();
  await expect(page.getByText("المبلغ الإضافي على العميل")).toBeVisible();
  await expect(page.getByText(/وقّعه م\. خالد/)).toBeVisible();
});

test("contract page: the value after the quantity settlement", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  await expect(page.getByText("قيمة العقد بعد تسوية الأمتار (شامل الضريبة)")).toBeVisible();
  await expect(page.getByRole("link", { name: "كشوف القياس في تبويب التنفيذ" })).toHaveAttribute("href", "/dev/preview/projects/C-2026-004?tab=execution#measurements");
});

test("owed to the client: the amount is said and finance records the payment back", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail-credit");
  await expect(page.getByText(/مبلغ مستحق للعميل من تسوية الأمتار/)).toBeVisible();
  await page.getByRole("button", { name: "تسجيل صرف المبلغ للعميل" }).click();
  await expect(page.getByRole("dialog").getByText(/MS-2026-003/)).toBeVisible();
});

test("lump-sum contract: no measurement sheet", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail-lump");
  await expect(page.getByText("العقد بمبلغ مقطوع، ما فيه تسوية أمتار.")).toBeVisible();
  await expect(page.getByRole("button", { name: "كشف قياس جديد" })).toHaveCount(0);
});

test("client page: the payments after the settlement (handed over, sheet signed)", async ({ page }) => {
  await page.goto("/dev/preview/portal/warranty");
  await expect(page.getByText("الدفعات بعد تسوية الأمتار").first()).toBeVisible();
});

test("client page: a credit note from a sheet signed before Dec 2026", async ({ page }) => {
  await page.goto("/dev/preview/portal/credit-note");
  await expect(page.getByRole("heading", { name: "الإشعارات الدائنة" })).toBeVisible();
  await expect(page.getByText("CN-2026-001").first()).toBeVisible();
});

test("credit note document", async ({ page }) => {
  await page.goto("/dev/preview/print/credit-notes/CN-2026-001");
  await expect(page.getByText("إشعار دائن ضريبي")).toBeVisible();
  await expect(page.getByText("INV-2026-009")).toBeVisible();
});
