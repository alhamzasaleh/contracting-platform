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
  await rec.getByRole("button", { name: "اعتماد الخصم" }).click();
  await expect(rec).toHaveCount(0);

  // an approved one: its split and our invoice, opening the invoice
  await page.goto("/dev/preview/maintenance?r=MR-2026-011&tax=taxed");
  const line = page.locator("article#MR-2026-011").getByTestId("mr-backcharge-approved");
  await expect(line).toContainText("345.00");
  await expect(line).toContainText("45.00");
  await line.getByTestId("mr-backcharge-invoice").click();
  await expect(page).toHaveURL(/\/dev\/preview\/invoices\/INV-2026-031$/);
  await expect(page.getByTestId("invoice-offset")).toContainText("مقاصة");
  await expect(page.getByTestId("doc-buyer-vat")).toContainText("300987654300003");
  await expect(page.getByTestId("invoice-bank")).toHaveCount(0);

  // his address missing: said, with his card, nothing saved
  await page.goto("/dev/preview/maintenance?r=MR-2026-012&tax=no_address");
  await page.locator("article#MR-2026-012").getByTestId("mr-backcharge").click();
  const noAddr = page.getByRole("dialog");
  await expect(noAddr.getByTestId("bc-no-address")).toBeVisible();
  await expect(noAddr.getByRole("button", { name: "اعتماد الخصم" })).toBeDisabled();
});

test("/invoices: our subcontractor invoices have their own chip, outside the clients' figures", async ({ page }) => {
  await page.goto("/dev/preview/invoices");
  await expect(page.getByText("INV-2026-031")).toHaveCount(0);
  await page.getByRole("radio", { name: "مقاولو الباطن" }).click();
  await expect(page.getByText("INV-2026-031")).toBeVisible();
  await expect(page.getByTestId("invoice-sub-badge")).toBeVisible();
  await expect(page.getByText("مسوّاة بالمقاصة")).toBeVisible();
});

test("his card, his page and his statement name our invoice", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-009?tax=1");
  await expect(page.getByTestId("backcharge-approved").getByTestId("backcharge-invoice")).toContainText("INV-2026-031");
  await expect(page.getByTestId("backcharge-approved").getByTestId("backcharge-vat")).toContainText("45.00");
  await expect(page.getByTestId("backcharge-cancelled").getByTestId("backcharge-credit")).toContainText("CN-2026-004");

  await page.goto("/dev/preview/sub-page/invoice");
  const mine = page.getByTestId("sub-backcharge-approved").getByTestId("sub-backcharge-invoice");
  await expect(mine).toContainText("INV-2026-031");
  await expect(mine).toContainText(/منها ضريبة\s*\u200f?45\.00/);
  await expect(mine.getByRole("link")).toHaveAttribute("href", "/s/SC-2026-009/previewtoken0001/invoice/INV-2026-031");
  await expect(page.getByText(/MR-\d/)).toHaveCount(0);

  await page.goto("/dev/preview/print/subcontractors/SC-2026-009/statement?tax=1");
  await expect(page.getByTestId("statement-backcharge-invoice").first()).toContainText("INV-2026-");
});
