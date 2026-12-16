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
  expect(agreed).toContain("شامل الضريبة");
  await expect(page.getByTestId("work-vat")).toHaveCount(3);
  const vouchers = (await page.getByTestId("voucher-vat").allTextContents()).map(flat);
  expect(vouchers.some((v) => /391\.30.*INV-7781/.test(v))).toBe(true);
  expect(vouchers.some((v) => /508\.70.*بانتظار فاتورتك/.test(v))).toBe(true);
  expect(flat(await page.getByTestId("sub-total-paid").textContent())).toMatch(/منها ضريبة 900\.00/);
  await expect(page.getByText("تقديرية")).toHaveCount(0);
  const card = page.getByTestId("sub-invoice-details");
  await expect(card).toContainText("311111111111113");
  await expect(card.getByTestId("sub-invoice-waiting")).toContainText("SP-2026-011");
  expect(flat(await card.getByTestId("sub-invoice-write").textContent())).toMatch(/3,391\.30[\s\S]*508\.70[\s\S]*3,900\.00/);
});

test("registered after part of his work: «قبل تسجيلك», value 3,150, paid ahead 1,000", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/before-reg");
  await expect(page.getByTestId("work-vat")).toHaveText("بدون ضريبة، قبل تسجيلك في الضريبة");
  // what to write on his invoice: the voucher's own breakdown (Sara, 2d)
  expect(flat(await page.getByTestId("sub-invoice-write").textContent())).toMatch(/2,000\.00[\s\S]*869\.57[\s\S]*130\.43[\s\S]*3,000\.00/);
  expect(flat(await page.getByTestId("sub-agreed").textContent())).toMatch(/3,150\.00/);
});

test("not registered: nothing about VAT on his page", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  await expect(page.getByTestId("sub-item")).toHaveCount(1);
  await expect(page.getByText(/ضريبة/)).toHaveCount(0);
});

test("the statement of a registered subcontractor: a VAT column, estimated marked, value with VAT", async ({ page }) => {
  await page.goto("/dev/preview/print/subcontractors/SC-2026-010/statement");
  const doc = page.getByTestId("sub-statement");
  await expect(doc.getByTestId("statement-vat")).toHaveCount(5);
  await expect(doc.getByTestId("statement-estimated")).toBeVisible();
  await expect(doc.getByTestId("statement-invoice")).toHaveCount(2);
  expect(flat(await doc.textContent())).toMatch(/6,900\.00/);
});
