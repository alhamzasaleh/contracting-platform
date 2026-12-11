import { expect, test } from "@playwright/test";

/**
 * Owner, Dec 2026: a 50 % report sent with «إرسال للعميل» handed the stage over — the client was told
 * «انتهينا من المرحلة، أكّد الاستلام». One stage form now: «حفظ التحديث», «حفظ وإرسال التقرير للعميل»
 * on an unfinished stage (no handover), and «تسليم المرحلة للعميل» only at 100 %.
 */
test("an unfinished stage sends a report, never a handover; at 100 % it is handed over", async ({ page }) => {
  // the stage worked on now opens by itself (the one waiting for the client stays closed — Sara, Dec 2026)
  await page.goto("/dev/preview/projects/detail");
  const report = page.getByTestId("send-report");
  await expect(report).toBeVisible();
  await expect(page.getByTestId("send-stage")).toHaveCount(0);
  // the report the client already has folds under the form (Sara, Dec 2026): one tap shows it
  await expect(page.getByText("آخر تقرير وصل العميل")).toBeHidden();
  await page.getByTestId("stage-history").first().locator("summary").click();
  await expect(page.getByText("آخر تقرير وصل العميل")).toBeVisible();
  // nothing written yet → nothing to send
  await expect(report).toBeDisabled();
  await page.getByRole("button", { name: /اكتب التقرير بالذكاء/ }).click();
  await expect(page.getByLabel("التقرير للعميل")).not.toHaveValue("");
  await expect(report).toBeEnabled();
  await page.locator('input[type="range"]').first().fill("100");
  await expect(page.getByTestId("send-report")).toHaveCount(0);
  await expect(page.getByTestId("send-stage")).toBeVisible();
  await page.getByTestId("send-stage").click();
  await expect(page.getByText("انرسلت المرحلة للعميل ليؤكد استلامها")).toBeVisible();
});

test("an internal update offers no sending", async ({ page }) => {
  // the stage worked on now opens by itself (the one waiting for the client stays closed — Sara, Dec 2026)
  await page.goto("/dev/preview/projects/detail");
  await page.getByRole("switch", { name: /تظهر للعميل/ }).click();
  await expect(page.getByLabel("ملاحظة داخلية")).toBeVisible();
  await expect(page.getByTestId("send-report")).toHaveCount(0);
  await expect(page.getByText(/التحديث داخلي/)).toBeVisible();
});

test("the client's page shows the progress report of a stage still under way", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  await expect(page.getByText(/تم تقفيل ألواح الصالة والمجلس، وبلغت نسبة إنجاز المرحلة 60%/)).toBeVisible();
});

test("in the project file: open the stage, write the report, send it (no handover)", async ({ page }) => {
  await page.goto("/dev/preview/projects/file?tab=execution");
  await page.getByTestId("open-stage-form").click();
  const report = page.getByTestId("send-report");
  await expect(report).toBeDisabled();
  await page.getByLabel("التقرير للعميل").fill("تم تقفيل ألواح الصالة، وسيستكمل الفريق المجلس.");
  await expect(report).toBeEnabled();
  await report.click();
  await expect(page.getByText("انحفظ التحديث وظهر التقرير في صفحة العميل")).toBeVisible();
});
