import { expect, test } from "@playwright/test";

/* Subcontractor account (owner, Nov 2026): totals over all projects, statement, vouchers, his own page. */
test("subcontractors page: his account across projects, statement, voucher numbers, his page link", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  // one project: its own totals are his account (no second box repeating them — Sara, Dec 2026)
  await expect(page.getByText(/حسابه في كل المشاريع/)).toHaveCount(0);
  await expect(page.getByTestId("sub-agreement").first().getByText("الرصيد المستحق له")).toBeVisible();
  await expect(page.getByRole("link", { name: "كشف الحساب" }).first()).toHaveAttribute("href", "/dev/preview/print/subcontractors/SC-2026-001/statement");
  await expect(page.getByRole("link", { name: "SP-2026-001" })).toHaveAttribute("href", "/dev/preview/print/sub-payments/SP-2026-001");
  // the note typed with a work entry shows under it for the team (Dec 2026), never on his own page
  await expect(page.getByTestId("work-note")).toHaveText("الصالة والممر، تقفيل الألواح");
  const link = page.getByTestId("sub-link").first();
  await link.getByRole("button", { name: "رابط جديد (يلغي القديم)" }).click();
  await expect(link.getByText("https://example.test/s/SC-2026-001/preview")).toBeVisible();
});

test("statement: every entry by date with a running balance", async ({ page }) => {
  await page.goto("/dev/preview/print/subcontractors/SC-2026-001/statement");
  const doc = page.getByTestId("sub-statement");
  await expect(doc.getByText("كشف حساب مقاول باطن")).toBeVisible();
  // «سند صرف SP-…» (Sara, 2d: «دفعة مدفوعة» repeated itself)
  await expect(doc.getByText(/سند صرف/).first()).toBeVisible();
  // 1800 + 2400 earned − 1800 paid = 2400 due
  await expect(doc.getByText(/2,400\.00/).first()).toBeVisible();
});

test("his page: projects, payments with vouchers, statement PDF", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  await expect(page.getByText("الصالة والممر")).toHaveCount(0);
  await expect(page.getByTestId("sub-item")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "SP-2026-001" })).toHaveAttribute("href", "/s/SC-2026-001/previewtoken0001/voucher/SP-2026-001");
  await expect(page.getByRole("link", { name: /تحميل كشف الحساب PDF/ })).toHaveAttribute("href", "/s/SC-2026-001/previewtoken0001/pdf/statement");
  // the bank's transfer proof of a payment to him (owner, Dec 2026)
  await expect(page.getByTestId("sub-proof")).toHaveAttribute("href", "/s/SC-2026-001/previewtoken0001/proof/SP-2026-001");
});

test("payment voucher document", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-001");
  const doc = page.getByTestId("sub-voucher");
  await expect(doc.getByText("سند صرف")).toBeVisible();
  await expect(doc.getByText(/مؤسسة الإتقان للجبس/).first()).toBeVisible();
});

test("project page: its subcontractors, linked to their card", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail");
  const box = page.getByTestId("project-subs");
  await expect(box.getByRole("link", { name: /مؤسسة الإتقان للجبس/ })).toHaveAttribute("href", "/dev/preview/projects/subcontractors/SC-2026-001");
});

test("an expired link is extended 90 days and stays the same link (piece 4ح)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001?link=expired");
  const link = page.getByTestId("sub-link").first();
  await expect(page.getByText(/انتهى رابطه في/).first()).toBeVisible();
  await link.getByTestId("sub-link-extend").click();
  await expect(link.getByTestId("sub-link-extended")).toBeVisible();
  await expect(link.getByTestId("sub-link-extended")).toContainText("انمدّ نفس الرابط");
  // extended to the most it can: the button goes, the date reads in the state line (Sara)
  await expect(link.getByTestId("sub-link-extend")).toHaveCount(0);
  await expect(link.getByRole("button", { name: "رابط جديد (يلغي القديم)" })).toBeVisible();
});
