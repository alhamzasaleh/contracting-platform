import { expect, test } from "@playwright/test";

/* «جاري المالك» (piece 5د-1, Abdulaziz's sheet): the fixed example — bank 85,000.00 and box 3,200.00 at the end
 * of 01/12/2026, then OD-2026-001…005 (criteria 1–6); bank now 89,000.00, box 1,200.00. */
const money = (s: string) => new RegExp(s.replace(/[.,]/g, (c) => `\\u2060?\\${c}\\u2060?`).replace(/ /g, "\\s*"));

test("the head: what he owes, the year's totals, one clay button (criteria 4, 7, 14)", async ({ page }) => {
  await page.goto("/dev/preview/reports/owner");
  await expect(page.getByRole("link", { name: "جاري المالك" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("owner-owed")).toContainText(money("8,000.00"));
  await expect(page.getByTestId("owner-advances")).toContainText("OD-2026-003");
  await expect(page.getByTestId("owner-advances")).not.toContainText("OD-2026-002");
  await expect(page.getByTestId("owner-total-drawing")).toContainText(money("20,000.00"));
  await expect(page.getByTestId("owner-total-advance")).toContainText(money("12,000.00"));
  await expect(page.getByTestId("owner-total-repay")).toContainText(money("4,000.00"));
  await expect(page.getByTestId("owner-total-deposit")).toContainText(money("30,000.00"));
  await expect(page.locator("main .bg-primary")).toHaveCount(1);
  // newest first; «سلف» shows advances and their repayments
  await expect(page.getByTestId("owner-line").first()).toContainText("OD-2026-005");
  await page.getByRole("radio", { name: "سلف", exact: true }).click();
  await expect(page.getByTestId("owner-line")).toHaveCount(3);
});

test("the dialog: balance after it, a repayment above what he owes, the typed day, a negative box (criteria 1, 5, 8, 9)", async ({ page }) => {
  await page.goto("/dev/preview/reports/owner");
  await page.getByTestId("owner-record").click();
  const dialog = page.getByRole("dialog");
  // «سحب من الأرباح» first and chosen
  await expect(dialog.getByRole("radio", { name: "سحب من الأرباح" })).toBeChecked();
  await dialog.getByTestId("owner-amount-input").fill("20000");
  // «now → after», under the bank / box choice (Sara, 5د-1)
  await expect(dialog.getByTestId("owner-after")).toContainText(money("89,000.00"));
  await expect(dialog.getByTestId("owner-after")).toContainText(money("69,000.00"));
  // never next to an amount that is wrong
  await dialog.getByTestId("owner-amount-input").fill("100.005");
  await expect(dialog).toContainText("المبلغ بمنزلتين عشريتين بس");
  await expect(dialog.getByTestId("owner-after")).toHaveCount(0);
  // repayment above what he owes: refused before sending, the figure named
  await dialog.getByRole("radio", { name: "إرجاع سلفة" }).click();
  await dialog.getByTestId("owner-amount-input").fill("9000");
  await expect(dialog).toContainText("الباقي عليك");
  await expect(dialog).toContainText(money("8,000.00"));
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeDisabled();
  await expect(dialog.getByTestId("owner-after")).toHaveCount(0);
  // never before the oldest advance still owed (08/12)
  await dialog.getByTestId("owner-amount-input").fill("1000");
  await dialog.getByTestId("owner-day").fill("2026-12-05");
  await expect(dialog).toContainText("الإرجاع ما يكون قبل يوم السلفة");
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeDisabled();
  await dialog.getByTestId("owner-day").fill("2026-12-17");
  // on the typed balance's day: already in it, nothing moves (warned, not blocked)
  await dialog.getByRole("radio", { name: "سحب من الأرباح" }).click();
  await dialog.getByTestId("owner-amount-input").fill("1000");
  await dialog.getByTestId("owner-day").fill("2026-12-01");
  await expect(dialog.getByTestId("owner-covered")).toContainText("يشملها");
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeEnabled();
  // an advance of 1,500.00 from the box (1,200.00): warned, never blocked
  await dialog.getByTestId("owner-day").fill("2026-12-17");
  await dialog.getByRole("radio", { name: "سلفة", exact: true }).click();
  await dialog.getByRole("radio", { name: "الصندوق" }).click();
  await dialog.getByTestId("owner-amount-input").fill("1500");
  await expect(dialog.getByTestId("owner-after")).toContainText(/300\.00/);
  // saved only once confirmed (criterion 9)
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeDisabled();
  await dialog.getByTestId("owner-negative-ok").check();
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeEnabled();
  // the back-by date never before the advance's day
  await dialog.getByTestId("owner-due").fill("2026-12-10");
  await expect(dialog).toContainText("تاريخ الرجوع ما يكون قبل يوم السلفة");
  await expect(dialog.getByRole("button", { name: "تسجيل" })).toBeDisabled();
});

test("cancelling: an advance a repayment relies on asks for the repayment first (criterion 11)", async ({ page }) => {
  await page.goto("/dev/preview/reports/owner");
  await page.getByTestId("owner-line").filter({ hasText: "OD-2026-003" }).getByTestId("owner-more").click();
  const menu = page.getByRole("menu");
  await expect(menu.getByTestId("owner-cancel")).toHaveAttribute("data-disabled", "");
  await expect(menu.getByTestId("owner-repay-first")).toContainText("OD-2026-004");
  await page.keyboard.press("Escape");
  await page.getByTestId("owner-line").filter({ hasText: "OD-2026-005" }).getByTestId("owner-more").click();
  await page.getByRole("menu").getByTestId("owner-cancel").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "إلغاء السند" })).toBeDisabled();
  // what it is and what cancelling it does, before confirming (Sara, 5د-1)
  await expect(dialog.getByTestId("owner-cancel-what")).toContainText("إيداع");
  await expect(dialog.getByTestId("owner-cancel-what")).toContainText(money("30,000.00"));
  await expect(dialog.getByTestId("owner-cancel-balance")).toContainText(money("59,000.00"));
  await dialog.getByTestId("owner-cancel-reason").fill("انسجّل مرتين");
  await expect(dialog.getByRole("button", { name: "إلغاء السند" })).toBeEnabled();
});

