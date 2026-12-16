import { expect, test } from "@playwright/test";

/**
 * «ضريبة المشتريات» on the finance page (owner, Dec 2026): what each project should get back, the total
 * per quarter, and «حصّلتها» to close an ended quarter (with the amount that came back).
 */
test("the purchase VAT tab: per quarter, per project, and closing an ended quarter", async ({ page }) => {
  await page.goto("/dev/preview/reports");
  // a tab of «المالية» of its own (Sara, Dec 2026)
  await page.getByRole("link", { name: "ضريبة المشتريات" }).click();
  await expect(page.getByRole("link", { name: "ضريبة المشتريات" })).toHaveAttribute("aria-current", "page");
  const tab = page.getByTestId("input-vat");
  await expect(tab).toContainText("متوقع استرداده");
  await expect(tab.getByTestId("vat-no-number")).toContainText("ما تنسترد");
  await expect(tab.getByTestId("vat-period")).toHaveCount(3);
  await expect(tab.getByTestId("vat-period").filter({ hasText: "الربع 2، 2026" })).toContainText("مقفل");
  await expect(tab.getByTestId("vat-period").filter({ hasText: "الربع 4، 2026" })).toContainText("الربع ما انتهى");
  await expect(tab.getByTestId("vat-project").first()).toContainText("C-2026-003");
  await expect(tab.getByTestId("vat-project").last()).toContainText("المخزون العام");
  // the accountant's file is the real one only (no data behind a preview)
  await expect(tab.getByRole("link", { name: "تنزيل Excel للمحاسب" })).toHaveCount(0);
  await tab.getByTestId("vat-close").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("الربع 3، 2026");
  const amount = dialog.getByLabel("المبلغ اللي انسترد");
  await expect(amount).toHaveValue("2145");
  const save = dialog.getByRole("button", { name: "إقفال الربع" });
  // an empty amount never closes the quarter on 0
  await amount.fill("");
  await save.click();
  await expect(dialog).toContainText("اكتب المبلغ اللي انسترد");
  // 0 is asked twice
  await amount.fill("0");
  await save.click();
  await expect(dialog).toContainText("اضغط مرة ثانية للتأكيد");
});

test("the purchase form warns when the invoice has VAT but no supplier VAT number", async ({ page }) => {
  await page.goto("/dev/preview/purchases/new");
  await page.getByLabel("الرقم الضريبي للمورد").fill("");
  const vat = page.locator("aside input").first();
  await vat.fill("150");
  await expect(page.getByTestId("supplier-vat-needed")).toBeVisible();
  await page.getByLabel("الرقم الضريبي للمورد").fill("300000000000003");
  await expect(page.getByTestId("supplier-vat-needed")).toHaveCount(0);
});

test("subcontractors' vouchers in the purchase VAT tab: his share of a quarter, one to review, one without his invoice (2c-1)", async ({ page }) => {
  await page.goto("/dev/preview/reports/vat");
  const tab = page.getByTestId("input-vat");
  await expect(tab).toContainText("سندات مقاولي الباطن اللي عليها رقم فاتورته الضريبية");
  const q4 = tab.getByTestId("vat-period").filter({ hasText: "الربع 4، 2026" });
  await expect(q4.getByTestId("vat-subs-part")).toHaveText(/منها مقاولو الباطن\s+\u200f?900\.00/);
  await expect(q4.getByTestId("vat-review")).toContainText("سند واحد فاتورته تحتاج مراجعة");
  await expect(q4.getByTestId("vat-review").getByRole("link", { name: "مؤسسة عدسة رؤيا الأمنية" })).toHaveAttribute("href", /\/projects\/subcontractors\/SC-2026-003$/);
  // a closed quarter keeps its subcontractors' part as saved
  await expect(tab.getByTestId("vat-period").filter({ hasText: "الربع 2، 2026" }).getByTestId("vat-subs-part")).toHaveText(/600\.00/);
  const none = tab.getByTestId("vat-no-invoice");
  await expect(none).toContainText("بدون فاتورته الضريبية");
  await expect(none.getByRole("link", { name: "ورشة الألوان" })).toHaveAttribute("href", /\/projects\/subcontractors\/SC-2026-002$/);
  await expect(tab.getByTestId("vat-before-reg")).toContainText("قبل تسجيلكم في الضريبة");
  // closing says what it locks
  await tab.getByTestId("vat-close").click();
  // the third quarter carries no subcontractor: nothing to say it locks
  await expect(page.getByRole("dialog").getByTestId("vat-close-locks")).toHaveCount(0);
  await expect(page.getByRole("dialog").getByRole("button", { name: "إقفال الربع" })).toBeVisible();
});
