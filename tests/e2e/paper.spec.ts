import { expect, test } from "@playwright/test";

/**
 * A document is one sheet of paper on every screen (owner, Nov 2026): the same layout as on a
 * wide screen, scaled as a whole — never re-flowed, no column hidden behind a sideways scroll.
 */
for (const width of [360, 820, 1280]) {
  test(`the quote on the client page at ${width}px keeps the paper's layout`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dev/preview/portal/quote");
    const sheet = page.locator(".paper-sheet").first();
    await expect(sheet).toBeVisible();
    const fit = await sheet.evaluate((el) => {
      const zoom = Number(getComputedStyle(el).zoom || "1");
      const box = el.getBoundingClientRect();
      const amount = el.querySelector("thead th:last-child")!.getBoundingClientRect();
      const title = el.querySelector("header > div:last-child")!.getBoundingClientRect();
      const org = el.querySelector("header > div:first-child")!.getBoundingClientRect();
      const table = el.querySelector("table")!.parentElement!;
      return {
        zoom,
        inside: box.left >= -1 && box.right <= window.innerWidth + 1,
        amountVisible: amount.left >= box.left - 1 && amount.right <= box.right + 1,
        sameRow: Math.abs(title.top - org.top) < 30,
        tableScrolls: table.scrollWidth > table.clientWidth + 1,
      };
    });
    expect(fit.inside).toBe(true);
    expect(fit.amountVisible).toBe(true);
    expect(fit.sameRow).toBe(true);
    expect(fit.tableScrolls).toBe(false);
    if (width < 800) expect(fit.zoom).toBeLessThan(1);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(1);
  });
}

test("print keeps the page's own size (no scaling)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/dev/preview/portal/quote");
  await page.emulateMedia({ media: "print" });
  const zoom = await page.locator(".paper-sheet").first().evaluate((el) => getComputedStyle(el).zoom);
  expect(Number(zoom)).toBe(1);
});

// before the page's script runs (or if it never does) the sheet never pushes the page sideways
// nor runs over a side column
test.describe("first paint, without the script", () => {
  test.use({ javaScriptEnabled: false });
  for (const [width, url] of [[360, "/dev/preview/portal/quote"], [1024, "/dev/preview/contracts/detail"], [1150, "/dev/preview/contracts/detail"], [1280, "/dev/preview/quotations/detail"], [1440, "/dev/preview/contracts/detail"], [390, "/dev/preview/contracts/detail"], [800, "/dev/preview/print/contracts/C-2026-003/materials"], [990, "/dev/preview/print/quotations/C-2026-003/framing"]] as const) {
    test(`${url} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      const r = await page.evaluate(() => {
        const sheet = document.querySelector(".paper-sheet")!.getBoundingClientRect();
        const fit = document.querySelector(".paper-fit")!.getBoundingClientRect();
        return { sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth, over: sheet.right - fit.right, under: fit.left - sheet.left };
      });
      expect(r.sideways).toBeLessThanOrEqual(1);
      expect(r.over).toBeLessThanOrEqual(1);
      expect(r.under).toBeLessThanOrEqual(1);
    });
  }
});

/**
 * A sheet on screen is A4 (owner, Dec 2026: «A4 on the page, in the app and on the web»): at least
 * 210 × 297 — a short invoice shows as a full sheet, a longer document grows like more pages; the
 * landscape bill of quantities is 297 × 210. Print / PDF: the page itself is A4.
 */
for (const width of [360, 820, 1280]) {
  test(`the invoice is an A4 sheet at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dev/preview/invoices/detail");
    const ratio = await page.locator(".paper-sheet article").first().evaluate((el) => {
      const b = el.getBoundingClientRect();
      return b.height / b.width;
    });
    expect(ratio).toBeGreaterThan(297 / 210 - 0.01);
    expect(ratio).toBeLessThan(297 / 210 + 0.01);
  });
}

test("the priced bill of quantities is a landscape A4 sheet", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/dev/preview/print/quotations/C-2026-003/materials/priced");
  const ratio = await page.locator(".paper-sheet article").first().evaluate((el) => {
    const b = el.getBoundingClientRect();
    return b.height / b.width;
  });
  expect(ratio).toBeGreaterThan(210 / 297 - 0.01);
});

test("print: A4 pages, no sheet shape forced on them", async ({ page }) => {
  await page.goto("/dev/preview/invoices/detail");
  const pageSize = await page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).some((r) => r instanceof CSSPageRule && /A4/i.test(r.style.getPropertyValue("size"))));
  expect(pageSize).toBe(true);
  await page.emulateMedia({ media: "print" });
  const shape = await page.locator(".paper-sheet article").first().evaluate((el) => ({ ar: getComputedStyle(el).aspectRatio, minH: getComputedStyle(el).minHeight }));
  expect(shape).toEqual({ ar: "auto", minH: "0px" });
});

