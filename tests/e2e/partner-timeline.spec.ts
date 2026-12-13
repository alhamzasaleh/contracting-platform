import { expect, test } from "@playwright/test";

/**
 * The success partner's page (owner, Nov 2026): every client who came through him, even those who
 * didn't agree, with a six-step line and the day under each step reached, one word for where it
 * stands, progress % in the work, and his reward — expected from the latest offer, then the contract's.
 */
test("each client's line, tag and reward; filters; never a contract value", async ({ page }) => {
  await page.goto("/dev/preview/partner-page");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const stats = page.getByTestId("partner-stats");
  await expect(stats).toContainText("عملاؤك");
  const items = page.getByTestId("partner-item");
  await expect(items).toHaveCount(6);

  const offer = items.filter({ hasText: "م. سارة القحطاني" });
  await expect(offer.getByTestId("partner-tag")).toHaveText("عرض السعر عند العميل");
  await expect(offer.locator("[data-state]")).toHaveCount(6);
  await expect(offer.locator('[data-state="wait"]')).toContainText("ينتظر");
  await expect(offer.getByTestId("partner-reward")).toContainText("مكافأتك المتوقعة");
  await expect(offer.getByTestId("partner-reward")).toContainText("تقديرية");
  await expect(offer.getByTestId("partner-reward")).toContainText("حسب عرض 24 نوفمبر");

  const options = items.filter({ hasText: "شركة البناء المتقن · برج الأعمال" });
  await expect(options.getByTestId("partner-tag")).toHaveText("العميل طلب تعديل");
  await expect(options.getByTestId("partner-reward")).toContainText("عرض بخيارات");

  const work = items.filter({ hasText: "فيلا الياسمين" });
  await expect(work.getByTestId("partner-tag")).toHaveText("تحت التنفيذ · 60%");
  await expect(work.getByTestId("partner-reward")).toContainText("مكافأتك من هذا العقد");

  const lost = items.filter({ hasText: "شركة البناء المتقن · مستودعات الشمال" });
  await expect(lost.getByTestId("partner-tag")).toHaveText("ما تم الاتفاق");
  await expect(lost.locator('[data-state="stop"]')).toContainText("12");
  await expect(lost.getByTestId("partner-reward")).toContainText("لا تنطبق");

  // the full month's name under the day
  await expect(work.locator('[data-state="done"]').first()).toContainText("نوفمبر");

  // filters
  await page.getByRole("button", { name: /^تحت التنفيذ/ }).click();
  await expect(items).toHaveCount(1);
  await page.getByRole("button", { name: /^لم يتم الاتفاق/ }).click();
  await expect(items).toHaveCount(1);
  await page.getByRole("button", { name: /^قبل العقد/ }).click();
  await expect(items).toHaveCount(3);
  await page.getByRole("button", { name: /^الكل/ }).click();
  await expect(items).toHaveCount(6);

  await expect(page.locator("body")).not.toContainText(/قيمة العقد|تكلفة|هامش|عمول|مسوّق/);
});

test("the reward's status is never cut: one line on a phone, wrapped rather than cut with a large font", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/dev/preview/partner-page");
  for (const row of await page.getByTestId("reward-state").all()) {
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().height > 30)).toBe(false);
  }
  // a phone zoomed by its large-text setting (360 / 1.3): the six steps go one a line, the status wraps, nothing is cut
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 21, fixed: 17 } });
  await page.setViewportSize({ width: 277, height: 740 });
  await page.goto("/dev/preview/partner-page");
  for (const row of await page.getByTestId("reward-state").all()) {
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
  }
  const steps = page.getByTestId("partner-timeline").first().locator("li");
  const tops = await steps.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(tops.length);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
});

test("no clients yet: says so", async ({ page }) => {
  await page.goto("/dev/preview/partner-page/empty");
  await expect(page.getByText("ما فيه عملاء عن طريقك بعد")).toBeVisible();
});

test("the partner's copy of his voucher has no contract value; the staff copy keeps it", async ({ page }) => {
  await page.goto("/dev/preview/payment-voucher/partner");
  await expect(page.getByTestId("payment-voucher")).toContainText("PV-2026-001");
  await expect(page.getByTestId("payment-voucher")).not.toContainText("قيمة العقد");
  await page.goto("/dev/preview/payment-voucher");
  await expect(page.getByTestId("payment-voucher")).toContainText("قيمة العقد");
});
