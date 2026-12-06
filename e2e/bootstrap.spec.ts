import { expect, test } from "@playwright/test";

test("serves the built dashboard preview", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Academic overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("You’re exploring sample data.", { exact: false }),
  ).toBeVisible();
});
