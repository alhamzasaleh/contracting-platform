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
  await expect(line).toContainText("من البنك للصندوق");
  // the tile says how the box got to 7,650: written 3,000.00 on 1 December, + 5,000.00, − 350.00 (Sara)
  await expect(page.getByTestId("cash-box")).toContainText(money("3,000.00"));
  await expect(page.getByTestId("cash-box")).toContainText(money("350.00"));
  await expect(page.getByTestId("cash-transfer-totals")).toContainText(money("5,000.00"));
  // the year is named, a side with nothing isn't (Sara, round 2)
  await expect(page.getByTestId("cash-transfer-totals")).toContainText("مجاميع 2026");
  await expect(page.getByTestId("cash-transfer-totals")).not.toContainText("من الصندوق للبنك");
  await expect(line).toContainText("TR-2026-001");
  await expect(line.getByTestId("cash-transfer-amount")).toContainText(money("5,000.00"));
  await expect(page.locator("main .bg-primary")).toHaveCount(1);
});

test("the dialog: each balance after it, a negative source confirmed, cents and a future day refused, a covered day said", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash");
  await page.getByTestId("cash-transfer-record").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "من البنك للصندوق" })).toBeChecked();
  const save = dialog.getByRole("button", { name: "حفظ السند" });
  await dialog.getByTestId("cash-transfer-amount-input").fill("2000");
  await dialog.getByTestId("cash-transfer-reason").fill("نقد لمصاريف الموقع");
  await expect(dialog.getByTestId("cash-transfer-after")).toContainText(money("73,000.00"));
  await expect(dialog.getByTestId("cash-transfer-after")).toContainText(money("9,650.00"));
  await expect(save).toBeEnabled();
  // a custody top-up has its own page: never a voucher too (Munira: counted twice)
  await expect(dialog.getByTestId("cash-transfer-custody-note")).toContainText("صفحة العهد");
  await expect(dialog.getByTestId("cash-transfer-unwritten")).toHaveCount(0);
  // two decimals at most
  await dialog.getByTestId("cash-transfer-amount-input").fill("10.005");
  await expect(dialog).toContainText("الهللات رقمين بعد الفاصلة بس");
  await expect(save).toBeDisabled();
  // a deposit above what the box holds: warned, saved only once confirmed
  await dialog.getByRole("radio", { name: "من الصندوق للبنك" }).click();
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
  // cancelling TR-001 there leaves the box at −1,350: red and confirmed, as when recording (Sara)
  await page.getByTestId("cash-transfer-more").last().click();
  await page.getByTestId("cash-transfer-cancel").click();
  const d2 = page.getByRole("dialog");
  await d2.getByTestId("cash-transfer-cancel-reason").fill("انسجّل مرتين");
  await expect(d2.getByRole("button", { name: "إلغاء السند" })).toBeDisabled();
  await d2.getByTestId("cash-transfer-cancel-negative-ok").check();
  await expect(d2.getByRole("button", { name: "إلغاء السند" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "من الصندوق للبنك" }).click();
  await expect(page.getByTestId("cash-transfer-line")).toHaveCount(1);
});

test("the printed voucher: title by direction, amount in words, two signatures; a cancelled one stamped", async ({ page }) => {
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-001");
  const doc = page.getByTestId("cash-transfer-voucher");
  await expect(doc).toContainText("سند سحب نقدي من البنك إلى الصندوق");
  // the account the cash left (Sara)
  await expect(doc).toContainText("مصرف الراجحي");
  await expect(doc).toContainText("SA03 8000 0000 6080 1016 7519");
  await expect(doc.getByTestId("cash-transfer-voucher-words")).toContainText("خمسة آلاف");
  await expect(doc.getByTestId("cash-transfer-sign-cashier")).toBeVisible();
  await expect(doc.getByTestId("cash-transfer-sign-approver")).toBeVisible();
  // the two signature lines on one level (Sara)
  const y = async (k: string) => (await doc.getByTestId(`cash-transfer-sign-${k}`).boundingBox())!.y;
  expect(Math.abs((await y("cashier")) - (await y("approver")))).toBeLessThan(1);
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-002");
  await expect(page.getByTestId("cash-transfer-voucher")).toContainText("سند إيداع نقدي من الصندوق في البنك");
  await page.goto("/dev/preview/print/cash-transfers/TR-2026-003");
  await expect(page.getByTestId("cash-transfer-void-mark")).toBeVisible();
  await expect(page.getByTestId("cash-transfer-sign-cashier")).toHaveCount(0);
});

test("a box never written: the dialog says the cash total won't show what goes in (Munira)", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash/no-box");
  await expect(page.getByTestId("cash-box")).toContainText("ما انكتب رصيده بعد");
  await expect(page.getByTestId("cash-write-balance")).toHaveAttribute("href", "/dev/preview/dashboard#cash");
  await page.getByTestId("cash-transfer-record").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("cash-transfer-amount-input").fill("1000");
  await expect(dialog.getByTestId("cash-transfer-unwritten")).toContainText("يدخل الصندوق");
  // a deposit takes money out of the box: the total rises instead (Munira)
  await dialog.getByRole("radio", { name: "من الصندوق للبنك" }).click();
  await expect(dialog.getByTestId("cash-transfer-unwritten")).toContainText("الإجمالي يزيد");
});

test("phone 390: the balance tiles stack, one under the other (Sara, round 2)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/preview/reports/cash/more");
  const bank = await page.getByTestId("cash-bank").boundingBox();
  const box = await page.getByTestId("cash-box").boundingBox();
  expect(box!.y).toBeGreaterThan(bank!.y + bank!.height - 1);
});
