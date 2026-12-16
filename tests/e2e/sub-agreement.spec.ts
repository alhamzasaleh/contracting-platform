import { expect, test, type Page } from "@playwright/test";

/**
 * Piece 5ب (Abdulaziz's sheet, Dec 2026): the subcontractor reads his agreement on his page and signs it
 * at its end (name + drawn signature), or writes a remark instead; staff see where each agreement stands.
 */
async function draw(page: Page) {
  const pad = page.getByLabel("وقّع بإصبعك هنا").or(page.locator("[data-testid=agreement-sign-form] canvas"));
  const box = (await pad.first().boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 8 });
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 });
  await page.mouse.up();
}

test("his page sends him to the agreement; he reads it first, then signs: a name and a drawn signature are needed", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  const line = page.getByTestId("agreement-portal-sent");
  await expect(line).toContainText("SA-2026-001");
  // no warranty line before he signs (Saleh: «لين تنكتب في اتفاقيته»)
  await expect(page.getByTestId("sub-warranty")).toHaveCount(0);
  const review = line.getByTestId("agreement-portal-review");
  expect((await review.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  await page.goto("/dev/preview/sub-page/agreement");
  // the whole text, then the signature at its end
  const doc = page.getByTestId("sub-agreement");
  const form = page.getByTestId("agreement-sign-form");
  expect((await doc.boundingBox())!.y).toBeLessThan((await form.boundingBox())!.y);
  await page.getByTestId("agreement-go-sign").click();
  await page.getByTestId("agreement-sign").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await page.getByTestId("agreement-name").fill("خالد سعد القحطاني");
  await page.getByTestId("agreement-sign").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await draw(page);
  await page.getByTestId("agreement-sign").click();
  await expect(page.getByTestId("agreement-signed-banner")).toBeVisible();
  await expect(page.getByTestId("agreement-signature")).toBeVisible();
  await expect(page.getByTestId("agreement-signed-name")).toHaveText("خالد سعد القحطاني");
  await expect(page.getByTestId("agreement-sign-form")).toHaveCount(0);
});

test("a remark instead of signing: under 3 letters refused, then said, and he can still sign", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement");
  await page.getByTestId("agreement-remark-open").click();
  await page.getByTestId("agreement-remark-text").fill("لا");
  await page.getByTestId("agreement-remark-send").click();
  await expect(page.getByTestId("agreement-sign-form").getByRole("alert")).toBeVisible();
  await page.getByTestId("agreement-remark-text").fill("المساحة أكثر من 400 م²");
  await page.getByTestId("agreement-remark-send").click();
  await expect(page.getByTestId("agreement-remark-sent")).toContainText("المساحة أكثر من 400");
  await expect(page.getByTestId("agreement-sign")).toBeVisible();
  await expect(page.getByTestId("agreement-remark-open")).toHaveCount(0);
});

test("his ID is asked only when he has no unified number; a signed one is his copy with what changed after", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement/id");
  await expect(page.getByLabel("رقم الهوية", { exact: false })).toBeVisible();
  await page.goto("/dev/preview/sub-page/agreement");
  await expect(page.getByLabel("رقم الهوية", { exact: false })).toHaveCount(0);
  await page.goto("/dev/preview/sub-page/agreement/signed");
  await expect(page.getByTestId("agreement-signed-banner")).toBeVisible();
  await expect(page.getByTestId("agreement-changed-list")).toContainText("16.00");
  await expect(page.getByTestId("agreement-sign-form")).toHaveCount(0);
});

test("a project without a warranty: the word never appears in his agreement", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement/no-warranty");
  await expect(page.getByTestId("sub-agreement")).not.toContainText("ضمان");
});

test("staff: each agreement's state on his card, the document, and the payment warning before he signed", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("agreement-waiting")).toContainText("بانتظار توقيعه");
  await expect(page.getByTestId("agreement-doc")).toHaveAttribute("href", /\/print\/sub-agreements\/SA-2026-003$/);
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  await expect(page.getByRole("dialog").getByTestId("pay-unsigned")).toContainText("SA-2026-003");
});

test("the printed agreement: one sheet wide, both signatures together, the payments table on an items order", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-003");
  await expect(page.getByTestId("agreement-dues")).toBeVisible();
  await expect(page.getByTestId("agreement-signatures")).toBeVisible();
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-001");
  await expect(page.getByTestId("agreement-signature")).toBeVisible();
  await expect(page.getByTestId("agreement-id")).toBeVisible();
});
