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

/** the copy of the text this screen shows: a phone reads it at its own size, the sheet from sm */
const shown = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

test("his page sends him to the agreement; he reads it first, then signs: a name, his ID and a drawn signature are needed", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  const line = page.getByTestId("agreement-portal-sent");
  // SA-2026-001: his remark is said; he can still sign it
  await expect(line).toContainText("SA-2026-001");
  // no warranty line before he signs (Saleh: «لين تنكتب في اتفاقيته»)
  await expect(page.getByTestId("sub-warranty")).toHaveCount(0);
  const review = line.getByTestId("agreement-portal-review");
  expect((await review.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  await page.goto("/dev/preview/sub-page/agreement/fresh");
  // the whole text, then the signature at its end; one copy shown on any screen
  const doc = page.locator("[data-testid=sub-agreement], [data-testid=sub-agreement-text]").filter({ visible: true });
  await expect(doc).toHaveCount(1);
  const form = page.getByTestId("agreement-sign-form");
  expect((await doc.boundingBox())!.y).toBeLessThan((await form.boundingBox())!.y);
  await page.getByTestId("agreement-go-sign").click();
  await page.getByTestId("agreement-sign").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await page.getByTestId("agreement-name").fill("خالد سعد القحطاني");
  // the error goes as he types (Sara t10)
  await expect(form.getByRole("alert")).toHaveCount(0);
  await page.getByTestId("agreement-sign").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await draw(page);
  // drawn is not signed: the next step is the button (Sara ح2)
  await expect(form).toContainText("لإتمام التوقيع");
  await page.getByTestId("agreement-sign").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await page.getByLabel("رقم هويتك أو إقامتك").fill("1023456789");
  await page.getByTestId("agreement-sign").click();
  await expect(page.getByTestId("agreement-signed-banner")).toBeVisible();
  await expect(page.getByTestId("agreement-signed-banner")).toBeInViewport();
  await expect(shown(page, "agreement-signature")).toBeVisible();
  await expect(shown(page, "agreement-signed-name")).toHaveText("خالد سعد القحطاني");
  await expect(page.getByTestId("agreement-sign-form")).toHaveCount(0);
});

test("on a phone the text is read at its own size, never a shrunk sheet (Sara ح1)", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement");
  const doc = page.locator("[data-testid=sub-agreement], [data-testid=sub-agreement-text]").filter({ visible: true });
  const size = await doc.locator("p").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * (parseFloat(getComputedStyle(el.closest(".paper-sheet") ?? el).zoom || "1") || 1));
  expect(size).toBeGreaterThanOrEqual(13);
});

test("a remark instead of signing: under 3 letters refused, then said, and he can still sign", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement/fresh");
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
  await page.goto("/dev/preview/sub-page/agreement");
  await expect(page.getByLabel("رقم هويتك أو إقامتك")).toBeVisible();
  await page.goto("/dev/preview/sub-page/agreement/no-warranty");
  await expect(page.getByLabel("رقم هويتك أو إقامتك")).toHaveCount(0);
  await page.goto("/dev/preview/sub-page/agreement/signed");
  await expect(page.getByTestId("agreement-signed-banner")).toBeVisible();
  await expect(page.getByTestId("agreement-changed-list")).toContainText("النهاية");
  await expect(page.getByTestId("agreement-sign-form")).toHaveCount(0);
});

test("a project without a warranty: the word never appears in his agreement", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/agreement/no-warranty");
  await expect(page.locator("[data-testid=sub-agreement], [data-testid=sub-agreement-text]").first()).not.toContainText("ضمان");
  await expect(page.locator("[data-testid=sub-agreement], [data-testid=sub-agreement-text]").last()).not.toContainText("ضمان");
});

test("staff: each agreement's state on his card, the document, and the payment warning before he signed", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await expect(page.getByTestId("agreement-waiting")).toContainText("بانتظار توقيعه");
  await expect(page.getByTestId("agreement-remark")).toContainText("الصالة ما انحسبت");
  await expect(page.getByTestId("agreement-doc")).toHaveAttribute("href", /\/print\/sub-agreements\/SA-2026-001$/);
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  await expect(page.getByRole("dialog").getByTestId("pay-unsigned")).toContainText("SA-2026-001");
  await page.keyboard.press("Escape");
  // SA-2026-003: signed, then its end date moved: resend the change, its dialog lists what changed
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("agreement-signed")).toContainText("فهد العتيبي");
  await expect(page.getByTestId("agreement-changed")).toBeVisible();
  await page.getByTestId("agreement-send").click();
  const dialog = page.getByRole("dialog");
  // what changed, from → to; «اقرأ قبل الإرسال» opens the terms as they go now, not his signed copy (Sara م1)
  await expect(dialog.getByTestId("agreement-send-changed")).toContainText("النهاية");
  await expect(dialog.getByTestId("agreement-send-changed")).toContainText("←");
  await expect(dialog.getByTestId("agreement-send-doc")).toHaveAttribute("href", /SA-2026-003\?draft=1$/);
});

test("his signed copy keeps the end he signed; the draft to send shows the new one (Sara م3)", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-003");
  await expect(page.getByTestId("agreement-dates")).toContainText("25");
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-003?draft=1");
  await expect(page.getByTestId("agreement-dates")).toContainText("31");
  await page.goto("/dev/preview/sub-page/agreement/signed");
  await expect(page.getByTestId("agreement-dates").filter({ visible: true })).toContainText("25");
});

test("his end after the project's delivery is warned when sent, never blocked; an end before it says nothing (Munira ق2)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByTestId("agreement-send").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("agreement-ends-late")).toContainText("18");
  await dialog.getByTestId("agreement-ends").fill("2026-12-17");
  await expect(dialog.getByTestId("agreement-ends-late")).toHaveCount(0);
  await dialog.getByTestId("agreement-ends").fill("2026-12-19");
  await expect(dialog.getByTestId("agreement-ends-late")).toBeVisible();
});

test("the printed agreement: one sheet wide, both signatures together, the payments table on an items order", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-003");
  await expect(page.getByTestId("agreement-dues")).toBeVisible();
  await expect(page.getByTestId("agreement-signatures")).toBeVisible();
  await expect(page.getByTestId("agreement-signature")).toBeVisible();
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-001");
  await expect(page.getByTestId("agreement-awaiting")).toBeVisible();
  await page.goto("/dev/preview/print/sub-agreements/SA-2026-004");
  await expect(page.getByTestId("agreement-dues")).toContainText("3,191.25");
});
