import { expect, test } from "@playwright/test";

/* Piece 4هـ-3 (Abdulaziz's sheet): a VAT-registered subcontractor's repair deduction — cost + our VAT, our tax invoice. */
test("the deduction's split, our invoice and its document, a missing address", async ({ page }) => {
  // recording: the cost before VAT is typed, the deduction with our VAT is shown before saving
  await page.goto("/dev/preview/maintenance?r=MR-2026-012&tax=taxed");
  await page.locator("article#MR-2026-012").getByTestId("mr-backcharge").click();
  const rec = page.getByRole("dialog");
  await rec.getByTestId("bc-amount").fill("250");
  await expect(rec.getByTestId("bc-split")).toContainText("287.50");
  await expect(rec.getByTestId("bc-split")).toContainText("37.50");
  // the owner's button says it issues our invoice (Sara)
  await rec.getByRole("button", { name: "اعتماد وإصدار الفاتورة" }).click();
  await expect(rec).toHaveCount(0);

  // an approved one: its split and our invoice, opening the invoice
  await page.goto("/dev/preview/maintenance?r=MR-2026-011&tax=taxed");
  const line = page.locator("article#MR-2026-011").getByTestId("mr-backcharge-approved");
  await expect(line).toContainText("345.00");
  await expect(line).toContainText("45.00");
  await line.getByTestId("mr-backcharge-invoice").click();
  await expect(page).toHaveURL(/\/dev\/preview\/invoices\/INV-2026-008$/);
  await expect(page.getByTestId("invoice-offset")).toContainText("مقاصة");
  await expect(page.getByTestId("doc-buyer-vat")).toContainText("300987654300003");
  await expect(page.getByTestId("invoice-bank")).toHaveCount(0);
  // where it came from: the subcontractor and the maintenance request (Sara)
  await expect(page.getByTestId("invoice-sub-link")).toContainText("ورشة اللمسة");
  await expect(page.getByTestId("invoice-request-link")).toContainText("MR-2026-011");

  // its credit note gives the subcontractor's own reason, never a measurement settlement
  await page.goto("/dev/preview/print/credit-notes/CN-2026-002");
  await expect(page.getByText("إشعار دائن يلغي الفاتورة المذكورة بكاملها", { exact: false })).toBeVisible();
  await expect(page.getByText("تسوية الأمتار", { exact: false })).toHaveCount(0);

  // his address missing: said, with his card, nothing saved
  await page.goto("/dev/preview/maintenance?r=MR-2026-012&tax=no_address");
  await page.locator("article#MR-2026-012").getByTestId("mr-backcharge").click();
  const noAddr = page.getByRole("dialog");
  await expect(noAddr.getByTestId("bc-no-address")).toBeVisible();
  await expect(noAddr.getByRole("button", { name: "اعتماد الخصم" })).toBeDisabled();
});

test("/invoices: our subcontractor invoices have their own chip, outside the clients' figures", async ({ page }) => {
  await page.goto("/dev/preview/invoices");
  await expect(page.getByText("INV-2026-008")).toHaveCount(0);
  await page.getByRole("radio", { name: "مقاولو الباطن" }).click();
  await expect(page.getByText("INV-2026-008")).toBeVisible();
  await expect(page.getByTestId("invoice-sub-badge")).toHaveCount(2);
  await expect(page.getByText("مسوّاة بالمقاصة")).toBeVisible();
  // the one cancelled after approval: its whole credit note (Sara: shown in the list)
  await expect(page.getByText("ملغاة بإشعار دائن")).toBeVisible();
});

test("his card, his page and his statement name our invoice", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-009?tax=1");
  await expect(page.getByTestId("backcharge-approved").getByTestId("backcharge-invoice")).toContainText("INV-2026-008");
  await expect(page.getByTestId("backcharge-approved").getByTestId("backcharge-vat")).toContainText("45.00");
  await expect(page.getByTestId("backcharge-cancelled").getByTestId("backcharge-credit")).toContainText("CN-2026-002");

  await page.goto("/dev/preview/sub-page/invoice");
  const mine = page.getByTestId("sub-backcharge-approved").getByTestId("sub-backcharge-invoice");
  await expect(mine).toContainText("INV-2026-008");
  await expect(mine).toContainText(/ضريبة فاتورتنا\s*\u200f?45\.00/);
  await expect(mine.getByRole("link")).toHaveAttribute("href", "/s/SC-2026-009/previewtoken0001/invoice/INV-2026-008");
  await expect(page.getByText(/MR-\d/)).toHaveCount(0);

  await page.goto("/dev/preview/print/subcontractors/SC-2026-009/statement?tax=1");
  await expect(page.getByTestId("statement-backcharge-invoice").first()).toContainText("INV-2026-");
});

test("stage B: the deduction settled his work by offset — on his card with his invoice awaited, on his page with the figures to write", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-009?tax=1");
  const off = page.getByTestId("offset-line").first();
  await expect(off).toContainText("سُوّي بالمقاصة من شغله هنا");
  await expect(off.getByTestId("offset-no-invoice")).toBeVisible();
  await off.getByTestId("add-invoice").click();
  await expect(page.getByRole("dialog")).toContainText("بالمقاصة");
  await page.keyboard.press("Escape");

  await page.goto("/dev/preview/sub-page/invoice");
  await expect(page.getByTestId("sub-invoice-write-offset")).toContainText("انسدّد بالمقاصة");
  await expect(page.getByTestId("sub-invoice-write-offset")).not.toContainText("INV-2026-008");
});
