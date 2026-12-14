import { expect, test } from "@playwright/test";

/**
 * Services priced by items (owner, Dec 2026: cameras from a subcontractor, sold with our margin;
 * the quote is the agreement — no contract).
 */
test("the items editor prices each line from its cost and the margin", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  await expect(summary).toContainText("7,711.00");
  // a higher margin raises the price shown before saving
  await page.getByLabel("هامش الربح").fill("35");
  await expect(summary).not.toContainText("7,711.00");
  // the payments must total 100 %
  await page.getByTestId("items-payment").first().getByLabel("النسبة").fill("50");
  await expect(page.getByTestId("items-problems")).toBeVisible();
  await expect(page.getByTestId("items-save")).toBeDisabled();
});

test("«he adds VAT» per line puts his 15% into the cost while the company has no VAT number (owner, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  // per line: his VAT on the lines his quote charged it on
  const boxes = page.getByTestId("items-sub-vat");
  for (const b of await boxes.all()) await b.check();
  await expect(summary).toContainText("6,382.50");
  await boxes.first().uncheck();
  await expect(summary).not.toContainText("6,382.50");
  for (const b of await boxes.all()) await b.uncheck();
  await expect(summary).toContainText("5,550.00");
});

test("a saved item marked «he adds VAT» brings his VAT into a new quote (munira, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  await page.getByTestId("items-add-saved").selectOption("i6");
  // 300 + his 15 %
  await expect(summary).toContainText("5,895.00");
  await expect(page.getByTestId("items-sub-vat").last()).toBeChecked();
});

test("the items quote shows every item with its price and no contract button", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items");
  await expect(page.getByTestId("items-table").first()).toContainText("DS-2CD2087G2-LU");
  await expect(page.getByTestId("items-cost")).toContainText("575.00");
  await expect(page.getByRole("link", { name: /إنشاء عقد/ })).toHaveCount(0);
});

test("on the client page accepting the items quote signs a simplified contract", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote-items");
  await expect(page.getByText(/موافقتك توقيع على عقد توريد وتركيب/)).toBeVisible();
  await expect(page.getByTestId("items-terms")).toContainText("دفعة مقدمة");
});

test("after acceptance the client sees the simplified contract once", async ({ page }) => {
  await page.goto("/dev/preview/portal/order-items");
  await expect(page.getByTestId("order-document")).toBeVisible();
  await expect(page.getByTestId("items-table")).toHaveCount(1);
  await expect(page.getByText("تحميل العقد PDF")).toBeVisible();
  await expect(page.getByTestId("order-document")).toContainText("عقد توريد وتركيب");
  await expect(page.getByText(/أمر العمل|أمر عمل/)).toHaveCount(0);
});

test("a supply-and-install order in the project file: payments due as the order says, no sheets, no additional works", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-items?tab=payments");
  await expect(page.locator("main")).toContainText("عند الموافقة على العرض");
  await expect(page.locator("main")).not.toContainText("عند توقيع العقد");
  await expect(page.locator("#addenda")).toHaveCount(0);
  await page.goto("/dev/preview/projects/file-items?tab=execution");
  await expect(page.locator("#measurements")).toHaveCount(0);
});

test("the service's items read the subcontractor's quote: a new cost, a new item, flagged lines unticked", async ({ page }) => {
  // opened from the suppliers' reader with ?read=1: the reader is ready
  await page.goto("/dev/preview/catalogue/services/cctv-k3x1?read=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("svc-items-file").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const rows = dialog.getByTestId("svc-read-row");
  await expect(rows).toHaveCount(5);
  // the recorder: a known item, its cost before ← after
  const nvr = rows.nth(0);
  await expect(nvr).toHaveAttribute("data-action", "update");
  await expect(nvr.getByTestId("svc-before-after")).toContainText("650.00");
  await expect(nvr.getByTestId("svc-before-after")).toContainText("690.00");
  await expect(nvr.getByRole("checkbox")).toBeChecked();
  // the camera at the same cost: nothing to do
  await expect(rows.nth(1)).toHaveAttribute("data-action", "same");
  await expect(rows.nth(1).getByRole("checkbox")).toBeDisabled();
  // the switch: a new item, ticked
  await expect(rows.nth(2)).toHaveAttribute("data-action", "new");
  await expect(rows.nth(2).getByRole("checkbox")).toBeChecked();
  // no price: not ticked until a cost is typed
  const cable = rows.nth(3);
  await expect(cable.getByTestId("svc-flag-noCost")).toBeVisible();
  await expect(cable.getByRole("checkbox")).toBeDisabled();
  // a cost typed ticks the line by itself (Sara: a figure typed is never lost) and the flag goes
  await cable.getByLabel("التكلفة علينا").fill("3");
  await expect(cable.getByRole("checkbox")).toBeChecked();
  await expect(cable.getByTestId("svc-flag-noCost")).toHaveCount(0);
  // the camera at the same cost: a new cost typed ticks it, with its before → after
  await rows.nth(1).getByLabel("التكلفة علينا").fill("600");
  await expect(rows.nth(1).getByRole("checkbox")).toBeChecked();
  await expect(rows.nth(1).getByTestId("svc-before-after")).toContainText("4.3");
  // a lump sum read as 2 × 450: not ticked until taken at its full value
  const lump = rows.nth(4);
  await expect(lump.getByTestId("svc-flag-lumpQty")).toContainText("900");
  await expect(lump.getByRole("checkbox")).toBeDisabled();
  await lump.getByTestId("svc-lump-fix").click();
  await expect(lump.getByRole("checkbox")).toBeChecked();
  await expect(dialog.getByTestId("svc-read-apply")).toContainText("5 بنود");
  await dialog.getByTestId("svc-read-apply").click();
  await expect(dialog).toBeHidden();
});

test("his quote at the same costs still adds him to the service (owner, Dec 2026: «ماعرفت اضيف المقاول»)", async ({ page }) => {
  // the service has no subcontractor yet, every read cost equals the saved one
  await page.goto("/dev/preview/catalogue/services/cctv-k3x1?read=1&sub=new");
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("svc-items-file").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const rows = dialog.getByTestId("svc-read-row");
  await expect(rows).toHaveCount(5);
  for (let i = 0; i < 5; i++) await expect(rows.nth(i)).toHaveAttribute("data-action", "same");
  // the note says what to do, and saving adds him though no line is ticked
  await expect(dialog.getByTestId("svc-no-sub")).toContainText("مؤسسة عدسة رؤيا الأمنية");
  const apply = dialog.getByTestId("svc-read-apply");
  await expect(apply).toBeEnabled();
  await expect(apply).toContainText("مؤسسة عدسة رؤيا الأمنية");
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/انضاف .*مؤسسة عدسة رؤيا الأمنية/)).toBeVisible();
});

