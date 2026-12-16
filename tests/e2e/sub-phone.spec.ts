import { expect, test } from "@playwright/test";

/* Piece 4a (Abdulaziz's sheet; Sara / Munira's review, Dec 2026): the subcontractor's WhatsApp mobile. */
test("another subcontractor's number is said with a link to him, never blocked (criterion 8)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  await page.getByRole("button", { name: "مقاول باطن جديد" }).click();
  await page.getByTestId("sub-phone-input").fill("+966 55 111 2222");
  const taken = page.getByTestId("sub-phone-taken");
  await expect(taken).toContainText("مؤسسة الإتقان للجبس");
  await expect(taken.getByRole("link", { name: "SC-2026-001" })).toHaveAttribute("href", "/dev/preview/projects/subcontractors/SC-2026-001");
  // a landline is said while typing
  await page.getByTestId("sub-phone-input").fill("0114567890");
  await expect(page.getByTestId("sub-phone-warn")).toContainText("الرقم الأرضي ما يوصله واتساب");
});

test("no WhatsApp mobile: the list marks him under «يحتاج إجراء»; his page says what's wrong and opens on the phone", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors?phone=none");
  await page.getByTestId("sub-view-review").click();
  await expect(page.getByTestId("sub-row").filter({ hasText: "ورشة الدقة للدهانات" }).getByTestId("sub-flag-no-phone")).toBeVisible();
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-007?phone=none");
  const line = page.getByTestId("sub-no-phone");
  await expect(line).toContainText("0114567890");
  await expect(line).toContainText("ما يوصله واتساب");
  await line.getByTestId("sub-no-phone-fix").click();
  await expect(page.getByTestId("sub-phone-input")).toBeFocused();
  await expect(page.getByTestId("sub-phone-input")).toHaveValue("0114567890");
  await expect(page.getByTestId("sub-phone-warn")).toBeVisible();
});
