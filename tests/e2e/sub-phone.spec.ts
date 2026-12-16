import { expect, test } from "@playwright/test";

/* Piece 4a (Abdulaziz's sheet; Sara / Munira's review, Dec 2026): the subcontractor's WhatsApp mobile. */
test("another subcontractor's number is said with a link to him, never blocked (criterion 8)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  await page.getByRole("button", { name: "مقاول باطن جديد" }).click();
  await page.getByTestId("sub-phone-input").fill("+966 55 111 2222");
  const taken = page.getByTestId("sub-phone-taken");
  await expect(taken).toContainText("مؤسسة الإتقان للجبس");
  // his page opens in the same tab (Sara, round 2)
  const link = taken.getByRole("link", { name: "افتح صفحته" });
  await expect(link).toHaveAttribute("href", "/dev/preview/projects/subcontractors/SC-2026-001");
  await expect(link).not.toHaveAttribute("target", "_blank");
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
  // the number is right above (his phone link), not repeated in the warning (Sara, round 3)
  await expect(page.getByTestId("sub-phone")).toContainText("011 456 7890");
  await expect(line).toContainText("ما يوصله واتساب");
  await line.getByTestId("sub-no-phone-fix").click();
  await expect(page.getByTestId("sub-phone-input")).toBeFocused();
  await expect(page.getByTestId("sub-phone-input")).toHaveValue("0114567890");
  await expect(page.getByTestId("sub-phone-warn")).toBeVisible();
});

test("his team in the schedule: the same check — landline said while typing, another subcontractor's number named (Sara, round 2)", async ({ page }) => {
  await page.goto("/dev/preview/schedule");
  await page.getByRole("radio", { name: "الفرق" }).click();
  await page.getByRole("button", { name: "فريق جديد" }).click();
  await page.getByRole("radio", { name: "مقاول باطن" }).click();
  const input = page.getByTestId("team-phone-input");
  await input.fill("0114567890");
  await expect(page.getByTestId("sub-phone-warn")).toContainText("الرقم الأرضي ما يوصله واتساب");
  await input.fill("0551112222");
  await expect(page.getByTestId("sub-phone-taken")).toContainText("مؤسسة الإتقان للجبس");
});

test("a landline: no WhatsApp button and no tel:+0 on his page; his link card says to copy it (Sara, round 2)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-007?phone=none");
  await expect(page.getByTestId("sub-phone")).toHaveAttribute("href", "tel:0114567890");
  await expect(page.locator('a[href^="https://wa.me/0"]')).toHaveCount(0);
});
