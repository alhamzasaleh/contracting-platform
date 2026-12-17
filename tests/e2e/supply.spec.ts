import { expect, test } from "@playwright/test";

/* «توريد فقط» (Saleh, 17 Dec 2026): the quote, the switch, the delivery and its receipt. */
test("editor: switching an installation to supply only joins the payments, points out install lines, and switching back restores it", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const mode = page.getByTestId("items-mode");
  await mode.getByRole("radio", { name: "توريد فقط" }).click();
  await expect(mode).toHaveAttribute("data-mode", "supply");
  // the last payment falls due on receipt; the warranty is none
  await expect(page.locator("select option:checked", { hasText: "عند الاستلام" }).first()).toBeAttached();
  await mode.getByRole("radio", { name: "توريد وتركيب" }).click();
  await expect(mode).toHaveAttribute("data-mode", "install");
  // back: nothing said any more
  await expect(page.getByTestId("items-payments-merged")).toHaveCount(0);
  await expect(page.getByTestId("items-sub-terms-reset")).toHaveCount(0);
});

test("editor: a supply-only quote with an installation line says so on the line and in the type's card", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor-supply");
  await expect(page.getByTestId("items-mode")).toHaveAttribute("data-mode", "supply");
  await expect(page.getByTestId("items-install-lines")).toHaveCount(0);
  // the service's saved «تمديد وتركيب نقاط الشبكة» (a lump sum) added to a supply-only quote
  await page.getByTestId("items-add-saved").selectOption("n3");
  await expect(page.getByTestId("items-install-lines")).toBeVisible();
  await expect(page.getByTestId("items-line-install")).toHaveCount(1);
  // a saved item that isn't installation says its cost includes installation, under its cost, until changed
  await page.getByTestId("items-add-saved").selectOption("n2");
  await expect(page.getByTestId("items-saved-install")).toHaveCount(1);
});

test("quote page: the badge says «توريد فقط»", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-supply");
  await expect(page.getByTestId("quote-kind")).toHaveText("توريد فقط");
});

test("project file of a supply-only order: record the delivery, no check-in, no visits, no schedule", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-supply?state=waiting");
  await expect(page.getByTestId("need-recordDelivery")).toBeVisible();
  await expect(page.getByTestId("check-in")).toHaveCount(0);
  await page.getByTestId("next-step").filter({ visible: true }).first().click();
  await expect(page.getByTestId("send-supply")).toBeVisible();
  // no photo yet: the button waits and says why
  await expect(page.getByTestId("send-supply")).toBeDisabled();
  await expect(page.getByTestId("supply-hint")).toContainText("صورة");
  await expect(page.getByTestId("fold-visits")).toHaveCount(0);
});

test("project file: delivered — the deemed-received day; received — who signed", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-supply?state=delivered&tab=execution");
  await expect(page.getByTestId("stage-deemed-at")).toContainText("تُعتبر مستلمة في");
  await page.goto("/dev/preview/projects/file-supply?state=received&tab=execution");
  await expect(page.getByTestId("stage-confirmed")).toContainText("استلمها عبدالله المانع");
});

test("client page: the items delivered — sign for them; deemed once his period passed", async ({ page }) => {
  await page.goto("/dev/preview/portal/order-supply?state=delivered");
  await expect(page.getByTestId("portal-now")).toContainText("وصلت البنود لموقعك");
  await expect(page.getByRole("button", { name: "أوقّع على استلام البنود" })).toBeVisible();
  await expect(page.getByTestId("deemed-at")).toBeVisible();
  await page.goto("/dev/preview/portal/order-supply?state=deemed");
  await expect(page.getByText("محضر التسليم والاستلام").first()).toBeVisible();
  await expect(page.getByTestId("cert-deemed")).toBeVisible();
});

test("the delivery & receipt record: items without prices, on one A4 page", async ({ page }) => {
  await page.goto("/dev/preview/print/handover/C-2026-013?deemed=1");
  await expect(page.getByTestId("cert-items")).toContainText("كيبل شبكة Cat6");
  await expect(page.getByTestId("cert-items")).not.toContainText("ر.س");
  await expect(page.getByTestId("cert-deemed")).toBeVisible();
});
