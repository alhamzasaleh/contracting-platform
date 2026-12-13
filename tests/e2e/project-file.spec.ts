import { expect, test } from "@playwright/test";
import { MONEY_TEXT } from "../unit/helpers/money-text";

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
  await expect(page.locator("main")).not.toContainText(MONEY_TEXT);
});

test("phones keep the next step under the thumb", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "phones only");
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("next-bar")).toBeVisible();
});

test("phones: the bar steps aside while the stage form is open, so its own «حفظ التحديث» is the one button", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "phones only");
  await page.goto("/dev/preview/projects/file-field?visited=1");
  const bar = page.getByTestId("next-bar");
  await expect(bar).toContainText("تحديث المرحلة");
  await bar.getByTestId("next-step").click();
  await expect(page.getByRole("button", { name: "حفظ التحديث" })).toBeVisible();
  await expect(bar).toHaveCount(0);
  // folded again, the next step comes back under the thumb
  await page.getByTestId("tab-now").click();
  await expect(page.getByTestId("next-bar")).toBeVisible();
});

/** Batch 5 (Sara, Dec 2026): payments one line each, execution stages as lines, clauses in a dialog. */
test("payments: one line per payment; the receipt opens from its line; an early payment sits in «⋯»", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?tab=payments");
  await expect(page.getByTestId("payments-compact")).toBeVisible();
  await page.getByTestId("pay-row-1").getByTestId("review-proof").click();
  await expect(page.getByTestId("pay-row-1").getByText("وصل المبلغ، سجّله")).toBeVisible();
  // payments are recorded in order (owner, Dec 2026): a later payment offers no early recording
  await expect(page.getByTestId("pay-row-3").getByRole("button", { name: "خيارات الدفعة" })).toHaveCount(0);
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
  await expect(dialog.getByTestId("clause-values-bar")).toHaveCount(0);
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
  // phones: every value behind one button (a row showed 3 of 10); wider screens: all as chips
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await bar.getByTestId("clause-values-menu").click();
    await expect(page.getByRole("menuitem")).toHaveCount(10);
    await page.getByRole("menuitem", { name: "اسم العميل", exact: true }).click();
  } else {
    await expect(bar.getByTestId("clause-values").getByRole("button")).toHaveCount(10);
    for (const b of await bar.getByTestId("clause-values").getByRole("button").all()) await expect(b).toBeInViewport();
    await bar.getByRole("button", { name: "اسم العميل" }).click();
  }
  await expect(body).toHaveValue("يلتزم الطرف الثاني[اسم العميل] .");
  expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - before)).toBeLessThanOrEqual(2);
  // the bar sits at the dialog's bottom, inside the screen
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  // «حفظ» stays pinned at the bottom, the values bar above it (Sara, Dec 2026)
  const footer = dialog.getByTestId("clauses-footer");
  await expect(footer.getByRole("button").first()).toBeInViewport();
  expect(box.y + box.height).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
  // the close button is a finger's size
  const close = dialog.getByRole("button", { name: "إغلاق" });
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("a contract without a warranty offers no warranty value, and the intro is one line (Sara, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-sent?tab=contract&warranty=0");
  await page.getByTestId("edit-clauses").click();
  await page.locator('textarea[data-aim="draft"]').focus();
  const bar = page.getByTestId("clause-values-bar");
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await bar.getByTestId("clause-values-menu").click();
    await expect(page.getByRole("menuitem")).toHaveCount(9);
    await expect(page.getByRole("menuitem", { name: "أشهر الضمان", exact: true })).toHaveCount(0);
  } else {
    await expect(bar.getByTestId("clause-values").getByRole("button")).toHaveCount(9);
    await expect(bar.getByRole("button", { name: "أشهر الضمان", exact: true })).toHaveCount(0);
  }
  await expect(page.getByTestId("clause-warranty-note")).toHaveCount(0);
  // the warranty clause itself isn't in a contract without one: nothing to edit there
  await expect(page.locator('textarea[data-aim="clause:warranty"]')).toHaveCount(0);
  await expect(page.getByRole("dialog").getByRole("button", { name: /^\d+\.\s*الضمان/ })).toHaveCount(0);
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
  // whether five tabs fit 320 px depends on the machine's font (they fit on CI's): wider tabs make
  // the strip scroll on every machine, so the fade itself is what is tested
  await page.addStyleTag({ content: '[role="tablist"] > * { min-width: 120px; flex-shrink: 0; }' });
  const strip = page.getByRole("tablist");
  await expect(strip).toHaveAttribute("data-more", /end/);
  await page.getByTestId("tab-costs").click();
  // whole on screen (a fraction of a pixel is rounding)
  await expect(page.getByTestId("tab-costs")).toBeInViewport({ ratio: 0.98 });
});

test("the first «يحتاج إجراء» item opens its place; five tabs fit a 360 screen (Sara, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  const first = page.getByTestId("need-open");
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.getByTestId("tab-now")).toHaveAttribute("aria-selected", "false");
  if ((page.viewportSize()?.width ?? 0) <= 400) {
    await page.setViewportSize({ width: 360, height: 740 });
    const strip = page.getByRole("tablist");
    const over = await strip.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
  }
});

test("phones: reading a confirmed stage keeps the next step under the thumb (bug review, Dec 2026)", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "phones only");
  await page.goto("/dev/preview/projects/file-handed?tab=execution");
  const bar = page.getByTestId("next-bar");
  await expect(bar).toBeVisible();
  await page.getByTestId("stage-line").first().click();
  await expect(page.getByTestId("stage-card").first()).toBeVisible();
  await expect(bar).toBeVisible();
});

test("a project past its delivery says how late in the header (batch 9)", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?late=1");
  await expect(page.getByTestId("file-late")).toHaveText("متأخر 3 أيام");
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("file-late")).toHaveCount(0);
});

/* Sara, Dec 2026: the project file names each receipt like its printed voucher (Arabic and English). */
test("project file: receipts are named like the voucher, in the page's language", async ({ page, context }) => {
  await page.goto("/dev/preview/projects/file?tab=payments");
  await page.getByTestId("fold-documents").locator("summary").click().catch(() => {});
  await expect(page.getByText(/RV-2026-007/).first()).toBeAttached();
  const docs = page.getByTestId("fold-documents");
  await expect(docs.getByText(/RV-2026-007/)).toBeAttached();
  await expect(docs.locator("li", { hasText: "RV-2026-007" })).toContainText("الدفعة 1 · عند توقيع العقد");
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: page.url() }]);
  await page.reload();
  await page.getByTestId("fold-documents").locator("summary").click().catch(() => {});
  await expect(page.getByTestId("fold-documents").locator("li", { hasText: "RV-2026-007" })).toContainText("Payment 1 · On signing the contract");
});
