import { expect, test } from "@playwright/test";

/* Piece 4هـ-1 (Abdulaziz's sheet): a client's warranty request sent to the subcontractor who did the works. */
test("staff send a warranty request to the subcontractor and see his answers", async ({ page }) => {
  await page.goto("/dev/preview/maintenance");
  const open = page.locator("article#MR-2026-016");
  await open.getByTestId("mr-forward").click();
  const dialog = page.getByRole("dialog");
  // each name with the work he did there (Sara): the request goes to whoever did that work
  await expect(dialog.getByTestId("fwd-scope").first()).toContainText("أسقف جبس المجلس");
  // two subcontractors on the project: nobody is picked for the user; the one without a link says so before (Sara, 4هـ-2)
  await expect(dialog.getByLabel("ورشة اللمسة للدهانات")).not.toBeChecked();
  await expect(dialog.getByTestId("fwd-no-link-badge")).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "تحويل", exact: true })).toBeDisabled();
  await expect(dialog.getByTestId("fwd-no-link-badge")).toHaveText("رابطه منتهي");
  await dialog.getByLabel("مقاول الجبس القديم").check();
  // his link expired (never revoked): extended here, the same link opens again (piece 4ح)
  await expect(dialog.getByTestId("fwd-link-expired")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "تحويل", exact: true })).toBeDisabled();
  await dialog.getByTestId("fwd-extend").click();
  await expect(dialog.getByTestId("fwd-extended")).toContainText("رابطه صالح حتى");
  await expect(dialog.getByTestId("fwd-link-expired")).toHaveCount(0);
  await expect(dialog.getByTestId("fwd-no-link-badge")).toHaveCount(0);
  await dialog.getByLabel("ورشة اللمسة للدهانات").check();
  await expect(dialog.getByTestId("fwd-extended")).toHaveCount(0);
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
  // the repair costs taken back off subcontractors this year, under the company's cost (Sara, 4هـ-2)
  await expect(page.getByTestId("k-cost-taken")).toContainText("300.00");
  // the figure is the company's own cost: repairs less what was taken back (Sara, round 2)
  const gross = Number((await page.getByTestId("k-cost-taken").innerText()).replace(/,/g, "").replace(/[^\d.]+/g, " ").trim().split(/\s+/)[0]);
  await expect(page.getByTestId("k-cost")).toContainText((gross - 300).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","));

  // with him: seen from the list (Sara), every step with its day
  const sent = page.locator("article#MR-2026-015");
  await expect(sent.getByTestId("mr-with-sub")).toBeVisible();
  await expect(sent.getByTestId("mr-forward-steps")).toContainText("حُوّل");
  const accepted = page.locator("article#MR-2026-013");
  await expect(accepted.getByTestId("mr-forward-accepted")).toContainText("وزيارته يوم");
  // he finished: approve it from the line, no status to hunt for (Sara)
  const done = page.locator("article#MR-2026-009");
  await expect(done.getByTestId("mr-forward-done")).toContainText("أنهاه");
  await expect(done.getByTestId("mr-forward-done")).toContainText("ورشة اللمسة للدهانات");
  await expect(done.getByTestId("mr-forward-steps")).toContainText("زيارته");
  // the reason is required before «سحب التحويل» can be pressed (Sara)
  await page.locator("article#MR-2026-015").getByTestId("mr-withdraw").click();
  const wd = page.getByRole("dialog");
  await expect(wd.getByRole("button", { name: "سحب التحويل" })).toBeDisabled();
  await wd.locator("textarea[name=reason]").fill("ما رد من يومين");
  await wd.getByRole("button", { name: "سحب التحويل" }).click();
  await expect(wd).toHaveCount(0);
});

test("a repair he declined: the cost taken off him, waiting for the owner (piece 4هـ-2)", async ({ page }) => {
  await page.goto("/dev/preview/maintenance?r=MR-2026-014");
  const card = page.locator("article#MR-2026-014");
  await expect(card.getByTestId("mr-forward-declined")).toContainText("مسافر هالأسبوع");
  const line = card.getByTestId("mr-backcharge-pending");
  await expect(line).toContainText("480.00");
  await expect(line).toContainText("بانتظار موافقتك");
  await line.getByTestId("mr-backcharge-approve").click();
  // the accountant's step: repaired by our team after he declined, nothing taken off yet (Sara, 4هـ-2)
  await page.goto("/dev/preview/maintenance?r=MR-2026-012");
  await page.locator("article#MR-2026-012").getByTestId("mr-backcharge").click();
  const rec = page.getByRole("dialog");
  await expect(rec.getByTestId("bc-amount")).toHaveValue(/^250(\.00)?$/);
  await rec.getByTestId("bc-amount").fill("300");
  await expect(rec).toContainText("أكبر من تكلفة الإصلاح");
  await rec.getByTestId("bc-amount").fill("250");
  await rec.getByTestId("bc-note").fill("يوم عامل 180 + مواد 70");
  await rec.getByRole("button", { name: "اعتماد الخصم" }).click();
  await expect(rec).toHaveCount(0);
  // an approved one is cancelled by the owner only, with a reason
  await page.goto("/dev/preview/maintenance?r=MR-2026-011");
  const approved = page.locator("article#MR-2026-011").getByTestId("mr-backcharge-approved");
  await expect(approved).toContainText("اعتمده المالك مع الحفظ");
  await approved.getByTestId("mr-backcharge-cancel").click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText(/يرجع ‏?300\.00/);
  await dlg.getByTestId("bc-reason").fill("اتفقنا يصلّح بنفسه المرة الجاية");
  await dlg.getByRole("button", { name: "إلغاء الخصم" }).click();
  await expect(dlg).toHaveCount(0);

  // his card: the deduction lowers what he is owed (4,500 − 3,500 − 300 = 700), the waiting one moves nothing
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-009");
  await expect(page.getByTestId("backcharge-approved")).toContainText("MR-2026-011");
  // the line adds up: 4,500 − 3,500 − 300 = 700 (Sara)
  await expect(page.getByTestId("sub-head-taken")).toContainText("300.00");
  await expect(page.getByTestId("backcharge-pending")).toContainText("بانتظار موافقتك");
  await expect(page.getByTestId("sub-agreement")).toContainText("700.00");
  // a deduction waiting for approval is said before paying him, with what to pay if it is approved (Sara, round 2)
  await expect(page.getByTestId("sub-head-pending-bc")).toContainText("480.00");
  await page.getByTestId("sub-next").click();
  const pay = page.getByRole("dialog");
  await expect(pay.getByTestId("pay-pending-bc")).toContainText(/220\.00/);
  await pay.getByTestId("pay-pending-bc-use").click();
  await expect(pay.getByTestId("pay-amount")).toHaveValue("220.00");
  await page.keyboard.press("Escape");
  // the list says deductions they owe us apart from money paid ahead: SC-2026-010's 180.00 less the 100.00 he
  // gave back with SR-2026-001 (piece 5ج-1)
  await page.goto("/dev/preview/projects/subcontractors");
  await expect(page.getByTestId("sub-list-owes-us")).toContainText("80.00");
  await expect(page.getByTestId("sub-list-owes-us")).not.toContainText("180.00");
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
  // what declining means for him, said before he sends it (Sara)
  await expect(waiting.getByTestId("sub-maint-decline-note")).toContainText("تُخصم تكلفته");
  // a deduction on his account: listed with its day, no request number (piece 4هـ-2)
  await expect(page.getByTestId("sub-backcharge-approved")).toContainText("خصم إصلاح عيب");
  await expect(page.getByTestId("sub-total-taken")).toContainText("300.00");
});
