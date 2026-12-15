import { expect, test } from "@playwright/test";

/* Piece 2a (Saleh, Dec 2026): a registered subcontractor's price includes VAT or not; VAT only after his registration day.
 * Sara / Munira's review: the question is answered on the card, nothing chosen for him, one value everywhere. */
test("an older lump sum asks on its card, with both answers; nothing chosen for him in the dialog", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-002");
  const q = page.getByTestId("agreement-vat-review");
  await expect(q).toContainText("ضريبته؟");
  await expect(q.getByTestId("vat-answer-in")).toContainText(/9,000\.00/);
  // half the job was before his registration: 9,675, not 10,350 (Sara, round 2)
  await expect(q.getByTestId("vat-answer-ex")).toContainText(/9,675\.00/);
  await page.getByTestId("agreement-edit").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("agreement-vat-pick")).toBeVisible();
  await expect(dialog.getByTestId("agreement-vat").getByRole("radio", { checked: true })).toHaveCount(0);
  // an existing agreement may be saved with its question still open
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
  await dialog.getByRole("radio", { name: "قبل الضريبة" }).click();
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/9,675\.00/);
  await expect(dialog.getByText(/قيمة عقد الباطن/)).toContainText(/9,675\.00/);
  await dialog.getByRole("radio", { name: "شامل الضريبة" }).click();
  // half the job was before his registration: 4,500 + 3,913.04 + 586.96 (Abdulaziz's match)
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/8,413\.04/);
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/586\.96/);
});

test("a registered per-m² agreement he was paid on: its basis is said, not offered; his work shows its VAT", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-005");
  await expect(page.getByTestId("sub-vat-badge")).toContainText("مسجّل ضريبياً من");
  await page.getByTestId("agreement-edit").first().click();
  await expect(page.getByRole("dialog").getByTestId("agreement-vat-locked")).toContainText("السعر قبل الضريبة");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "تسجيل أعمال منفذة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("المساحة المنفذة").fill("10");
  await expect(dialog.getByTestId("work-vat-split")).toContainText(/100\.00.*15\.00/);
  await dialog.getByLabel("التاريخ").fill("2026-12-01");
  await expect(dialog.getByTestId("work-before-reg")).toBeVisible();
});

test("a subcontractor without a VAT number is asked nothing about VAT", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await expect(page.getByTestId("sub-vat-badge")).toHaveCount(0);
  await page.getByTestId("agreement-edit").first().click();
  await expect(page.getByRole("dialog").getByTestId("agreement-vat")).toHaveCount(0);
});

test("his registration date is required once a VAT number is typed, next to it", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByTestId("sub-edit").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("sub-vat-since")).toHaveCount(0);
  await dialog.getByLabel("الرقم الضريبي").fill("300456789100003");
  await expect(dialog.getByTestId("sub-vat-since")).toBeVisible();
  // the hint stays until he leaves the field empty
  await expect(dialog.getByText("تاريخ السريان في شهادة تسجيله")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await dialog.getByTestId("sub-vat-since").fill("2026-12-01");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
});

test("one value in the card and the dialog; a new lump sum is asked, never kept from per m² (Sara, round 2)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-005");
  await expect(page.getByTestId("sub-head").getByText(/للمتر قبل الضريبة/).or(page.getByText(/للمتر قبل الضريبة/)).first()).toBeVisible();
  await page.getByTestId("agreement-edit").first().click();
  await expect(page.getByRole("dialog").getByText(/قيمة عقد الباطن/)).toContainText(/3,150\.00/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "اتفاقية على مشروع" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "مقطوعية" }).click();
  await expect(dialog.getByTestId("agreement-vat-pick")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  // still asking: no VAT figure yet, the price as typed (Sara, round 3)
  await dialog.getByLabel("المبلغ المقطوع").fill("8000");
  await expect(dialog.getByText(/قيمة عقد الباطن/)).toContainText(/8,000\.00/);
  await dialog.getByRole("radio", { name: "قبل الضريبة" }).click();
  await expect(dialog.getByText(/قيمة عقد الباطن/)).toContainText(/9,200\.00/);
});
