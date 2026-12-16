import { expect, test } from "@playwright/test";

/* Piece 4هـ-1 (Abdulaziz's sheet): a client's warranty request sent to the subcontractor who did the works. */
test("staff send a warranty request to the subcontractor and see his answers", async ({ page }) => {
  await page.goto("/dev/preview/maintenance");
  const open = page.locator("article#MR-2026-003");
  await open.getByTestId("mr-forward").click();
  const dialog = page.getByRole("dialog");
  // nothing picked yet when there are two: the button says so
  await expect(dialog.getByRole("button", { name: "تحويل", exact: true })).toBeDisabled();
  await dialog.getByLabel("مؤسسة الإتقان للدهانات").check();
  // no mobile and no live page link: said before sending
  await expect(dialog.getByTestId("fwd-no-phone")).toBeVisible();
  await expect(dialog.getByTestId("fwd-no-link")).toBeVisible();
  await dialog.getByLabel("مقاول الجبس القديم").check();
  await expect(dialog.getByTestId("fwd-no-phone")).toHaveCount(0);
  // the client's words are there to edit, his photos ticked
  await expect(dialog.locator("textarea[name=body]")).toHaveValue(/شق بسيط/);
  await expect(dialog.getByRole("checkbox")).toHaveCount(2);
  // a phone number typed in: said at once, nothing sent (Munira — the client's phone never reaches him)
  const body = dialog.locator("textarea[name=body]");
  await body.fill("تشققات في السقف، جوال العميل 05 1111 8888");
  await expect(dialog.getByTestId("fwd-phone")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "تحويل", exact: true })).toBeDisabled();
  await body.fill("تشققات في دهان سقف المجلس جهة الشباك.");
  await expect(dialog.getByTestId("fwd-phone")).toHaveCount(0);
  await dialog.getByRole("button", { name: "تحويل", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // a request that went to him: his refusal, then done with photos — never offered again while it's with him
  const done = page.locator("article#MR-2026-002");
  await expect(done.getByTestId("mr-forward-declined")).toContainText("مسافر هالأسبوع");
  await expect(done.getByTestId("mr-forward-done")).toContainText("أنهاه مؤسسة الإتقان للدهانات");
  await expect(done.getByTestId("mr-forward")).toHaveCount(0);
  // he said it's done, staff found it incomplete: taken back with a reason (Munira)
  await done.getByTestId("mr-withdraw").click();
  const wd = page.getByRole("dialog");
  await wd.locator("textarea[name=reason]").fill("الإصلاح ناقص، الشق ظاهر");
  await wd.getByRole("button", { name: "سحب التحويل" }).click();
  await expect(wd).toHaveCount(0);
});

test("the subcontractor answers on his own page: accept with a day, decline with a reason", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/maintenance");
  const section = page.getByTestId("sub-maintenance");
  await expect(section).toContainText("طلبات صيانة الضمان");
  const waiting = section.getByTestId("sub-maint-sent");
  await waiting.getByTestId("sub-maint-accept").click();
  await expect(waiting.getByTestId("sub-maint-accept-send")).toBeDisabled();
  await waiting.getByTestId("sub-maint-visit").fill("2026-12-20");
  await expect(waiting.getByTestId("sub-maint-accept-send")).toBeEnabled();
  await waiting.getByRole("button", { name: "إلغاء" }).click();
  await waiting.getByTestId("sub-maint-decline").click();
  await expect(waiting.getByTestId("sub-maint-decline-send")).toBeDisabled();
  await waiting.getByTestId("sub-maint-reason").fill("عندي شغل خارج المدينة");
  await expect(waiting.getByTestId("sub-maint-decline-send")).toBeEnabled();
  // accepted: finish with photos
  await section.getByTestId("sub-maint-accepted").getByTestId("sub-maint-finish").click();
  await expect(section.getByTestId("sub-maint-finish-send")).toBeVisible();
  // never the client's phone or our numbers
  await expect(section).not.toContainText(/MR-20\d\d|9665\d{8}/);
});
