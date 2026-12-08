import { expect, test } from "@playwright/test";

/**
 * One link per client (owner, Dec 2026): each link opens its own project, «كل مشاريعك» lists them all; a link
 * to one project for someone else (engineer, agent) only shows it — no answers, no signing.
 */
test("«كل مشاريعك» lists a client's projects; each card opens its project", async ({ page }) => {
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
    await box.getByRole("button", { name: /رابط/ }).last().click();
    await expect(box.getByTestId("share-url")).toContainText("/p/");
  }
});

test("a project in progress on a view-only link: nothing to confirm, sign, note or pay", async ({ page }) => {
  // the client's own page has them
  await page.goto("/dev/preview/portal/work");
  await expect(page.getByTestId("portal-bank")).toBeVisible();
  await expect(page.getByRole("button", { name: "أؤكد استلام المرحلة" }).first()).toBeVisible();
  await page.goto("/dev/preview/portal/shared-work");
  await expect(page.getByTestId("portal-shared")).toBeVisible();
  await expect(page.getByTestId("portal-bank")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "أؤكد استلام المرحلة" })).toHaveCount(0);
  await expect(page.getByText("ملاحظاتك", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "كل مشاريعك" })).toHaveCount(0);
  await expect(page.locator('a[href="#measurements"]')).toHaveCount(0);
});

test("the quote on a view-only link has no answer box", async ({ page }) => {
  await page.goto("/dev/preview/portal/shared-quote");
  await expect(page.getByTestId("portal-shared")).toBeVisible();
  await expect(page.locator("#answer")).toHaveCount(0);
});

test("a project opened from his list leads back to it; the contract page shows the live view-only link with its own stop", async ({ page }) => {
  await page.goto("/dev/preview/portal/work-listed");
  // a link opens its own project; «كل مشاريعك» opens the list on the same link
  await expect(page.getByRole("link", { name: "كل مشاريعك" })).toHaveAttribute("href", /\?all=1$/);
  await page.goto("/dev/preview/contracts/sent");
  const current = page.getByTestId("share-current");
  await expect(current).toContainText("انفتح مرتين");
  await expect(current.getByRole("button", { name: "إيقاف رابط المشاهدة" })).toBeVisible();
});
