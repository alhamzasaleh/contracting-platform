import { expect, test } from "@playwright/test";

/** Staff attach the bank's transfer proof when recording the money (owner, Dec 2026). */
test("recording a transfer offers the proof; a staff-attached proof shows under its payment", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  await expect(page.getByText(/إثبات الحوالة: .* سُجّل مع الدفعة/).first()).toBeVisible();
  await page.getByRole("button", { name: "تسجيل استلام" }).first().click();
  const dialog = page.getByRole("dialog");
  const proof = dialog.getByTestId("payment-proof");
  await expect(proof).toBeVisible();
  await dialog.locator("#rp-f-input").setInputFiles({ name: "transfer.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]) });
  await expect(proof.getByText("transfer.jpg")).toBeVisible();
  // cash has no transfer proof
  await dialog.getByRole("radio", { name: "نقداً" }).click();
  await expect(dialog.getByTestId("payment-proof")).toHaveCount(0);
});

test("a proof recorded by staff shows its duplicate warning", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  const line = page.getByTestId("transfer-confirmed").filter({ hasText: "سُجّل مع الدفعة" });
  await expect(line.getByRole("list")).toBeVisible();
  await expect(line.getByRole("link", { name: "عرض الإيصال" })).toHaveAttribute("href", "/api/transfer-proofs/tp-s");
});
