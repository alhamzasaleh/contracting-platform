import { expect, test } from "@playwright/test";

/** «ملف المشروع» (owner, Dec 2026): one page, the next step, tabs by state and permission. */
test("the owner's file: what needs action first, then the tabs", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("needs")).toBeVisible();
  await expect(page.getByRole("tab")).toHaveText([/الآن/, "التنفيذ", "الدفعات", "العقد", "التكاليف"]);
  await page.getByRole("tab", { name: "الدفعات" }).click();
  await expect(page).toHaveURL(/tab=payments/);
  await expect(page.getByTestId("contract-payments")).toBeVisible();
  await page.getByRole("tab", { name: "العقد" }).click();
  await expect(page.locator("#client-page")).toBeVisible();
});

test("a link to #payments opens the payments tab", async ({ page }) => {
  await page.goto("/dev/preview/projects/file#payments");
  await expect(page.getByTestId("contract-payments")).toBeVisible();
});

test("every document under one button", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  await page.getByTestId("file-documents").click();
  await expect(page.getByRole("menuitem", { name: /جدول الكميات/ })).toHaveAttribute("href", /\/print\/contracts\/C-.*\/materials$/);
  await expect(page.getByRole("menuitem", { name: /العقد \(طباعة/ })).toBeVisible();
});

test("the field supervisor: execution only, no amount anywhere", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-field?tab=execution");
  await expect(page.getByRole("tab")).toHaveText([/الآن/, "التنفيذ"]);
  await expect(page.getByTestId("sub-progress").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("ر.س");
});

test("phones keep the next step under the thumb", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "phones only");
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("next-bar")).toBeVisible();
});

/** Batch 5 (Sara, Dec 2026): payments one line each, execution stages as lines, clauses in a dialog. */
test("payments: one line per payment; the receipt opens from its line; an early payment sits in «⋯»", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?tab=payments");
  await expect(page.getByTestId("payments-compact")).toBeVisible();
  await page.getByTestId("pay-row-1").getByTestId("review-proof").click();
  await expect(page.getByTestId("pay-row-1").getByText("وصل المبلغ، سجّله")).toBeVisible();
  await page.getByTestId("pay-row-3").getByRole("button", { name: "خيارات الدفعة" }).click();
  await expect(page.getByRole("menuitem", { name: /تسجيل استلام/ })).toBeVisible();
});

test("a link from the payments tab to the sheets opens the execution tab, even after a tap", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  await page.getByRole("tab", { name: "الدفعات" }).click();
  await page.getByRole("link", { name: "كشوف القياس في تبويب التنفيذ" }).click();
  await expect(page.getByRole("tab", { name: "التنفيذ" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#measurements")).toBeInViewport();
});

test("execution: stages done read as one line, a signed sheet folds its table", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?tab=execution");
  await expect(page.getByTestId("stage-line").first()).toBeVisible();
  await expect(page.getByTestId("sheet-fold").first()).toBeVisible();
});

test("a sent contract's clauses are edited in a dialog", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-sent?tab=contract");
  await page.getByTestId("edit-clauses").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a handed-over project says when it was handed over", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-handed");
  await expect(page.getByTestId("file-handed")).toContainText("سُلّم في");
});

/** Batch 6 (Sara, Dec 2026). */
test("a clause value is an Arabic tag, put in at the cursor from a bar under the text, the page never moves", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-sent?tab=contract");
  await page.getByTestId("edit-clauses").click();
  const dialog = page.getByRole("dialog");
  // no values until a text is being written
  await expect(dialog.getByTestId("clause-values")).toHaveCount(0);
  // a standard clause shows its values as tags, never {code}
  await dialog.getByRole("button", { name: /الضمان/ }).first().click();
  const warranty = dialog.locator('textarea[data-aim="clause:warranty"]');
  await expect(warranty).toHaveValue(/\[أشهر الضمان\]/);
  await expect(warranty).not.toHaveValue(/\{[a-z]+\}/);
  const body = dialog.locator('textarea[data-aim="draft"]');
  await body.fill("يلتزم الطرف الثاني .");
  await body.focus();
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(18, 18));
  const bar = dialog.getByTestId("clause-values-bar");
  await expect(bar).toBeVisible();
  const scroller = dialog.locator("[data-dialog-scroll]");
  const before = await scroller.evaluate((el) => el.scrollTop);
  await bar.getByRole("button", { name: "اسم العميل" }).click();
  await expect(body).toHaveValue("يلتزم الطرف الثاني[اسم العميل] .");
  expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - before)).toBeLessThanOrEqual(2);
  // the bar sits at the dialog's bottom, inside the screen
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  // the close button is a finger's size
  const close = dialog.getByRole("button", { name: "إغلاق" });
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("the stage worked on opens on «تحديث المرحلة», from its card or the file's next step", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?tab=execution");
  await expect(page.getByTestId("send-report")).toHaveCount(0);
  await page.getByTestId("open-stage-form").click();
  await expect(page.getByRole("button", { name: "حفظ التحديث" })).toBeVisible();
  // back on the tab later, it starts folded again
  await page.getByTestId("tab-now").click();
  await page.getByTestId("tab-execution").click();
  await expect(page.getByTestId("open-stage-form")).toBeVisible();
  await expect(page.getByRole("button", { name: "حفظ التحديث" })).toHaveCount(0);
});

test("on a phone the tab strip fades on the side that holds more tabs", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/dev/preview/projects/file");
  const strip = page.getByRole("tablist");
  await expect(strip).toHaveAttribute("data-more", /end/);
  await page.getByTestId("tab-costs").click();
  // whole on screen (a fraction of a pixel is rounding)
  await expect(page.getByTestId("tab-costs")).toBeInViewport({ ratio: 0.98 });
});