test("the printed voucher: out / in titles, the amount in words, a cancelled one stamped (criterion 19)", async ({ page }) => {
  await page.goto("/dev/preview/reports/owner");
  await expect(page.getByTestId("owner-voucher-link").first()).toHaveAttribute("href", "/dev/preview/print/owner/OD-2026-005");
  await page.goto("/dev/preview/print/owner/OD-2026-001");
  const doc = page.getByTestId("owner-voucher");
  await expect(doc).toContainText("سند صرف للمالك");
  await expect(doc).toContainText("سحب من الأرباح");
  await expect(page.getByTestId("owner-voucher-words")).toContainText("عشرون ألف");
  await expect(page.getByTestId("owner-voucher-sign")).toBeVisible();
  await page.goto("/dev/preview/print/owner/OD-2026-004");
  await expect(page.getByTestId("owner-voucher")).toContainText("سند قبض من المالك");
  await page.goto("/dev/preview/print/owner/OD-2026-009");
  await expect(page.getByTestId("owner-void-mark")).toBeVisible();
  await expect(page.getByTestId("owner-voucher")).toContainText("انسجّل مرتين");
  await expect(page.getByTestId("owner-voucher-sign")).toHaveCount(0);
});

test("Sara, 5د-1: the filter fits a phone, a cancelled line, the empty list, totals of every year", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  // every filter choice keeps its label inside its own box, Arabic and English (Sara: «Advances» needs 75 px)
  for (const [lang, name] of [["en", "Show"], ["ar", "عرض"]] as const) {
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: lang, url: baseURL! }]);
    await page.goto("/dev/preview/reports/owner/cancelled");
    for (const r of await page.getByRole("radiogroup", { name }).getByRole("radio").all()) {
      const fits = await r.evaluate((b) => [...b.querySelectorAll("span span")].every((s) => (s as HTMLElement).scrollWidth <= b.clientWidth + 1 && s.getBoundingClientRect().right <= b.getBoundingClientRect().right + 1));
      expect(fits, `${lang}`).toBe(true);
    }
  }
  const dead = page.getByTestId("owner-line").filter({ hasText: "OD-2026-006" });
  await expect(dead.getByTestId("owner-cancelled")).toContainText("انسجّل مرتين");
  await expect(dead.getByTestId("owner-more")).toHaveCount(0);
  await expect(page.getByTestId("owner-total-drawing")).toContainText(money("20,000.00"));
  await page.getByTestId("owner-year").selectOption("all");
  await expect(page.getByTestId("owner-totals-title")).toContainText("كل السنوات");
  await page.goto("/dev/preview/reports/owner/empty");
  await expect(page.getByTestId("owner-list")).toContainText("ما فيه حركات بعد");
  // nothing recorded: no zero totals, no filter (Sara, round 2)
  await expect(page.getByTestId("owner-totals")).toHaveCount(0);
  await expect(page.getByTestId("owner-year")).toHaveCount(0);
  await expect(page.getByTestId("owner-owed")).toContainText("ما عليك سلف");
});
