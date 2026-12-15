import { expect, test } from "@playwright/test";

/*
 * The public site (owner, Nov 2026): «طلب خدمة» checks the form in the browser with the
 * server's own rules, then shows the request number; staff confirm a request on
 * «طلبات الموقع» and land on the booked survey.
 */

test("a visitor books an open survey time", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "دخول الموظفين" }).last()).toHaveAttribute("href", "/dev/preview/login");

  const form = page.locator("#book form");
  const send = form.getByRole("button", { name: /^احجز|أرسل الطلب/ });
  await send.click();
  await expect(form.getByText("اختر خدمة وحدة على الأقل")).toBeVisible();
  await expect(form.getByText("اختر اليوم والوقت")).toBeVisible();

  await form.getByRole("button", { name: "دهانات داخلية" }).click();
  // service cities come from the settings as a list
  await form.getByLabel("المدينة").selectOption("الخرج");
  // the map opens on the chosen city; a tap sets the survey's exact spot
  const map = form.getByRole("region", { name: "خريطة لتحديد موقع المعاينة" });
  await expect(map).toBeVisible();
  // the box shows before Leaflet has loaded: tap once the map is live
  await expect(map).toHaveClass(/leaflet-container/);
  await map.click({ position: { x: 120, y: 120 } });
  await expect(form.getByText("تم تحديد الموقع على الخريطة")).toBeVisible();
  // only open times: tomorrow's 10:00 and 1:00 are held in the sample
  const days = form.getByRole("radiogroup", { name: "اليوم" }).getByRole("radio");
  await days.first().click();
  const times = form.getByRole("radiogroup", { name: "الوقت" }).getByRole("radio");
  await expect(times.first()).toBeVisible();
  await times.first().click();
  await form.getByLabel("الاسم").fill("فهد");
  await form.getByLabel("رقم الجوال").fill("0551110022");
  await expect(send).toContainText("احجز");
  await send.click();
  await expect(page.getByRole("status")).toContainText("R-2026-004");
});

test("staff confirm a website request and open the booked survey", async ({ page }) => {
  await page.goto("/dev/preview/clients/requests");
  await expect(page.locator("#req-R-2026-003")).toBeVisible();
  // confirmed / rejected ones show under «الكل» only
  await expect(page.locator("#req-R-2026-001")).toHaveCount(0);
  await page.locator("#req-R-2026-003").getByRole("button", { name: "تأكيد وحجز المعاينة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("رقمه مو مسجّل عندنا، فبننشئ عميلاً جديداً.")).toBeVisible();
  await dialog.getByLabel("الساعة").fill("16:30");
  await dialog.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(dialog.getByRole("link", { name: "أرسل له الموعد بالواتساب" })).toHaveAttribute("href", /^https:\/\/wa\.me\/966551110022\?text=.*4%3A30/);
  await expect(dialog.getByRole("link", { name: "افتح المعاينة" })).toHaveAttribute("href", "/dev/preview/clients/CL-2026-003/surveys/SV-2026-004");
  await dialog.getByRole("button", { name: "إغلاق" }).last().click();
  await page.getByRole("radio", { name: "الكل" }).click();
  await expect(page.locator("#req-R-2026-001")).toContainText("أبو محمد العتيبي");
});

test("confirming on a time another visitor holds nearby warns (never blocks)", async ({ page }) => {
  await page.goto("/dev/preview/clients/requests");
  await page.locator("#req-R-2026-003").getByRole("button", { name: "تأكيد وحجز المعاينة" }).click();
  const dialog = page.getByRole("dialog");
  // R-2026-002 holds 10:00 three days from now in the sample
  const d = new Date();
  d.setDate(d.getDate() + 3);
  await dialog.getByLabel("يوم المعاينة").fill(d.toISOString().slice(0, 10));
  await dialog.getByLabel("الساعة").fill("10:30");
  await expect(dialog.getByRole("alert")).toContainText("R-2026-002");
  await expect(dialog.getByRole("button", { name: "تأكيد", exact: true })).toBeEnabled();
});

test("the site lists only the services shown; with none, booking turns into WhatsApp", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.locator("[data-section=services]")).not.toContainText("بلاط وسيراميك");
  await page.goto("/dev/preview/site/no-services");
  await expect(page.locator("#book form")).toHaveCount(0);
  await expect(page.locator("#book").getByRole("link", { name: "كلّمنا واتساب" })).toHaveAttribute("href", /^https:\/\/wa\.me\/966552972200/);
});

