import { expect, test } from "@playwright/test";

/**
 * His own page with his VAT (piece 2d, Abdulaziz's sheet): the agreement's value as the staff card shows it,
 * each line's VAT, the totals' VAT, the details his tax invoice needs; nothing on VAT for one not registered.
 */
const flat = (s: string | null) => (s ?? "").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ");

test("a registered subcontractor's page: value 6,900, each line's VAT, totals, the invoice details", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/vat");
  const agreed = flat(await page.getByTestId("sub-agreed").textContent());
  expect(agreed).toMatch(/6,900\.00/);
  expect(agreed).toContain("شامل الضريبة المستحقة");
  await expect(page.getByTestId("work-vat")).toHaveCount(3);
  const vouchers = (await page.getByTestId("voucher-vat").allTextContents()).map(flat);
  expect(vouchers.some((v) => /391\.30.*INV-7781/.test(v))).toBe(true);
  expect(vouchers.some((v) => /508\.70.*\(تقديرية\)/.test(v))).toBe(true);
  expect(flat(await page.getByTestId("sub-total-paid").textContent())).toMatch(/منها تقديرية 508\.70/);
  const card = page.getByTestId("sub-invoice-details");
  await expect(card).toContainText("311111111111113");
  await expect(card.getByTestId("sub-invoice-waiting")).toContainText("SP-2026-011");
});

test("registered after part of his work: «قبل تسجيلك», value 3,150, paid ahead 1,000", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/before-reg");
  await expect(page.getByTestId("work-vat")).toHaveText("بدون ضريبة، قبل تسجيلك في الضريبة");
  expect(flat(await page.getByTestId("sub-agreed").textContent())).toMatch(/3,150\.00/);
});

test("not registered: nothing about VAT on his page", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  await expect(page.getByTestId("sub-item")).toHaveCount(1);
  await expect(page.getByText(/ضريبة/)).toHaveCount(0);
});

test("the statement of a registered subcontractor: a VAT column, estimated marked, value with VAT", async ({ page }) => {
  await page.goto("/dev/preview/print/subcontractors/SC-2026-007/statement");
  const doc = page.getByTestId("sub-statement");
  await expect(doc.getByTestId("statement-vat")).toHaveCount(5);
  await expect(doc.getByTestId("statement-estimated")).toBeVisible();
  expect(flat(await doc.textContent())).toMatch(/6,900\.00/);
});
