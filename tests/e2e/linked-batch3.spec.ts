import { expect, test } from "@playwright/test";

/** Linked pages, batch 3 (owner, Nov 2026): the additional-works document, from the contract page. */
test("contract page → each addendum's document, printable", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  const link = page.getByRole("link", { name: "المستند" }).first();
  await expect(link).toHaveAttribute("href", "/dev/preview/print/addenda/AD-2026-001");
  await page.goto("/dev/preview/print/addenda/AD-2026-001");
  await expect(page.getByText("ملحق أعمال إضافية", { exact: true })).toBeVisible();
  await expect(page.getByText(/تُضاف 3 أيام/)).toBeVisible();
});

test("client page → the addendum's document under the same link", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  const docs = page.getByRole("link", { name: "مستند الملحق" });
  await expect(docs).toHaveCount(2); // the accepted one and the one waiting for him
  await expect(page.locator('a[href="/p/C-2026-004/preview/addendum/AD-2026-003"]')).toBeVisible();
});
