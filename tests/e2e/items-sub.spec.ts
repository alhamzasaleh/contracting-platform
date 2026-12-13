import { expect, test } from "@playwright/test";

/* An items quote names its supply & install subcontractor and his payments by stage (owner, Dec 2026). */
test("items editor: his payments follow the client's until edited, then by stage, totalling 100 %", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const card = page.getByTestId("items-sub");
  await expect(card.getByLabel("المقاول")).toHaveValue("sub1");
  await expect(card.getByTestId("items-sub-terms-default")).toContainText("عند موافقة العميل");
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
  // «none» isn't offered once one is picked (an items quote without one can't go out)
  await expect(card.getByLabel("المقاول").locator('option[value=""]')).toHaveCount(0);
});

test("an order accepted with no subcontractor: the quote page and the project file ask to link him", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-order-no-sub");
  await expect(page.getByTestId("order-needs-sub")).toBeVisible();
  // a tap before the page is ready to respond does nothing: tap again until the dialog opens
  await expect(async () => {
    await page.getByTestId("order-link-sub").click();
    await expect(page.getByRole("dialog").getByTestId("items-sub")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.goto("/dev/preview/projects/file-items?nosub=1");
  await expect(page.getByText("العرض انقبل بدون مقاول التوريد والتركيب").first()).toBeVisible();
});

test("his own page lists his payments by stage", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/stages");
  await expect(page.getByTestId("sub-due")).toHaveCount(3);
  await expect(page.getByTestId("sub-due").first()).toContainText("عند موافقة العميل");
  await expect(page.getByTestId("sub-due").nth(1)).toContainText("ما استحقت بعد");
});