test("a pin belongs to its city: changing the city clears it", async ({ page }) => {
  await page.goto("/dev/preview/site");
  const form = page.locator("#book form");
  await form.getByLabel("المدينة").selectOption("الخرج");
  const map = form.getByRole("region", { name: "خريطة لتحديد موقع المعاينة" });
  // the box shows before Leaflet has loaded: tap once the map is live
  await expect(map).toHaveClass(/leaflet-container/);
  await map.click({ position: { x: 120, y: 120 } });
  await expect(form.getByText("تم تحديد الموقع على الخريطة")).toBeVisible();
  await form.getByLabel("المدينة").selectOption("الرياض");
  await expect(form.getByText("تم تحديد الموقع على الخريطة")).toHaveCount(0);
});

test("a typed city opens the map after leaving the field", async ({ page }) => {
  await page.goto("/dev/preview/site/free-city");
  const form = page.locator("#book form");
  await form.getByLabel("المدينة").fill("الحريق");
  await form.getByLabel("الحي").click();
  await expect(form.getByRole("region", { name: "خريطة لتحديد موقع المعاينة" })).toBeVisible();
});

test("the footer names the company with its unified number (VAT number only once set)", async ({ page }) => {
  await page.goto("/dev/preview/site");
  const company = page.getByTestId("site-company");
  await expect(company).toContainText("مؤسسة لاست كوت");
  await expect(company).toContainText("الرقم الموحد: 7012345678");
  await expect(company).not.toContainText("الرقم الضريبي");
});

test("once the company has a VAT number the footer shows it", async ({ page }) => {
  await page.goto("/dev/preview/site/vat");
  await expect(page.getByTestId("site-company")).toContainText("الرقم الضريبي: 310123456700003");
});

test("the top sections stack: each next one slides up over the one before; the rest fade in", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.locator("html")).toHaveClass(/site-stack/);
  // a card far below starts hidden (checked first, before any scrolling brings it near)
  const card = page.locator("#how [data-reveal]").first();
  await expect(card).toHaveCSS("opacity", "0");
  const stack = page.locator("[data-stack]");
  await expect(stack).toHaveCount(3);
  await expect(stack.first()).toHaveCSS("position", "sticky");
  // scrolled into «why us»: the hero holds (it doesn't scroll away) while «why us» covers it
  await page.evaluate(() => window.scrollTo(0, document.querySelectorAll<HTMLElement>("[data-stack]")[1].offsetTop - 200));
  await expect.poll(async () => Math.round((await stack.first().boundingBox())!.y + (await stack.first().boundingBox())!.height)).toBeGreaterThan(200);
  // the booking section scrolls normally, over the stack
  await expect(page.locator("#book")).toHaveCSS("position", "relative");
  await expect(page.locator("#book")).toHaveCSS("z-index", "1");
  // a link to a section still lands on it, right under the header
  await page.evaluate(() => document.getElementById("book")!.scrollIntoView());
  // (the header is 57 px with a mouse, taller on touch screens where its buttons are finger-sized)
  const header = Math.round((await page.locator("header").first().boundingBox())!.height);
  await expect.poll(async () => Math.round((await page.locator("#book").boundingBox())!.y)).toBe(header);
  // from far below, the «services» link brings the services back (not just a few pixels)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.evaluate(() => document.querySelector<HTMLAnchorElement>('a[href="#services"]')!.click());
  await expect.poll(() => page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("[data-section=services]"))).toBe(true);
  // … and shows once scrolled to
  await card.scrollIntoViewIfNeeded();
  await expect(card).toHaveAttribute("data-shown", "");
  await expect(card).toHaveCSS("opacity", "1");
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("nothing sticks and nothing is hidden", async ({ page }) => {
    await page.goto("/dev/preview/site");
    // only once the motion script ran (before it, nothing sticks or hides anyway)
    await expect(page.locator("html")).toHaveClass(/site-motion/);
    await expect(page.locator("[data-stack]").first()).toHaveCSS("position", "relative");
    await expect(page.locator("[data-stack]").nth(1)).toHaveCSS("position", "static");
    await expect(page.locator("#how [data-reveal]").first()).toHaveCSS("opacity", "1");
  });
});

