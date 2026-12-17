import { expect, test } from "@playwright/test";

/* Piece 4ز (Abdulaziz's sheet): a maintenance request not covered by the warranty becomes paid extra work —
 * priced to the client as additional works, then a work order to a subcontractor, who answers on his page. */
test("the maintenance card walks the extra work: price, send, order, profit", async ({ page }) => {
  await page.goto("/dev/preview/maintenance?extra=1");

  // to price: the client's words are shown, never copied onto the official document; what the client pays and the margin are said
  const toPrice = page.locator("article#MR-2026-020");
  await toPrice.getByTestId("mr-extra-price").click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("xw-title")).toHaveValue("");
  await expect(dialog.getByTestId("xw-request")).toContainText("رف جبس");
  await dialog.getByTestId("xw-title").fill("نزلة جبس مع إنارة مخفية فوق المغسلة");
  await dialog.getByTestId("xw-desc").fill("نزلة جبس بعرض 60 سم مع إنارة مخفية");
  await dialog.getByTestId("xw-amount").fill("2000");
  await expect(dialog.getByTestId("xw-client-pays")).toContainText("2,300.00");
  await dialog.getByTestId("xw-cost").fill("1300");
  await expect(dialog.getByTestId("xw-margin")).toContainText("35.0");
  await dialog.getByTestId("xw-cost").fill("1740");
  await expect(dialog.getByTestId("xw-margin")).toContainText("13.0");
  await page.keyboard.press("Escape");

  // priced, to send; sent, waiting for the client (no order before he accepts — criterion 2)
  await expect(page.locator("article#MR-2026-019").getByTestId("mr-extra-send")).toBeVisible();
  const sent = page.locator("article#MR-2026-018");
  await expect(sent.getByTestId("mr-extra-addendum")).toContainText("AD-2026-005");
  await expect(sent.getByTestId("mr-order-new")).toHaveCount(0);

  // accepted, his order waiting; another accepted with the profit line (criterion 6)
  await expect(page.locator("article#MR-2026-017").getByTestId("mr-order-offered")).toBeVisible();
  await expect(page.locator("article#MR-2026-007").getByTestId("mr-extra-profit")).toContainText("ربح");

  // withdrawn: a new order (criterion 8) — the one without a live link is never picked for the user, and says where to fix it
  const withdrawn = page.locator("article#MR-2026-006");
  await expect(withdrawn.getByTestId("mr-order-withdrawn")).toContainText("تغيّر الموعد");
  await withdrawn.getByTestId("mr-order-new").click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("xw-sub")).toHaveValue(/.+/);
  await dialog.getByTestId("xw-sub").selectOption({ label: "مقاول الجبس القديم (بدون رابط)" });
  await expect(dialog.getByTestId("xw-no-link-card")).toBeVisible();
  await dialog.getByTestId("xw-sub").selectOption({ label: "ورشة اللمسة للدهانات" });
  await expect(dialog.getByTestId("xw-no-link")).toHaveCount(0);
  await dialog.getByTestId("xw-sub-amount").fill("1400");
  await expect(dialog.getByTestId("xw-margin")).toContainText("30.0");
  await expect(dialog.getByTestId("xw-split")).toContainText("1,400.00");
});

test("his page: the extra work offered to him, his price only; accept or decline with a reason", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/orders");
  await expect(page.getByTestId("sub-orders-waiting")).toBeVisible();
  const section = page.getByTestId("sub-orders");
  await expect(section).not.toContainText(/AD-|MR-|C-20/);
  const offered = section.getByTestId("sub-order-offered");
  await expect(offered).toContainText("1,100.00");
  await offered.getByTestId("sub-order-decline").click();
  await expect(offered.getByTestId("sub-order-decline-send")).toBeDisabled();
  await offered.getByTestId("sub-order-reason").fill("مشغول");
  await expect(offered.getByTestId("sub-order-decline-send")).toBeEnabled();
  await offered.getByRole("button", { name: "إلغاء" }).click();
  await offered.getByTestId("sub-order-accept").click();
  await expect(offered.getByTestId("sub-order-accept-send")).toBeVisible();
  await expect(section.getByTestId("sub-order-accepted")).toContainText("ضمن اتفاقياتك");
  await expect(section.getByTestId("sub-order-withdrawn-note")).toContainText("ما يحتاج رد");
});
