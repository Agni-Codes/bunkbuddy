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

test("serves the production timetable route with accessible theme controls", async ({
  page,
}) => {
  await page.goto("/timetable");
  await expect(
    page.getByRole("heading", { name: "Your week, considered." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