test("phones: a stacked section taller than the screen holds with its end above the booking bar", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "the bar shows on phones only (under md)");
  await page.goto("/dev/preview/site");
  await expect(page.locator("html")).toHaveClass(/site-stack/);
  const [top, height, bar, vh] = await page.evaluate(() => {
    const s = document.querySelector<HTMLElement>("[data-section=services]")!;
    return [parseFloat(s.style.getPropertyValue("--stack-top")), s.offsetHeight, document.querySelector<HTMLElement>("[data-site-bar]")!.offsetHeight, innerHeight];
  });
  expect(bar).toBeGreaterThan(40);
  expect(top).toBe(Math.min(57, vh - bar - height));
});

test("visitors switch the site between Arabic and English (same page, same address)", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("link", { name: "Staff sign-in" }).first()).toBeVisible();
  // and back
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("link", { name: "دخول الموظفين" }).first()).toBeVisible();
});

test("a message shown before switching the language follows the new language", async ({ page, context }) => {
  await context.clearPermissions();
  await page.goto("/dev/preview/site");
  const form = page.locator("#book form");
  await form.getByLabel("المدينة").selectOption("الخرج");
  await form.getByRole("button", { name: "استخدم موقعي الحالي" }).click();
  await expect(form.getByText("ما قدرنا نحدد موقعك", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("#book form").getByText("We couldn't get your location", { exact: false })).toBeVisible();
  // the city list reads in English too (the value stays the company's)
  await expect(page.locator("#book form").getByLabel("City").locator("option:checked")).toHaveText("Al Kharj");
  await page.getByRole("button", { name: "العربية" }).click();
});

test("the booking map opens on the quiet background, whatever staff chose on this device", async ({ page }) => {
  // the quiet (vector) map's host isn't reachable from the test machine: its style is answered here
  await page.route("https://tiles.openfreemap.org/styles/**", (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#d9cbb5" } }] } }));
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.addInitScript(() => localStorage.setItem("map-layer", "satellite"));
  await page.goto("/dev/preview/site");
  const form = page.locator("#book form");
  await form.getByLabel("المدينة").selectOption("الخرج");
  await expect(form.getByRole("button", { name: "هادئة" })).toHaveAttribute("aria-pressed", "true");
  // the visitor may switch; it isn't saved over the staff's choice
  await expect(form.locator(".leaflet-container")).toBeVisible();
  await form.getByRole("button", { name: "خريطة", exact: true }).click();
  await expect(form.getByRole("button", { name: "خريطة", exact: true })).toHaveAttribute("aria-pressed", "true");
  // give the map's save effect its chance, then check nothing was written over the staff's choice
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => localStorage.getItem("map-layer"))).toBe("satellite");
});

test("phones: booking fields are typed at 16px (iPhone zooms the page into smaller fields)", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 640, "phones only");
  await page.goto("/dev/preview/site");
  await expect(page.locator("#book form").getByLabel("الاسم")).toHaveCSS("font-size", "16px");
});

