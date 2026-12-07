import { expect, test } from "@playwright/test";

/**
 * One link per client (owner, Dec 2026): with two or more projects his link lists them first; a link
 * to one project for someone else (engineer, agent) only shows it — no answers, no signing.
 */
test("a client with several projects sees them listed first", async ({ page }) => {
  await page.goto("/dev/preview/portal/projects");
  const cards = page.getByTestId("client-project");
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toContainText("مجلس السهلي");
  await cards.first().click();
  await expect(page).toHaveURL(/\/dev\/preview\/portal\//);
});

test("a view-only link shows the project without any answer", async ({ page }) => {
  await page.goto("/dev/preview/portal/shared");
  await expect(page.getByTestId("portal-shared")).toBeVisible();
  await expect(page.locator("#accept")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /أوافق|تأكيد الاستلام|إرسال ملاحظة/ })).toHaveCount(0);
  // the client's own page still has them
  await page.goto("/dev/preview/portal");
  await expect(page.getByTestId("portal-shared")).toHaveCount(0);
});

test("the quote and contract pages offer a link for someone else", async ({ page }) => {
  for (const path of ["/dev/preview/quotations/sent", "/dev/preview/contracts/sent"]) {
    await page.goto(path);
    const box = page.getByTestId("share-link");
    await expect(box).toBeVisible();
    await box.getByRole("button").last().click();
    await expect(box.getByTestId("share-url")).toContainText("/p/");
  }
});
