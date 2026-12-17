import { expect, test } from "@playwright/test";

/* Piece 3 (owner, Dec 2026: «subcontractors under projects»; Abdulaziz's sheet). */
test("the short list: late money first, then Thursday's payday, each opens his page (piece 4d)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  await expect(page.getByRole("tab", { name: "مقاولو الباطن" }).or(page.getByRole("link", { name: "مقاولو الباطن" })).first()).toBeVisible();
  // the header sums what we owe: 4,500 + 2,400 + 1,200 (stopped, still owed) + 1,200 (a stage payment due) + 700
  // (Abu Fahd's painter, a 300.00 repair taken off him — piece 4هـ-2); the cancelled SP-2026-003 counts nowhere and
  // the advance to «ورشة الدقة» lowers no one
  await expect(page.getByTestId("sub-list-totals")).toContainText(/10,000\.00/);
  // what they hold of ours is said apart, so the header adds up (Sara)
  await expect(page.getByTestId("sub-list-ahead")).toContainText(/1,000\.00/);
  const rows = page.getByTestId("sub-row");
  // the settled stopped one is only under «موقوفون»; «مؤسسة الواجهة» owes us a repair deduction (piece 4هـ-2);
  // «مؤسسة الجبس الحديث» settled, his credit note expected (piece 5ج-2)
  await expect(rows).toHaveCount(10);
  // Tuesday 15 Dec: work of 10 Nov missed Thursday 12 Nov (33 days)
  await expect(rows.nth(0)).toContainText("ورشة الألوان");
  await expect(rows.nth(0).getByTestId("sub-flag")).toContainText("متأخر من الخميس 12 نوفمبر (33 يوماً)");
  await expect(rows.nth(1)).toContainText("مؤسسة الإتقان للجبس");
  await expect(rows.nth(1)).toContainText(/2,400\.00/);
  // after the late money, the one who says a voucher never reached him (Sara, 5أ); then the advance of
  // Sunday 13 Dec, paid on Thursday 17
  await expect(rows.nth(4).getByTestId("sub-flag-reported")).toContainText("SP-2026-004");
  await expect(rows.nth(5)).toContainText("شركة الأمان للأنظمة");
  await expect(rows.nth(5).getByTestId("sub-flag")).toContainText("يُصرف الخميس 17 ديسمبر");
  await expect(page.getByText(/دفعات مقدمة/).first()).toBeVisible();
  await expect(page.getByTestId("sub-nothing").first()).toContainText("ما له رصيد");
  // more than six: a search box
  await page.getByTestId("sub-search").fill("الدقة");
  await expect(rows).toHaveCount(1);
  await page.getByTestId("sub-search").fill("");
  // «يحتاج إجراء»: the late ones (one of them also to review, one stopped), the report the credit note and 80.00 of ours to collect
  // expected — Thursday's isn't an action on Tuesday
  await page.getByTestId("sub-view-review").click();
  await expect(rows).toHaveCount(7);
  await page.getByTestId("sub-view-all").click();
  await rows.nth(1).click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-001$/);
  await expect(page.getByRole("heading", { name: "مؤسسة الإتقان للجبس" })).toBeVisible();
  await expect(page.getByTestId("sub-agreement")).toHaveCount(1);
  // his page opens with what he is owed and ONE clay button: pay him
  await expect(page.getByTestId("sub-head")).toContainText(/2,400\.00/);
  await expect(page.getByTestId("sub-head-late")).toContainText("كله متأخر من الخميس 26 نوفمبر");
  await expect(page.getByTestId("sub-next")).toHaveText(/تسجيل دفعة/);
  await page.getByTestId("sub-back").click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors$/);
  // the payday notice's link opens on «المستحق» (Sara, 4d)
  await page.goto("/dev/preview/projects/subcontractors?view=owed");
  await expect(page.getByTestId("sub-view-owed")).toHaveAttribute("aria-checked", "true");
  // late and next together: one amount to pay (Sara, 4d)
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001?pay=mixed");
  await expect(page.getByTestId("sub-head-pay")).toContainText("يُصرف الخميس 17 ديسمبر");
  await expect(page.getByTestId("sub-head-pay")).toContainText("منها متأخر");
});

test("old links go to the new pages; purchases no longer has the tab", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors?s=SC-2026-003");
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-003$/);
  await page.goto("/dev/preview/purchases");
  await expect(page.getByRole("link", { name: "مقاولو الباطن" })).toHaveCount(0);
});

test("a subcontractor to review: his agreement opens from the review line, its document is linked", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-002");
  // money late comes first on the clay button (Sara, 4d); the review stays on its agreement
  await expect(page.getByTestId("sub-next")).toHaveText(/تسجيل دفعة/);
  // the number is glued (word joiners) so it never breaks across lines on a phone
  await expect(page.getByTestId("agreement-review")).toContainText(/AD\u2060?-\u2060?2026\u2060?-\u2060?001/);
  await page.getByTestId("agreement-review-open").click();
  // the dialog says what is reviewed and closes the review without a change
  await expect(page.getByTestId("agreement-review-dialog")).toContainText("AD-2026-001");
  await expect(page.getByTestId("agreement-review-keep")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("combobox").first()).toBeDisabled();
});
