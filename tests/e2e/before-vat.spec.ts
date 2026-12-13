import { expect, test } from "@playwright/test";

/** Registering for VAT (owner, Dec 2026): an offer priced without VAT before can't be accepted — a new version first. */
test("the client sees «the offer is being updated» and no answer on an offer priced before the registration", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote");
  await expect(page.locator("#answer")).toHaveCount(1);
  await page.goto("/dev/preview/portal/quote-before-vat");
  await expect(page.getByTestId("portal-before-vat")).toContainText("العرض قيد التحديث");
  await expect(page.locator("#answer")).toHaveCount(0);
  // the old figure and its PDF aren't offered while the offer is being updated
  await expect(page.getByText("تحميل عرض السعر PDF")).toHaveCount(0);
  await expect(page.getByTestId("portal-shared")).toHaveCount(0);
});

test("staff: the quote says to price a new version; only that is offered", async ({ page }) => {
  await page.goto("/dev/preview/quotations/before-vat");
  await expect(page.getByTestId("quote-before-vat")).toContainText("هذا العرض بدون ضريبة");
  await expect(page.getByTestId("before-vat-reprice")).toHaveAttribute("href", /\/quotations\/Q-[\d-]+\/edit$/);
  await expect(page.getByRole("link", { name: /إنشاء عقد/ })).toHaveCount(0);
  await expect(page.getByTestId("issue-quote")).toHaveCount(0);
  await expect(page.getByTestId("contract-without-acceptance")).toHaveCount(0);
  // no reminder / new link to the client while there is nothing he can answer
  await expect(page.getByRole("button", { name: /رابط جديد/ })).toHaveCount(0);
});

test("staff: a contract sent before the registration offers no send, link or WhatsApp reminder", async ({ page }) => {
  await page.goto("/dev/preview/contracts/sent");
  const card = page.locator("#client-page");
  await expect(card.getByRole("button", { name: "رابط جديد (يلغي القديم)" })).toHaveCount(1);
  await page.goto("/dev/preview/contracts/sent-before-vat");
  await expect(page.locator("main")).toContainText("C-2026");
  // the card itself is there (stopping the link stays possible)
  await expect(card.getByRole("button", { name: "إلغاء الرابط" })).toHaveCount(1);
  await expect(card.getByRole("button", { name: /^(رابط جديد \(يلغي القديم\)|إرسال العقد للعميل)$/ })).toHaveCount(0);
  await expect(card.getByRole("link", { name: /إرسال بالواتساب|أرسل من واتسابي/ })).toHaveCount(0);
});

test("the client page of a contract sent before the registration: being updated, nothing to sign, no old text", async ({ page }) => {
  await page.goto("/dev/preview/portal");
  await expect(page.locator("#accept")).toHaveCount(1);
  await page.goto("/dev/preview/portal/contract-before-vat");
  await expect(page.getByTestId("portal-before-vat")).toContainText("العرض قيد التحديث");
  await expect(page.locator("#accept")).toHaveCount(0);
  await expect(page.getByText("تحميل العقد PDF")).toHaveCount(0);
});
