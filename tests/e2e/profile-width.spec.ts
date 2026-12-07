import { expect, test } from "@playwright/test";

/**
 * Owner, Dec 2026: «the profile width must be chosen in pricing, else the price isn't right».
 * Studs / tracks in 50 and 75 mm: with partitions the metal step asks for the width, the problem
 * line says so, and picking a width clears it and changes the price.
 */
test("pricing asks for the stud / track width when partitions are priced", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/calculator");
  await page.getByRole("radio", { name: "جبس بورد" }).click();
  const partitions = page.getByLabel("قواطع", { exact: true });
  await partitions.fill("40");
  const widths = page.getByRole("radiogroup", { name: "عرض القطاع" });
  await expect(widths).toBeVisible();
  await expect(page.getByText("اختر عرض القطاع اللي طلبه العميل").first()).toBeVisible();
  // the total cost card (its own text changes with the stud / track prices)
  const total = page.locator("div", { has: page.getByText("التكلفة", { exact: true }) }).last();
  await widths.getByRole("radio", { name: "50 مم" }).click();
  await expect(page.getByText("اختر عرض القطاع اللي طلبه العميل")).toHaveCount(0);
  const at50 = await total.textContent();
  await widths.getByRole("radio", { name: "75 مم" }).click();
  await expect(total).not.toHaveText(at50 ?? "");
});
