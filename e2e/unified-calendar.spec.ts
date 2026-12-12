import { test as base, expect } from "@playwright/test";
import { startTimetableBackend, bob } from "./support/timetable-backend";
import { seedTimetable, seedAcademic } from "./support/calendar-fixture";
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
test("unified calendar shows accepted dates, aliases, reschedules, evidence and keyboard navigation", async ({
  page,
  backend,
}) => {
  const scope = await seedTimetable(backend, 11);
  await seedAcademic(backend, scope.semester);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await backend.signIn(page);
  await page.goto(backend.url + "/calendar");
  await expect(
    page.getByRole("heading", { name: "An academic rhythm." }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toHaveCount(1);
  await expect(
    navigation.getByRole("link", { name: "Calendar", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("button", { name: "Search pages and subjects" }),
  ).toBeVisible();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(scope.semester);
  await page.getByLabel("Go to date", { exact: true }).fill("2028-02-07");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".cal-event")).toHaveCount(6);
  await expect(
    page.locator(".cal-event").filter({ hasText: "Unreviewed" }),
  ).toHaveCount(0);
  await expect(
    page.locator(".cal-event").filter({
      hasText:
        /Synthetic forecasting theory|Forecasting Using Model Studio alias/,
    }),
  ).toHaveCount(1);
  await page
    .locator(".cal-event")
    .filter({
      hasText:
        /Synthetic forecasting theory|Forecasting Using Model Studio alias/,
    })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Matching timetable labels",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Synthetic forecasting theory",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Forecasting Using Model Studio alias",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.locator(".cal-event").filter({ hasText: "replacement" }),
  ).toContainText("2 units");
  await expect(
    page.locator(".cal-event").filter({ hasText: "moved" }),
  ).toHaveCount(1);
  await page.getByLabel("Exams", { exact: true }).uncheck();
  await expect(page.locator(".cal-event")).toHaveCount(5);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Potential conflicts need review" }),
  ).toBeVisible();
  await page.getByLabel("Exams", { exact: true }).check();
  await page
    .getByLabel("Calendar timezone", { exact: true })
    .selectOption("UTC");
  await expect(page.locator(".cal-event")).toHaveCount(3);
  await expect(
    page.getByRole("status").filter({ hasText: "another timezone" }),
  ).toBeVisible();
  await page
    .getByLabel("Calendar timezone", { exact: true })
    .selectOption("Asia/Kolkata");
  await expect(page.locator(".cal-event")).toHaveCount(6);
  await page.getByLabel("Section", { exact: true }).selectOption(scope.section);
  const exam = page.locator(".cal-event").filter({ hasText: "Synthetic MSE" });
  await expect(exam).toContainText("Exam date confirmed by you");
  await exam.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "University authenticity remains unverified",
  );
  await expect(dialog).toContainText("synthetic-p6.pdf");
  await expect(dialog).toContainText("page 1, line 2");
  await dialog
    .getByRole("button", { name: "View original page 1", exact: true })
    .click();
  await expect(
    dialog.getByRole("img", { name: "Original source page 1", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Shift+Tab");
  expect(
    await page.evaluate(() => !!document.activeElement?.closest("dialog")),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(exam).toBeFocused();
  const monday = page.locator('button[data-date="2028-02-07"]');
  await monday.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('button[data-date="2028-02-08"]')).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/p6-week-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.locator(".cal-day")).toHaveCount(42);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/p6-month-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Next period", exact: true }).click();
  await expect(page.getByLabel("Go to date", { exact: true })).toHaveValue(
    "2028-03-07",
  );
  await page
    .getByRole("button", { name: "Previous period", exact: true })
    .click();
  await page.getByRole("button", { name: "Go to today", exact: true }).click();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  await expect(page.getByLabel("Go to date", { exact: true })).toHaveValue(
    today,
  );
  await page.getByLabel("Go to date", { exact: true }).fill("2028-02-09");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByLabel("Go to date", { exact: true }).fill("2028-02-09");
  await expect(page.locator(".cal-event")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Switch to dark theme", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/p6-today-dark.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator(".cal-event")).toHaveCount(0);
  await backend.signIn(page, bob);
  await page.reload();
  await expect(
    page.getByLabel("Semester", { exact: true }).locator("option"),
  ).toHaveCount(1);
  await expect(page.locator(".cal-event")).toHaveCount(0);
});
test("mobile calendar is usable, distinguishes missing data from empty results and preserves classes on API failure", async ({
  page,
  backend,
}) => {
  const scope = await seedTimetable(backend, 12);
  await page.setViewportSize({ width: 390, height: 844 });
  await backend.signIn(page);
  await page.goto(backend.url + "/calendar");
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(scope.semester);
  await page.getByLabel("Go to date", { exact: true }).fill("2028-02-07");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".cal-event")).toHaveCount(3);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator(".cal-event").filter({ hasText: "replacement" }).click();
  await expect(page.getByRole("dialog")).toContainText("Unknown");
  await expect(page.getByRole("dialog")).toContainText("Rescheduled from");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.locator(".cal-day")).toHaveCount(42);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/p6-week-mobile.png",
    fullPage: true,
  });
  for (const label of [
    "Classes",
    "Holidays & closures",
    "Exams",
    "Other academic events",
  ])
    await page.getByLabel(label, { exact: true }).uncheck();
  await expect(
    page.getByRole("status").filter({ hasText: "All event types are hidden" }),
  ).toBeVisible();
  await page.getByLabel("Classes", { exact: true }).check();
  await page.route("**/v1/semesters/*/calendar?**", (route) => route.abort());
  await page
    .getByRole("button", { name: "Refresh calendar", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Calendar data incomplete" }),
  ).toBeVisible();
  await expect(page.locator(".cal-event")).toHaveCount(3);
});
