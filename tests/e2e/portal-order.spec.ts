import { expect, test, type Locator } from "@playwright/test";

/*
 * The client reads, then answers (owner, Nov 2026): on the client page the accept / changes /
 * decline buttons come after the quote or the contract, with a «go to your answer» link at the top.
 */
const top = async (l: Locator) => (await l.boundingBox())!.y;

test("quote stage: the answer comes after the quote document; the top link jumps to it", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote");
  const pdf = page.getByRole("link", { name: /تحميل عرض السعر PDF/ });
  const answer = page.getByText("ردّك على العرض", { exact: true });
  expect(await top(answer)).toBeGreaterThan(await top(pdf));
  await page.getByRole("link", { name: "انزل للرد على العرض" }).click();
  await expect(answer).toBeInViewport();
});

test("contract stage: the signature and acceptance come after the contract and its annex", async ({ page }) => {
  await page.goto("/dev/preview/portal");
  const pdf = page.getByRole("link", { name: /تحميل العقد PDF/ });
  const accept = page.getByText("الموافقة على العرض والعقد", { exact: true });
  expect(await top(accept)).toBeGreaterThan(await top(pdf));
  // the status line at the top says what to do and jumps there (owner, Dec 2026)
  await expect(page.getByTestId("portal-now")).toContainText("العقد جاهز");
  await page.getByTestId("portal-now-go").click();
  await expect(accept).toBeInViewport();
});

test("contract with options: the option is chosen before the contract text it changes", async ({ page }) => {
  await page.goto("/dev/preview/portal/options");
  const pdf = page.getByRole("link", { name: /تحميل العقد PDF/ });
  expect(await top(page.getByRole("radio").first())).toBeLessThan(await top(pdf));
  expect(await top(page.getByText("الموافقة على العرض والعقد", { exact: true }))).toBeGreaterThan(await top(pdf));
});

test("contract with options: the status line asks for the option first, then the signature (Sara, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/portal/options");
  await expect(page.getByTestId("portal-now")).toHaveAttribute("data-now", "choose");
  await page.getByTestId("portal-now-go").click();
  await expect(page.locator("#options-title")).toBeInViewport();
  await page.getByRole("radio").nth(1).click();
  await expect(page.getByTestId("portal-now")).toHaveAttribute("data-now", "sign");
});

test("contract with options: at the signature, the missing choice is said with a link up to the options", async ({ page }) => {
  await page.goto("/dev/preview/portal/options");
  const box = page.locator("#accept");
  await expect(box.getByRole("link", { name: "اختر الخيار اللي يناسبك" })).toHaveAttribute("href", "#options-title");
  await page.getByRole("radio").nth(1).click();
  await expect(box.getByText(/الخيار المختار:/)).toBeVisible();
  await expect(box.getByText("راجع العرض والبنود بالأعلى", { exact: false })).toBeVisible();
});

test("no jump link once answered or under way", async ({ page }) => {
  for (const p of ["/dev/preview/portal/quote-accepted", "/dev/preview/portal/quote-rejected", "/dev/preview/portal/work"]) {
    await page.goto(p);
    await expect(page.getByRole("link", { name: /انزل للرد على العرض|اقرأ ووقّع/ })).toHaveCount(0);
  }
});
