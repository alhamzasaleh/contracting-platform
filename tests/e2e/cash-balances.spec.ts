import { expect, test } from "@playwright/test";

/** Bank and box balances on the owner's home (owner, Nov 2026): today's figure, how it got there, each movement linked. */
test("the home shows the bank and the box now, and their movements open their documents", async ({ page }) => {
  await page.goto("/dev/preview");
  await expect(page.getByText("البنك الحين")).toBeVisible();
  await expect(page.getByText("الصندوق الحين")).toBeVisible();
  await expect(page.getByText("25,500").first()).toBeVisible();
  await page.getByRole("button", { name: /الحركات بعده \(3\)/ }).click();
  const receipt = page.getByRole("link", { name: /سند قبض/ });
  await expect(receipt).toHaveAttribute("href", "/dev/preview/receipt");
  // the update dialog starts from the balance as typed (not today's computed figure) and shows the computed one
  await page.getByRole("button", { name: "الرصيد ومواعيد الصرف" }).click();
  await expect(page.getByLabel("رصيد البنك")).toHaveValue("23500");
  await expect(page.getByText(/المحسوب الحين/).first()).toContainText("25,500");
  await expect(page.getByLabel("رصيد الصندوق")).toBeVisible();
  // the linked document opens
  await page.keyboard.press("Escape");
  await receipt.click();
  await expect(page).toHaveURL(/\/dev\/preview\/receipt$/);
});
