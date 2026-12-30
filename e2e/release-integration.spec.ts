import { test as base, expect } from "@playwright/test";
import { startTimetableBackend, alice, bob } from "./support/timetable-backend";
import { seedTimetable } from "./support/calendar-fixture";
type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
const test = base.extend<object, { backend: Backend }>({
  backend: [
    async ({ playwright }, use) => {
      void playwright;
      const b = await startTimetableBackend();
      try {
        await use(b);
      } finally {
        await b.close();
      }
    },
    { scope: "worker", timeout: 60_000 },
  ],
});
test.setTimeout(60_000);
test("one M3 shell owns real timetable, calendar, settings and sign-out across routes", async ({
  page,
  backend,
}) => {
  const scope = await seedTimetable(backend, 13);
  await backend.signIn(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(backend.url + "/");
  await expect(
    page.getByRole("heading", { name: "Academic overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Attendance totals" }),
  ).toContainText("No classes marked yet");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await expect(page.getByText("SYN-FORECAST", { exact: true })).toHaveCount(1);
  await page.screenshot({
    path: "test-results/audit-overview-desktop.png",
    fullPage: true,
  });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Planner", exact: true }).click();
  await page.getByLabel("Target SGPA", { exact: true }).fill("5.00");
  await page
    .getByRole("button", { name: "Update session target", exact: true })
    .click();
  await nav.getByRole("link", { name: "Timetable", exact: true }).click();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(scope.semester);
  await page.getByLabel("Section", { exact: true }).selectOption(scope.section);
  await page
    .getByRole("combobox", { name: "Timetable", exact: true })
    .selectOption(scope.version);
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Edit Synthetic forecasting lab",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Switch to dark theme", exact: true })
    .click();
  await nav.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Calendar scope", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(scope.semester);
  await page.getByLabel("Go to date", { exact: true }).fill("2028-02-07");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".cal-event")).toHaveCount(3);
  await expect(page.locator(".sidebar")).toHaveCount(1);
  await expect(page.locator(".topbar")).toHaveCount(1);
  await expect(page.locator(".tt-sidebar")).toHaveCount(0);
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.locator(".account-summary p")).toHaveText(
    /^Signed in as [^ ]+\.$/,
  );
  await expect(page.getByLabel("Editable rules (JSON)")).toHaveCount(0);
  await expect(page.getByLabel("Theme", { exact: true })).toHaveValue("dark");
  await page.screenshot({
    path: "test-results/audit-settings-desktop.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  const editor = page.getByLabel("Editable rules (JSON)");
  await expect(editor).toBeEnabled();
  const config = JSON.parse(await editor.inputValue());
  config.assessments.mooc.credits = 3;
  await editor.fill(JSON.stringify(config));
  await page
    .getByRole("button", { name: "Save academic rules", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Academic rules saved");
  await page.reload();
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  await expect(editor).toBeEnabled();
  expect(JSON.parse(await editor.inputValue()).assessments.mooc.credits).toBe(
    3,
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Validate rules", exact: true }),
  ).toBeVisible();
  expect(JSON.parse(await editor.inputValue()).assessments.mooc.credits).toBe(
    2,
  );
  await nav.getByRole("link", { name: "Planner", exact: true }).click();
  await expect(page.getByLabel("Target SGPA", { exact: true })).toHaveValue(
    "8.50",
  );
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await backend.signIn(page, bob);
  await page.reload();
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  await expect(editor).toBeEnabled();
  expect(JSON.parse(await editor.inputValue()).assessments.mooc.credits).toBe(
    2,
  );
  await nav.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(
    page.getByLabel("Semester", { exact: true }).locator("option"),
  ).toHaveCount(1);
});
test("M2 stale saves and late responses cannot overwrite newer or signed-out rule state", async ({
  page,
  backend,
  browser,
}) => {
  await backend.signIn(page);
  await page.goto(backend.url + "/settings");
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  const editor = page.getByLabel("Editable rules (JSON)");
  await expect(editor).toBeEnabled();
  await page
    .getByRole("button", { name: "Save academic rules", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Academic rules saved");
  const context = await browser.newContext(),
    other = await context.newPage();
  await backend.signIn(other, alice);
  await other.goto(backend.url + "/settings");
  await other
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  const otherEditor = other.getByLabel("Editable rules (JSON)");
  await expect(otherEditor).toBeEnabled();
  const config = JSON.parse(await otherEditor.inputValue());
  config.assessments.mooc.credits = 4;
  await otherEditor.fill(JSON.stringify(config));
  await other
    .getByRole("button", { name: "Save academic rules", exact: true })
    .click();
  await expect(other.getByRole("status")).toContainText("Academic rules saved");
  config.assessments.mooc.credits = 5;
  await editor.fill(JSON.stringify(config));
  await page
    .getByRole("button", { name: "Save academic rules", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Another device changed",
  );
  expect(JSON.parse(await editor.inputValue()).assessments.mooc.credits).toBe(
    5,
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  await expect(editor).toBeEnabled();
  expect(JSON.parse(await editor.inputValue()).assessments.mooc.credits).toBe(
    4,
  );
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((r) => (release = r)),
    begun = new Promise<void>((r) => (started = r));
  await page.route("**/rest/v1/academic_settings?**", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    started();
    await held;
    await route.fulfill({ response });
  });
  await editor.fill(
    JSON.stringify({
      ...config,
      assessments: {
        ...config.assessments,
        mooc: { ...config.assessments.mooc, credits: 6 },
      },
    }),
  );
  await page
    .getByRole("button", { name: "Save academic rules", exact: true })
    .click();
  await begun;
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Validate rules", exact: true }),
  ).toBeVisible();
  release();
  await expect
    .poll(
      async () =>
        JSON.parse(await editor.inputValue()).assessments.mooc.credits,
    )
    .toBe(2);
  await expect(page.getByRole("status")).not.toContainText(
    "Academic rules saved",
  );
  await context.close();
});
test("mobile routes share M3 navigation/theme and saved-rule load errors fail closed", async ({
  page,
  backend,
}) => {
  await backend.signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(backend.url + "/settings");
  await page.route("**/rest/v1/academic_settings?**", (route) =>
    route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ message: "Synthetic unavailable database" }),
    }),
  );
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Unable to load saved rules",
  );
  await expect(
    page.getByRole("button", { name: "Save academic rules", exact: true }),
  ).toBeDisabled();
  await page.unroute("**/rest/v1/academic_settings?**");
  await page
    .getByRole("button", { name: "Retry loading rules", exact: true })
    .click();
  await expect(page.getByLabel("Editable rules (JSON)")).toBeEnabled();
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  for (const [name, heading] of [
    ["Overview", "Academic overview"],
    ["Timetable", "Your week, considered."],
    ["Calendar", "An academic rhythm."],
    ["Settings", "Settings"],
  ]) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Workspace sidebar" })
      .getByRole("link", { name, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/audit-settings-mobile.png",
    fullPage: true,
  });
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/settings", "/timetable", "/calendar"]) {
      await page.goto(backend.url + path);
      await expect(
        page.getByRole("button", { name: "Sign out", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        path + " signed in at " + width,
      ).toBe(true);
    }
  }
});

test("email sign-in requests preserve each private route as the PKCE redirect", async ({
  page,
  backend,
}) => {
  for (const path of ["/settings", "/timetable", "/calendar"]) {
    await page.goto(backend.url + path);
    const panel = page.locator(".account-panel");
    await expect(
      panel.getByRole("heading", { name: "Sign in to BunkBuddy", exact: true }),
    ).toBeVisible();
    await expect(panel).toContainText("Access your private workspace");
    await expect(panel).not.toContainText(/timetable|manage sections/i);
    let redirect = "";
    await page.route("**/auth/v1/otp?**", (route) => {
      redirect =
        new URL(route.request().url()).searchParams.get("redirect_to") ?? "";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
    });
    await page
      .getByLabel("BunkBuddy email", { exact: true })
      .fill("student@example.test");
    await page
      .getByRole("button", { name: "Send sign-in link", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Check your email");
    expect(redirect).toBe(backend.url + path);
    await page.unroute("**/auth/v1/otp?**");
  }
});
