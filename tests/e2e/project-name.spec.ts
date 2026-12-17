import { expect, test } from "@playwright/test";

/**
 * «اسم المشروع» (owner, Dec 2026: «I wrote مجلس السهلي — why isn't it on the quote?»): the survey's
 * title is the project's name, on the quote and contract documents, the client page, invoices,
 * receipt vouchers and the lists.
 */
test("the project's name on the quote, contract, client page and money documents", async ({ page }) => {
  await page.goto("/dev/preview/quotations/detail");
  await expect(page.getByTestId("detail-project")).toHaveText("فيلا النرجس");
  await expect(page.getByTestId("doc-project").first()).toHaveText("المشروع: فيلا النرجس");

  await page.goto("/dev/preview/contracts/detail");
  await expect(page.getByTestId("detail-project")).toHaveText("فيلا النرجس");
  await expect(page.getByTestId("contract-project").first()).toHaveText("اسم المشروع: فيلا النرجس");

  await page.goto("/dev/preview/portal");
  await expect(page.getByTestId("portal-project")).toHaveText("فيلا النرجس");
  await page.goto("/dev/preview/portal/quote");
  await expect(page.getByTestId("portal-project")).toHaveText("فيلا النرجس");
  await expect(page.getByTestId("doc-project").first()).toHaveText("المشروع: فيلا النرجس");

  await page.goto("/dev/preview/projects/detail");
  await expect(page.getByTestId("detail-project")).toHaveText("مجلس السهلي");
  await page.goto("/dev/preview/projects");
  await expect(page.getByTestId("list-project").first()).toContainText("مجلس السهلي");

  await page.goto("/dev/preview/invoices/detail");
  await expect(page.getByTestId("doc-project")).toHaveText("فيلا النرجس");
  await page.goto("/dev/preview/receipt");
  await expect(page.getByTestId("doc-project")).toHaveText("فيلا النرجس");
  // the handover certificate, the additional-works document and the measurement sheet name it too
  await page.goto("/dev/preview/print/handover/C-2026-003");
  // the name is direction-isolated (an Arabic name on the English record — Sara, Dec 2026)
  await expect(page.getByTestId("doc-project")).toHaveText("المشروع: \u2068مجلس السهلي\u2069");
  await page.goto("/dev/preview/print/addenda/AD-2026-001");
  await expect(page.getByTestId("doc-project")).toHaveText("فيلا النرجس");
  await page.goto("/dev/preview/print/measurements/MS-2026-001");
  await expect(page.getByTestId("doc-project")).toHaveText("مجلس السهلي");
});

test("the survey's title field says it is the project's name", async ({ page }) => {
  await page.goto("/dev/preview/clients/survey");
  await expect(page.getByText("اسم المشروع", { exact: true }).first()).toBeVisible();
});
