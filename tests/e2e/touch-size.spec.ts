import { expect, test } from "@playwright/test";

/**
 * Every control a finger presses is at least 44 px on a touch screen (Sara / عبدالعزيز, Dec 2026):
 * the materials page's brand row and the small icon buttons; a mouse keeps the compact size.
 */
test("materials page: brand-row controls and icon buttons are 44 px on touch", async ({ page, isMobile, hasTouch }) => {
  await page.goto("/dev/preview/catalogue/products");
  const sizes = await page.locator("main button:visible").evaluateAll((els) =>
    els.map((e) => ({ label: e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "", h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width })),
  );
  const small = sizes.filter((s) => s.h < 43.5 || s.w < 43.5);
  if (isMobile || hasTouch) expect(small, JSON.stringify(small.slice(0, 8))).toEqual([]);
  else expect(sizes.length).toBeGreaterThan(5);
});
