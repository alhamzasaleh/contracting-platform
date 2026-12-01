import { expect, test } from "@playwright/test";

/** «الرسائل» (owner, Dec 2026): clients' WhatsApp replies to the company's number, read and answered in the system. */
test("the list opens a conversation with its messages, and the reply box", async ({ page }) => {
  await page.goto("/dev/preview/inbox");
  const item = page.getByRole("link", { name: /عبدالله الأحمد/ });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page).toHaveURL(/\/dev\/preview\/inbox\?t=a0000000-0000-4000-8000-000000000001/);
  const log = page.getByRole("log", { name: "المحادثة" });
  await expect(log.getByText("السلام عليكم، فيه شق بسيط عند الشباك")).toBeVisible();
  await expect(log.getByText("رسالة تلقائية من النظام")).toBeVisible();
  // a message sent outside the system shows in its place, saying why its text is missing
  await expect(log.getByText(/انرسلت من رقم الشركة من خارج النظام/)).toBeVisible();
  // a reaction sits on the message it reacts to, as on his phone
  await expect(log.getByRole("img", { name: "تفاعل العميل: 👍" })).toBeVisible();
  await expect(log.getByText("ما وصلت", { exact: true })).toBeVisible();
  await expect(log.getByRole("link", { name: "افتح الموقع على الخريطة" })).toHaveAttribute("href", /google\.com\/maps/);
  await expect(page.getByRole("link", { name: /ملف العميل/ })).toHaveAttribute("href", "/dev/preview/clients/detail");
  const box = page.getByRole("textbox", { name: "اكتب ردك…" });
  await box.fill("تمام، نشوفك الثلاثاء");
  await page.getByRole("button", { name: "إرسال" }).click();
  await expect(box).toHaveValue("");
});

test("after 24 hours the reply box says why it's closed", async ({ page }) => {
  await page.goto("/dev/preview/inbox?t=a0000000-0000-4000-8000-000000000002");
  await expect(page.getByText(/مرّ أكثر من 24 ساعة على آخر رسالة من العميل/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "اكتب ردك…" })).toHaveCount(0);
});

test("search and unread filter the list", async ({ page }) => {
  await page.goto("/dev/preview/inbox");
  await page.getByRole("textbox", { name: "ابحث بالاسم أو الرقم" }).fill("0551112222");
  await expect(page.getByRole("link", { name: /سعد العتيبي/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /عبدالله الأحمد/ })).toHaveCount(0);
  await page.getByRole("textbox", { name: "ابحث بالاسم أو الرقم" }).fill("");
  await page.getByRole("radio", { name: "غير مقروءة" }).click();
  await expect(page.getByRole("link", { name: /عبدالله الأحمد/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /أم فهد/ })).toHaveCount(0);
});

test("the client's page opens his conversation", async ({ page }) => {
  await page.goto("/dev/preview/clients/detail");
  await expect(page.getByRole("link", { name: /المحادثة/ })).toHaveAttribute("href", "/dev/preview/inbox?t=a0000000-0000-4000-8000-000000000001");
});

test("on a phone the conversation replaces the list, with a way back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/dev/preview/inbox?t=a0000000-0000-4000-8000-000000000001");
  await expect(page.getByRole("link", { name: /سعد العتيبي/ })).toBeHidden();
  await page.getByRole("link", { name: "المحادثات" }).click();
  await expect(page.getByRole("link", { name: /سعد العتيبي/ })).toBeVisible();
});

test("no messages yet: a clear empty page", async ({ page }) => {
  await page.goto("/dev/preview/inbox/empty");
  await expect(page.getByText("ما وصلت رسائل للحين")).toBeVisible();
});