test("the hero has no services line above the headline (owner, Nov 2026)", async ({ page }) => {
  await page.goto("/dev/preview/site");
  const hero = page.locator("[data-stack]").first();
  await expect(hero.getByText("دهانات داخلية")).toHaveCount(0);
});

for (const [w, h] of [[412, 760], [390, 664], [360, 640]] as const) {
  test(`phones ${w}×${h}: the first screen ends above the booking bar (nothing hidden behind it)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/dev/preview/site");
    await expect(page.locator("html")).toHaveClass(/site-stack/);
    const bar = (await page.locator("[data-site-bar]").boundingBox())!;
    const hero = (await page.locator("[data-stack]").first().boundingBox())!;
    // the hero (headline, buttons and the four promises) fills exactly the space between the header
    // and the bar — measured, not a fixed guess
    expect(Math.abs(hero.y + hero.height - bar.y)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--site-bar"))).toBe(`${Math.round(bar.height)}px`);
  });
}

test("phones: a field typed into is never hidden under the booking bar", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "the bar shows on phones only");
  await page.goto("/dev/preview/site");
  await expect(page.locator("html")).toHaveClass(/site-motion/);
  const field = page.locator("#book form").getByLabel("رقم الجوال");
  await field.focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).scrollIntoView({ block: "end" }));
  const bar = (await page.locator("[data-site-bar]").boundingBox())!;
  const f = (await field.boundingBox())!;
  expect(f.y + f.height).toBeLessThanOrEqual(bar.y + 1);
});

test("tablets: the first screen starts right under the header, whatever its height", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/dev/preview/site");
  await expect(page.locator("html")).toHaveClass(/site-stack/);
  const header = (await page.locator("[data-site-header]").boundingBox())!;
  const hero = (await page.locator("[data-stack]").first().boundingBox())!;
  // the hero fills the screen under the header exactly (nothing hidden under a taller header)
  expect(Math.abs(header.height + hero.height - 1180)).toBeLessThanOrEqual(1);
});

for (const lang of ["ar", "en"] as const) {
  for (const w of [412, 390, 360, 320] as const) {
    test(`phones ${w}px (${lang}): the four promises stay inside their own boxes, one line each from 360px`, async ({ page, context }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: lang, url: "http://localhost" }]);
      await page.setViewportSize({ width: w, height: 760 });
      await page.goto("/dev/preview/site");
      const items = page.locator("[data-stack]").first().locator("ul li");
      await expect(items).toHaveCount(4);
      const boxes = await items.evaluateAll((els) =>
        els.map((el) => {
          const li = el.getBoundingClientRect();
          const text = el.querySelector("span:last-child")!;
          const t = text.getBoundingClientRect();
          return { li: { left: li.left, right: li.right }, text: { left: t.left, right: t.right }, lines: Math.round(t.height / parseFloat(getComputedStyle(text).lineHeight)) };
        }),
      );
      for (const b of boxes) {
        // the words never run out of their own box (into the next column or off the screen)
        expect(b.text.left).toBeGreaterThanOrEqual(b.li.left - 1);
        expect(b.text.right).toBeLessThanOrEqual(b.li.right + 1);
        if (w >= 360) expect(b.lines).toBe(1);
      }
    });
  }
}

test("the address is always the site; a signed-in member goes to his dashboard from it (Saleh, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.getByTestId("site-staff")).toHaveAttribute("href", "/dev/preview/login");
  await page.goto("/dev/preview/site?member=1");
  const staff = page.getByTestId("site-staff");
  await expect(staff).toHaveAttribute("href", "/dev/preview/dashboard");
  await staff.click();
  await expect(page).toHaveURL(/\/dev\/preview\/dashboard$/);
  // the side menu's home is the dashboard
  await expect(page.locator('a[href="/dev/preview/dashboard"]').first()).toBeAttached();
});
