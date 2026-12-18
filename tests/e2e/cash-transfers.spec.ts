import { expect, test } from "@playwright/test";

/* «النقدية» (cash sheet piece 1, Abdulaziz's example A): bank 80,000.00 and box 3,000.00 at the end of 01/12/2026;
 * TR-2026-001 draws 5,000.00 into the box on 03/12 → bank 75,000.00; a 350.00 expense from the box → 7,650.00. */
const money = (s: string) => new RegExp(s.replace(/[.,]/g, (c) => `\\u2060?\\${c}\\u2060?`).replace(/ /g, "\\s*"));

test("the tab: both balances now, the voucher listed with its number, one clay button", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash");
  await expect(page.getByRole("link", { name: "النقدية" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("cash-bank")).toContainText(money("75,000.00"));
  await expect(page.getByTestId("cash-box")).toContainText(money("7,650.00"));
  const line = page.getByTestId("cash-transfer-line");
  await expect(line).toHaveCount(1);
  await expect(line).toContainText("سحب نقدي من البنك للصندوق");
  await expect(line).toContainText("TR-2026-001");
  await expect(line.getByTestId("cash-transfer-amount")).toContainText(money("5,000.00"));
  await expect(page.locator("main .bg-primary")).toHaveCount(1);
});

test("the dialog: each balance after it, a negative source confirmed, cents and a future day refused, a covered day said", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash");
  await page.getByTestId("cash-transfer-record").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "سحب نقدي من البنك للصندوق" })).toBeChecked();
  const save = dialog.getByRole("button", { name: "حفظ السند" });
  await dialog.getByTestId("cash-transfer-amount-input").fill("2000");
  await dialog.getByTestId("cash-transfer-reason").fill("تعبئة عهدة المشرف");
  await expect(dialog.getByTestId("cash-transfer-after")).toContainText(money("73,000.00"));
  await expect(dialog.getByTestId("cash-transfer-after")).toContainText(money("9,650.00"));
  await expect(save).toBeEnabled();
  // two decimals at most
  await dialog.getByTestId("cash-transfer-amount-input").fill("10.005");
  await expect(dialog).toContainText("المبلغ بمنزلتين عشريتين بس");
  await expect(save).toBeDisabled();
  // a deposit above what the box holds: warned, saved only once confirmed
  await dialog.getByRole("radio", { name: "إيداع نقدي من الصندوق في البنك" }).click();
  await dialog.getByTestId("cash-transfer-amount-input").fill("8000");
  await expect(dialog.getByTestId("cash-transfer-after")).toContainText(money("350.00"));
  await expect(save).toBeDisabled();
  await dialog.getByTestId("cash-transfer-negative-ok").check();
  await expect(save).toBeEnabled();
  // a day the written balance already covers: said, never blocked
  await dialog.getByTestId("cash-transfer-amount-input").fill("1000");
  await dialog.getByTestId("cash-transfer-day").fill("2026-12-01");
  await expect(dialog.getByTestId("cash-transfer-covered")).toBeVisible();
  await expect(save).toBeEnabled();
  // never after today
  await dialog.getByTestId("cash-transfer-day").fill("2026-12-19");
  await expect(dialog).toContainText("التاريخ ما يكون بعد اليوم");
  await expect(save).toBeDisabled();
});

test("cancelling: the owner, with a reason, names both balances after it; the struck line keeps its reason", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash");
  await page.getByTestId("cash-transfer-more").click();
  await page.getByTestId("cash-transfer-cancel").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("cash-transfer-cancel-what")).toContainText(money("80,000.00"));
  await expect(dialog.getByTestId("cash-transfer-cancel-what")).toContainText(money("2,650.00"));
  await expect(dialog.getByRole("button", { name: "إلغاء السند" })).toBeDisabled();
  await dialog.getByTestId("cash-transfer-cancel-reason").fill("انسجّل مرتين");
  await expect(dialog.getByRole("button", { name: "إلغاء السند" })).toBeEnabled();
  await page.goto("/dev/preview/reports/cash/more");
  await expect(page.getByTestId("cash-transfer-cancelled")).toContainText("انسجّل مرتين");
  await page.getByRole("radio", { name: "إيداع في البنك" }).click();
  await expect(page.getByTestId("cash-transfer-line")).toHaveCount(1);
});

test("the printed voucher: title by direction, amount in words, two signatures; a cancelled one stamped", async ({ page }) => {
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-001");
  const doc = page.getByTestId("cash-transfer-voucher");
  await expect(doc).toContainText("سند سحب نقدي من البنك إلى الصندوق");
  await expect(doc.getByTestId("cash-transfer-voucher-words")).toContainText("خمسة آلاف");
  await expect(doc.getByTestId("cash-transfer-sign-cashier")).toBeVisible();
  await expect(doc.getByTestId("cash-transfer-sign-approver")).toBeVisible();
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-002");
  await expect(page.getByTestId("cash-transfer-voucher")).toContainText("سند إيداع نقدي من الصندوق في البنك");
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-003");
  await expect(page.getByTestId("cash-transfer-void-mark")).toBeVisible();
  await expect(page.getByTestId("cash-transfer-sign-cashier")).toHaveCount(0);
});
