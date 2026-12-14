import { expect, test } from "@playwright/test";

/* An items quote names its supply & install subcontractor and his payments by stage (owner, Dec 2026). */
test("items editor: his payments follow the client's until edited, then by stage, totalling 100 %", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  // who first (above the items), his payments after the client's (Sara, Dec 2026)
  const who = page.getByTestId("items-sub");
  await expect(who.getByLabel("المقاول")).toHaveValue("sub1");
  const card = page.getByTestId("items-sub-pay-card");
  await expect(card.getByTestId("items-sub-terms-default")).toContainText("عند الموافقة على العرض");
  // each share with its amount, and his advance beside the client's
  await expect(card.getByTestId("items-sub-terms-default")).toContainText("3,330.00");
  await expect(card.getByTestId("items-sub-advance")).toContainText("مقدّم العميل");
  await card.getByTestId("items-sub-terms-edit").click();
  await expect(card.getByTestId("items-sub-term")).toHaveCount(2);
  // the advance down to 50 %: the total says so and saving waits
  await card.getByTestId("items-sub-term").first().getByRole("textbox").fill("50");
  await expect(card.getByText("المجموع 90%")).toBeVisible();
  await expect(page.getByTestId("items-save")).toBeDisabled();
  await card.getByTestId("items-sub-term-add").click();
  await expect(card.getByTestId("items-sub-term")).toHaveCount(3);
  await expect(card.getByText("المجموع 100%")).toBeVisible();
  // the new one takes the first stage not used, in its place: the advance, the supply, then handover
  await expect(card.getByTestId("items-sub-term").nth(1).getByRole("combobox")).toHaveValue("s:توريد الأجهزة");
  await expect(card.getByTestId("items-sub-term").nth(1).getByRole("textbox")).toHaveValue("10");
  await expect(card.getByTestId("items-sub-term").nth(2).getByRole("textbox")).toHaveValue("40");
  await expect(card.getByTestId("items-sub-terms-problem")).toHaveCount(0);
  await expect(page.getByTestId("items-save")).toBeEnabled();
  // a stage picked out of order moves to its place by itself: no «sort them» message
  await card.getByTestId("items-sub-term").nth(1).getByRole("combobox").selectOption("s:البرمجة والتشغيل");
  await expect(card.getByTestId("items-sub-term").nth(1).getByRole("combobox")).toHaveValue("s:البرمجة والتشغيل");
  await card.getByTestId("items-sub-term").nth(2).getByRole("combobox").selectOption("s:توريد الأجهزة");
  await expect(card.getByTestId("items-sub-term").nth(1).getByRole("combobox")).toHaveValue("s:توريد الأجهزة");
  await expect(card.getByTestId("items-sub-terms-problem")).toHaveCount(0);
  // «none» isn't offered once one is picked (an items quote without one can't go out)
  await expect(who.getByLabel("المقاول").locator('option[value=""]')).toHaveCount(0);
});

test("an order accepted with no subcontractor: the quote page and the project file ask to link him", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-order-no-sub");
  await expect(page.getByTestId("order-needs-sub")).toBeVisible();
  // a tap before the page is ready to respond does nothing: tap again until the dialog opens
  await expect(async () => {
    await page.getByTestId("order-link-sub").click();
    await expect(page.getByRole("dialog").getByTestId("items-sub")).toBeVisible({ timeout: 1000 });
  }).toPass();
  const dialog = page.getByRole("dialog");
  // nothing to save until he is picked; then his agreement and what falls due at once, in figures
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await expect(dialog).not.toContainText("ما ينرسل للعميل");
  await dialog.getByLabel("المقاول").selectOption("sub2");
  await expect(dialog.getByTestId("order-link-figures")).toContainText("اتفاقيته");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
  // the project file opens the same dialog where the need is shown (Sara, Dec 2026)
  await page.goto("/dev/preview/projects/file-items?nosub=1");
  await expect(async () => {
    await page.getByTestId("next-step").filter({ visible: true }).first().click();
    await expect(page.getByRole("dialog").getByTestId("items-sub")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page).toHaveURL(/projects\/file-items/);
});

test("an offer sent and not answered: its subcontractor is changed internally, from his line (owner, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items");
  const line = page.getByTestId("quote-items-sub");
  await expect(line).toContainText("مؤسسة عدسة رؤيا الأمنية");
  await expect(async () => {
    await line.getByTestId("offer-link-sub").click();
    await expect(page.getByRole("dialog").getByTestId("items-sub")).toBeVisible({ timeout: 1000 });
  }).toPass();
  const dialog = page.getByRole("dialog");
  // says the quote stays as it is and the client gets nothing; nothing falls due before he accepts
  await expect(dialog).toContainText("ما ينعدّل العرض ولا يوصل العميل شي");
  await expect(dialog.getByLabel("المقاول")).toHaveValue("sub1");
  await dialog.getByLabel("المقاول").selectOption("sub2");
  await expect(dialog.getByTestId("order-link-figures")).toContainText("لما يوافق العميل");
  await expect(dialog.getByTestId("order-link-figures")).not.toContainText("يستحق له مع الربط");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("order-needs-sub")).toHaveCount(0);
});

test("closing a stages agreement asks first, with what stops falling due", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors?s=SC-2026-003");
  const card = page.locator("#SC-2026-003");
  await expect(async () => {
    await card.getByTestId("agreement-more").click();
    await expect(page.getByTestId("agreement-status")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByTestId("agreement-status").click();
  await expect(page.getByTestId("agreement-close-confirm")).toContainText("دفعتان");
  await expect(page.getByTestId("agreement-close-confirm")).toContainText("2,775.00");
  // the advance reads as a payment fallen due, never as work done
  await page.keyboard.press("Escape");
  await expect(card).toContainText("استحقت الدفعة 1");
  await expect(card).not.toContainText("إنجاز 50%");
});

test("his own page lists his payments by stage", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/stages");
  await expect(page.getByTestId("sub-due")).toHaveCount(3);
  await expect(page.getByTestId("sub-due").first()).toContainText("عند الموافقة على العرض");
  await expect(page.getByText("دفعاتك حسب مراحل المشروع")).toBeVisible();
  await expect(page.getByTestId("sub-due").nth(1)).toContainText("ما استحقت بعد");
});
