import { expect, test } from "@playwright/test";

/**
 * Transfer receipts (owner, Nov 2026): the client uploads the bank's receipt under the account on his
 * page — the reading fills the form — and finance confirms it (the usual recording dialog, filled from
 * the receipt) or rejects it, on the contract's payments card and on the collections page.
 */
test("the client uploads a receipt: the reading fills the form, he sends it, and sees a rejected one's reason", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  const bank = page.getByTestId("portal-bank");
  await expect(bank.getByTestId("transfer-proofs")).toContainText("ما تأكّد");
  await expect(bank.getByTestId("transfer-proofs")).toContainText("المبلغ ما وصل الحساب");
  await bank.getByTestId("transfer-open").click();
  const form = bank.getByTestId("transfer-form");
  await form.getByTestId("transfer-input").setInputFiles({ name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await expect(form.getByText(/قرأنا الإيصال/)).toBeVisible();
  await expect(form.getByLabel("المبلغ المحوّل")).toHaveValue("2877.49");
  await expect(form.getByLabel("رقم العملية")).toHaveValue("FT26333K7Q");
  await form.getByTestId("transfer-send").click();
  await expect(bank.getByText(/وصلنا الإيصال/)).toBeVisible();
});

test("finance sees the receipt on the contract's payments with what differs, and confirms from the usual dialog", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  const card = page.getByTestId("transfer-proofs-staff");
  await expect(card).toContainText("التاريخ في الإيصال يختلف");
  // money recorded by hand already: the receipt can always be closed without recording it again
  await expect(card.getByTestId("transfer-close")).toBeVisible();
  // a receipt rejected this week: tell the client from WhatsApp, with the reason
  const rejected = card.getByTestId("transfer-rejected");
  await expect(rejected).toContainText("الصورة ما تبيّن المبلغ");
  await expect(rejected.getByRole("link", { name: "أبلغ العميل" })).toHaveAttribute("href", /wa\.me/);
  await expect(card.getByRole("link", { name: "عرض الإيصال" }).first()).toHaveAttribute("href", "/api/transfer-proofs/tp1");
  await card.getByTestId("transfer-confirm").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "تأكيد استلام الحوالة" })).toBeVisible();
  await expect(dialog.getByLabel(/المرجع/)).toHaveValue("FT26333K7Q");
  // a transfer: no payment method to choose
  await expect(dialog.getByText("نقداً")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // rejecting asks for the reason the client will read
  await card.getByTestId("transfer-reject").click();
  await expect(page.getByRole("dialog").getByText(/يظهر للعميل في صفحته/)).toBeVisible();
});

test("the collections page lists the receipts waiting, on their payment", async ({ page }) => {
  await page.goto("/dev/preview/reports");
  await expect(page.getByTestId("transfer-waiting")).toContainText("إيصال حوالة واحد ينتظر التأكيد");
  await expect(page.getByTestId("transfer-proofs-staff")).toContainText("الحساب المستفيد مو حسابنا");
});

test("the project page says a receipt is waiting and opens the contract's payments", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail");
  const link = page.getByTestId("project-transfer-waiting");
  await expect(link).toContainText("إيصال حوالة واحد ينتظر التأكيد");
  await expect(link).toHaveAttribute("href", "/dev/preview/projects/C-2026-003?tab=payments#payments");
});

test("a confirmed receipt stays on its payment with the client's file", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  const done = page.getByTestId("transfer-confirmed").filter({ hasText: "سُجّل المبلغ منه" });
  await expect(done).toContainText("سُجّل المبلغ منه");
  await expect(done.getByRole("link", { name: "عرض الإيصال" })).toHaveAttribute("href", "/api/transfer-proofs/tp-c");
});
