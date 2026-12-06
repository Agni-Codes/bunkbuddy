import { expect, test } from "@playwright/test";

test("command palette searches subjects and navigates with the keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Search pages and subjects" }).focus();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox").fill("physics");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/attendance$/);
  await expect(
    page.getByRole("heading", { name: "Attendance", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});

test("appearance preferences persist and system reduced motion takes priority", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/settings");
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.getByLabel("Anime layer", { exact: true }).selectOption("off");
  await page.getByLabel("Animation", { exact: true }).selectOption("full");
  await page.reload();
  await expect(page.getByLabel("Theme", { exact: true })).toHaveValue("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await page.goto("/");
  await expect(
    page.getByRole("img", { name: /Original BunkBuddy mascot/ }),
  ).toHaveCount(0);
});

test("responsive sample shell and gallery remain readable", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: "test-results/m3-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "test-results/m3-mobile.png", fullPage: true });
  await page.goto("/dev/ui");
  await expect(
    page.getByRole("img", { name: /Original BunkBuddy mascot/ }),
  ).toHaveCount(5);
  expect(errors).toEqual([]);
});