/** A document longer than one A4 sheet grows (like more pages) — never cut off at the sheet's height. */
for (const path of ["/dev/preview/print/quotations/C-2026-003/framing", "/dev/preview/print/quotations/C-2026-003/materials/priced", "/dev/preview/print/contracts/C-2026-003/materials"]) {
  test(`nothing of ${path} is cut off on screen`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(path);
    const cut = await page.locator(".paper-sheet article").first().evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(cut).toBeLessThanOrEqual(1);
  });
}

/**
 * Safari (owner's iPhone, Dec 2026): `aspect-ratio` + `overflow: clip` cut the client page's contract at
 * the first A4 height — WebKit drops the content-based minimum height there. The A4 shape is a
 * MIN-HEIGHT from the sheet's width instead (never a ratio), so no engine can cut a long document.
 */
test("the A4 shape is a minimum height, never a ratio that a browser could cut", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/preview/portal/work");
  const sheets = await page.locator(".paper-sheet article").evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      return { ar: s.aspectRatio, minH: parseFloat(s.minHeight), w: (el as HTMLElement).offsetWidth, cut: el.scrollHeight - el.clientHeight };
    }),
  );
  expect(sheets.length).toBeGreaterThan(0);
  for (const s of sheets) {
    expect(s.ar).toBe("auto");
    expect(s.minH).toBeGreaterThan(s.w * 1.4);
    expect(s.cut).toBeLessThanOrEqual(1);
  }
});

// Owner, Dec 2026 (the cameras quote, downloaded and printed): the downloaded PDF's second page
// was filled with the page's beige background, the terms box was cut between two pages, and a
// printed logo showed a thin line at its edge (the mask's edge).
test("print: white page, boxes kept whole, the logo printed as its own image", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote-items");
  await page.emulateMedia({ media: "print" });
  const got = await page.evaluate(() => {
    const terms = document.querySelector("[data-testid=items-terms]")!;
    const logo = document.querySelector(".paper-sheet [data-brand-logo]")!;
    const img = logo.querySelector("img")!;
    const masks = [...logo.querySelectorAll(":scope > span")].map((s) => getComputedStyle(s).display);
    return {
      body: getComputedStyle(document.body).backgroundColor,
      html: getComputedStyle(document.documentElement).backgroundColor,
      terms: getComputedStyle(terms).breakInside,
      row: getComputedStyle(document.querySelector(".paper-sheet tbody tr")!).breakInside,
      img: getComputedStyle(img).visibility,
      masks,
    };
  });
  expect(got.body).toBe("rgb(255, 255, 255)");
  expect(["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"]).toContain(got.html);
  expect(got.terms).toBe("avoid");
  expect(got.row).toBe("avoid");
  expect(got.img).toBe("visible");
  expect(got.masks.every((d) => d === "none")).toBe(true);
});

// Owner, Dec 2026: a 5-item quote printed on two pages (the terms alone on the second).
// At the A4 printable size (190 × 273 mm with the PDF's margins) a short items quote is one page.
test("print: a short items quote fits one A4 page", async ({ page }) => {
  await page.setViewportSize({ width: 718, height: 1032 });
  await page.goto("/dev/preview/portal/quote-items");
  await page.emulateMedia({ media: "print" });
  const rows = await page.locator(".paper-sheet tbody tr").count();
  expect(rows).toBeLessThanOrEqual(6);
  const h = await page.locator("[data-testid=items-terms]").evaluate((t) => t.closest("article")!.getBoundingClientRect().height);
  expect(h).toBeLessThanOrEqual(1032);
});

test("a large phone font never pushes a document's table past its sheet (CI, Dec 2026: the priced bill of quantities)", async ({ page, browserName }, info) => {
  test.skip(info.project.name !== "desktop" || browserName !== "chromium", "font size is set through Chromium's protocol");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  await page.setViewportSize({ width: 390, height: 800 });
  // The sheet is laid out at a fixed width; its 11 columns of figures never wrap, so every space
  // that grows with the phone's font (rem paddings) pushed the table past the sheet (CI: 1059 > 994
  // at 130 %). The paddings of the cells and the sheet are compared at the browser's own font and at
  // a large one (21 px ≈ 130 %): they must stay the same. (Measuring the text itself isn't reliable
  // here: the sheet is zoomed to the screen, and the zoom differs with the font, so the tiny zoomed
  // text rounds differently on CI's fonts.)
  const spaces = async (path: string, standard: number) => {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard, fixed: 13 } });
    await page.goto(path);
    await expect(page.locator("article table").first()).toBeVisible();
    return page.locator("article table").evaluateAll((ts) =>
      ts.map((t) => {
        const px = (e: Element) => {
          const s = getComputedStyle(e);
          return parseFloat(s.paddingLeft) + parseFloat(s.paddingRight);
        };
        const cells = [...t.querySelectorAll("th, td")].reduce((sum, c) => sum + px(c), 0);
        return { cells: Math.round(cells), sheet: Math.round(px(t.closest("article")!)) };
      }),
    );
  };
  for (const path of ["/dev/preview/print/contracts/C-2026-003/materials/priced", "/dev/preview/print/quotations/Q-2026-001/materials/priced"]) {
    const normal = await spaces(path, 16);
    const large = await spaces(path, 21);
    expect(large, path).toEqual(normal);
  }
});
