import { expect, test } from "@playwright/test";

/** Bank and box balances on the owner's home (owner, Nov 2026): today's figure, how it got there, each movement linked. */
test("the home shows the bank and the box now, and their movements open their documents", async ({ page }) => {
  await page.goto("/dev/preview");
  await expect(page.getByText("البنك الحين")).toBeVisible();
  await expect(page.getByText("الصندوق الحين")).toBeVisible();
  await expect(page.getByText("25,500").first()).toBeVisible();
  await page.getByRole("button", { name: /الحركات بعده \(3\)/ }).click();
  await expect(page.getByRole("link", { name: "سند قبض RV-2026-004" })).toHaveAttribute("href", "/dev/preview/print/receipts/RV-2026-004");
  await page.getByRole("button", { name: "تحديث الرصيد" }).click();
  await expect(page.getByLabel("رصيد الصندوق")).toBeVisible();
});
