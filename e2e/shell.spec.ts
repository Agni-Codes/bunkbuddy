import { expect, test } from "@playwright/test";

test("command palette searches subjects and navigates with the keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Search pages and subjects" }).focus();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await dialog.getByRole("textbox").fill("physics");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/attendance$/);
  await expect(
    page.getByRole("heading", { name: "Attendance", exact: true }),
  ).toBeFocused();
  const search = page.getByRole("button", {
    name: "Search pages and subjects",
  });
  await search.focus();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(search).toBeFocused();
});

test("appearance preferences persist and system reduced motion takes priority", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/settings");
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.getByLabel("Animation", { exact: true }).selectOption("full");
  await page.reload();
  await expect(page.getByLabel("Theme", { exact: true })).toHaveValue("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await page.goto("/");
  await expect(page.locator(".hero, .mascot")).toHaveCount(0);
});

test("responsive dashboard and key screens remain readable", async ({
  page,
}) => {
  async function ready() {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".route-loading")).toHaveCount(0);
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.goto("/");
  await ready();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: "test-results/m3-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "test-results/m3-mobile.png", fullPage: true });
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const route of [
      "/",
      "/attendance",
      "/marks",
      "/planner",
      "/settings",
      "/dev/ui",
      "/timetable",
      "/calendar",
    ]) {
      await page.goto(route);
      await ready();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `${route} at ${width}px`,
      ).toBe(true);
    }
  }
  for (const route of ["attendance", "marks", "settings", "planner"]) {
    await page.goto(`/${route}`);
    await ready();
    await page.screenshot({
      path: `test-results/m3-${route}.png`,
      fullPage: true,
    });
  }
  await page.goto("/settings");
  await ready();
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.goto("/");
  await ready();
  await page.screenshot({ path: "test-results/m3-dark.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("sidebar collapse persists and mobile navigation supports keyboard dismissal", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.getByRole("dialog", { name: "Workspace sidebar" });
  await expect(drawer).toBeVisible();
  await expect(
    drawer.getByRole("link", { name: "BunkBuddy overview" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    drawer.locator(".sidebar-profile"),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await drawer.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByLabel("Theme", { exact: true })).toBeVisible();
});

test("attendance filters and sorting operate on the sample subjects", async ({
  page,
}) => {
  await page.goto("/attendance");
  const rows = page.getByRole("row");
  await expect(rows).toHaveCount(5);
  await page.getByLabel("Filter subjects").selectOption("attention");
  await expect(rows).toHaveCount(3);
  await expect(
    page.getByRole("cell", { name: "Attend 12 classes to recover" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Sort attendance", exact: true })
    .click();
  await expect(page.locator("th[aria-sort]")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
});

test("session target updates dashboard, chart and genuine session activity", async ({
  page,
}) => {
  await page.goto("/planner");
  await page.getByLabel("Target SGPA", { exact: true }).fill("5.00");
  await page.getByRole("button", { name: "Update session target" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Session target updated to 5.00.",
  );
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Overview", exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: /Sample semester GPA/ }),
  ).toHaveAccessibleName(/Session target 5.00/);
  const y = Number(await page.locator(".chart-target").getAttribute("y1"));
  expect(y).toBeGreaterThanOrEqual(20);
  expect(y).toBeLessThanOrEqual(172);
  await expect(
    page.getByText("Session target set to 5.00", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "CGPA", exact: true }).click();
  await expect(
    page.getByText(
      "Cumulative credit-weighted GPA across the four sample semesters.",
    ),
  ).toBeVisible();
});

test("top-bar theme and profile controls work", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Open profile" }).click();
  await page.getByRole("link", { name: "Sign in & account settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});
