import { expect, test } from "@playwright/test";

/**
 * «قراءة من المخطط» (owner, Dec 2026): one room per tag with its real shape; the review shows only
 * totals for the rooms the AI is sure of, and asks for a look only where it has a doubt.
 */
test("plan review: sure rooms are one line of totals, doubts are shown with their reason", async ({ page }) => {
  await page.goto("/dev/preview/clients/survey");
  await page.getByRole("button", { name: "قراءة من المخطط" }).click();
  const dialog = page.getByRole("dialog");
  // 10 rows read, 5 with a doubt (an open side, a tag on two rows ×2, a room read twice, a curved room without its width)
  await expect(dialog.getByTestId("plan-summary")).toHaveText("10 منطقة — 5 تحتاج نظرة منك");
  await expect(dialog.getByTestId("plan-doubt")).toHaveCount(5);
  // the bedroom with its closet recess: one line, the shared side isn't a wall (17.7 m × 3.2 m)
  const bedroom = dialog.getByTestId("plan-sure").filter({ hasText: "F1-08" });
  await expect(bedroom.getByTestId("plan-room-total")).toContainText("سقف 17.9 م² · جدران 56.6 م²");
  await expect(bedroom.getByTestId("room-sketch")).toHaveCount(0);
  // a lift shaft is kept but not ticked
  const lift = dialog.getByTestId("plan-sure").filter({ hasText: "مصعد" });
  await expect(lift.getByText("ما يندهن (مصعد / شفت)")).toBeVisible();
  await expect(lift.getByRole("checkbox")).not.toBeChecked();
  // a doubt: its reason and a sketch; its fields only once «تعديل» is pressed
  const open = dialog.getByTestId("plan-doubt").filter({ hasText: "GF-11" });
  await expect(open.getByText("مو واضح فيه جدار أو مفتوح")).toBeVisible();
  await expect(open.getByTestId("room-sketch")).toBeVisible();
  await expect(open.getByTestId("room-shape")).toHaveCount(0);
  await open.getByRole("button", { name: "تعديل" }).click();
  await expect(open.getByTestId("room-shape")).toBeVisible();
  // a size to type opens the fields at once
  await expect(dialog.getByTestId("plan-doubt").filter({ hasText: "F1-04" }).getByTestId("room-shape")).toBeVisible();
  // a piece of the wash area (same tag): it folds into the wash area, never the other way round
  await expect(dialog.getByTestId("plan-doubt").filter({ hasText: "GF-03" }).first().getByRole("button", { name: /ادمجها/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "ادمجها مع مغسلة" }).click();
  await expect(dialog.getByTestId("plan-summary")).toHaveText("9 منطقة — 4 تحتاج نظرة منك");
  const wash = dialog.getByTestId("plan-doubt").filter({ hasText: "مغسلة" });
  await expect(wash.getByText("تأكد من الحد المفتوح بعد الدمج")).toBeVisible();
  // merged once: no «merge» left to fold it into an unrelated room
  await expect(wash.getByRole("button", { name: /ادمجها/ })).toHaveCount(0);
  await wash.getByRole("button", { name: "تمام" }).click();
  await expect(dialog.getByTestId("plan-summary")).toHaveText("9 منطقة — 3 تحتاج نظرة منك");
});

test("room form: a recess joined to the room, the shared side isn't a wall", async ({ page }) => {
  await page.goto("/dev/preview/clients/survey");
  const card = page.getByRole("listitem").filter({ hasText: "غرفة نوم الضيوف (F1-08)" });
  await expect(card.getByTestId("room-shaped")).toHaveText("+ 1.30 × 0.55");
  // 17.7 m × 3.2 m − 4 m² openings = 52.64
  await expect(card.getByText(/جدران .*52\.6/)).toBeVisible();
  await card.getByRole("button", { name: "تعديل المنطقة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("shape-part")).toHaveCount(1);
  await expect(dialog.getByTestId("shape-total")).toHaveText("السقف 17.88 م² · طول الجدران 17.70 م");
  await dialog.getByRole("button", { name: "ركن مقصوص" }).click();
  const cut = dialog.getByTestId("shape-part").nth(1);
  await cut.getByLabel("الضلع الأول").fill("1");
  await cut.getByLabel("الضلع الثاني").fill("1");
  // 17.88 − 0.5 = 17.38; 17.7 − 2 + 1.41 = 17.11
  await expect(dialog.getByTestId("shape-total")).toHaveText("السقف 17.38 م² · طول الجدران 17.11 م");
});