test("a camera quote in the suppliers' reader sends the owner to the service, nothing to link", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/items-quote");
  await page.getByRole("button", { name: /قراءة عرض سعر/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const notice = dialog.getByTestId("quote-service-items");
  await expect(notice).toHaveAttribute("data-verdict", "items");
  await expect(dialog.getByRole("button", { name: /اعتماد/ })).toHaveCount(0);
  const links = notice.getByTestId("quote-service-link");
  await expect(links.first()).toHaveAttribute("href", "/dev/preview/catalogue/services/cctv-k3x1?read=1");
  await expect(links.nth(1)).toContainText("موقوفة");
});

test("a materials quote with a few device lines keeps its review; the service opens in a new tab", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/items-quote?mixed=1");
  await page.getByRole("button", { name: /قراءة عرض سعر/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const notice = dialog.getByTestId("quote-service-items");
  await expect(notice).toHaveAttribute("data-verdict", "mixed");
  await expect(notice.getByTestId("quote-service-link").first()).toHaveAttribute("target", "_blank");
  await expect(notice.getByTestId("quote-service-lines")).toContainText("DS-7608NXI-K1");
  await expect(dialog.getByTestId("quote-lines")).toBeVisible();
});

test("the owner types his own client price for one line, and goes back to the computed one (owner, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  const before = await summary.innerText();
  const first = page.getByTestId("items-line-price").first();
  await page.getByTestId("items-line-manual").first().fill("1");
  await expect(first).toContainText("المحسوب");
  await expect(page.getByTestId("items-line-low").first()).toContainText("أقل من التكلفة");
  await expect.poll(() => summary.innerText()).not.toBe(before);
  // the other lines keep their price
  await expect(page.getByTestId("items-line-reset")).toHaveCount(1);
  await page.getByTestId("items-line-reset").click();
  await expect(page.getByTestId("items-line-manual").first()).toHaveValue("");
  await expect(page.getByTestId("items-line-low")).toHaveCount(0);
  await expect.poll(() => summary.innerText()).toBe(before);
});

test("the service's items fit a phone: the brand · model line stays inside its row and the name keeps the width (Saleh, Dec 2026)", async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/dev/preview/catalogue/services/cctv-k3x1");
    const rows = page.getByTestId("service-item");
    await expect(rows.first()).toBeVisible();
    const bad = await rows.evaluateAll((lis) =>
      lis.flatMap((li) => {
        const box = li.getBoundingClientRect();
        const out: string[] = [];
        for (const el of li.querySelectorAll<HTMLElement>("*")) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.left < box.left - 1 || r.right > box.right + 1)) out.push(`${el.tagName} ${el.textContent?.slice(0, 40)}`);
          // text running past its own box (a line that doesn't wrap)
          else if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) out.push(`cut ${el.textContent?.slice(0, 40)}`);
        }
        // the name has the row's width (the price and the pencil never squeeze it to a few letters)
        const name = li.querySelector<HTMLElement>("[data-testid=service-item-name]")!.getBoundingClientRect();
        if (name.width < box.width * 0.6) out.push(`name ${Math.round(name.width)} of ${Math.round(box.width)}`);
        return out;
      }),
    );
    expect(bad, `at ${width}px`).toEqual([]);
  }
});
