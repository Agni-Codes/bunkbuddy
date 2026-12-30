import { test as base, expect } from "@playwright/test";
import { bob, startTimetableBackend } from "./support/timetable-backend";
import {
  addCalendarDays,
  localCalendarDate,
} from "../packages/core/src/timetable";
const test = base.extend<
  object,
  { backend: Awaited<ReturnType<typeof startTimetableBackend>> }
>({
  backend: [
    async ({ playwright }, use) => {
      void playwright;
      const backend = await startTimetableBackend();
      try {
        await use(backend);
      } finally {
        await backend.close();
      }
    },
    { scope: "worker", timeout: 60000 },
  ],
});
test.setTimeout(60000);
test.beforeEach(async ({ page }) => page.setDefaultTimeout(12000));
test("Overview and Attendance use only countable units and refresh frozen history corrections", async ({
  page,
  backend: b,
}) => {
  const day = localCalendarDate(new Date(), "Asia/Kolkata");
  const { semester, lab } = await b.markingDay(day, 12);
  await b.signIn(page);
  const summary = page.getByRole("region", { name: "Attendance totals" });
  const theory = page.getByRole("row").filter({ hasText: "Theory" });
  const practical = page.getByRole("row").filter({ hasText: "Practical" });
  await page.goto(b.url + "/");
  await page.getByLabel("Semester", { exact: true }).selectOption(semester);
  await expect(summary).toContainText("No classes marked yet");
  for (const row of [theory, practical]) {
    await expect(row).toContainText("No classes marked yet");
    await expect(row).not.toContainText("0%");
  }
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await expect(page.getByText("Engineering Physics")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).not.toContainText(
    "Engineering Physics",
  );
  await page.keyboard.press("Escape");
  await page.goto(b.url + "/calendar");
  await page.getByLabel("Semester", { exact: true }).selectOption(semester);
  async function mark(name: string, status: string) {
    const choice = page
      .getByRole("group", { name: "Attendance for " + name, exact: true })
      .getByRole("button", { name: status, exact: true });
    await choice.click();
    await expect(choice).toHaveAttribute("aria-pressed", "true");
  }
  await mark("Practical", "Present");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  async function open(name: string) {
    await nav.getByRole("link", { name, exact: true }).click();
    const scope =
      name === "Calendar"
        ? page.getByRole("region", { name: "Calendar scope" })
        : page.locator(".totals-toolbar");
    await scope.getByLabel("Semester", { exact: true }).selectOption(semester);
    await expect(
      page.getByRole("heading", {
        name:
          name === "Overview"
            ? "Academic overview"
            : name === "Calendar"
              ? "An academic rhythm."
              : "Attendance",
        exact: true,
      }),
    ).toBeVisible();
  }
  await open("Overview");
  await expect(summary).toContainText("100%");
  await expect(summary).toContainText("2 of 2 units");
  await expect(theory).toContainText("No classes marked yet");
  await open("Calendar");
  await mark("Theory", "Absent");
  await page.getByLabel("Go to date").fill(addCalendarDays(day, -21));
  await mark("Practical", "Cancelled");
  await b.retireMarkedLab(lab);
  await open("Attendance");
  await expect(summary).toContainText("66.67%");
  await expect(summary).toContainText("2 of 3 units");
  await expect(summary).toContainText("75%");
  await expect(practical).toContainText("CS-L");
  await expect(practical).toContainText("100%");
  await expect(theory.getByText("0%", { exact: true })).toBeVisible();
  await expect(theory.locator('[data-label="Held units"]')).toHaveText("1");
  await expect(practical.locator('[data-label="Attended units"]')).toHaveText(
    "2",
  );
  await expect(practical.locator('[data-label="Held units"]')).toHaveText("2");
  await expect(theory).toContainText("3 units");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await page.screenshot({
    path: "test-results/p5-attendance.png",
    fullPage: true,
  });
  await open("Overview");
  await expect(summary).toContainText("2 of 3 units");
  await expect(summary).toContainText("66.67%");
  await expect(summary).toContainText("1 unit");
  await page.getByLabel("Filter subjects").selectOption("risk");
  await expect(practical).toHaveCount(0);
  await expect(theory).toBeVisible();
  await page.getByLabel("Filter subjects").selectOption("all");
  await page
    .getByRole("button", { name: "Sort attendance", exact: true })
    .click();
  await expect(page.locator(".totals-subjects tbody tr").first()).toContainText(
    "Theory",
  );
  await expect(page.getByText("Current SGPA")).toHaveCount(0);
  await page.screenshot({
    path: "test-results/p5-overview.png",
    fullPage: true,
  });
  await open("Attendance");
  await mark("Theory", "Present");
  await expect(summary).toContainText("3 of 3 units");
  await expect(summary).toContainText("100%");
  await expect(summary).toContainText("1 unit");
  await open("Overview");
  await expect(summary).toContainText("3 of 3 units");
  await page.setViewportSize({ width: 375, height: 830 });
  await page
    .getByRole("button", { name: "Switch to dark theme", exact: true })
    .click();
  await expect(practical).toContainText("CS-L");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/p5-overview-mobile.png",
    fullPage: true,
  });
  // Simulate a retired timetable. D5 preserves the account's recorded units.
  await page.route("**/rest/v1/timetable_versions?**", (r) =>
    r.fulfill({ json: [] }),
  );
  await page.reload();
  await expect(summary).toContainText("3 of 3 units");
  await expect(practical).toContainText("CS-L");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await page.route("**/rest/v1/rpc/m4c_countable_attendance**", (r) =>
    r.fulfill({ status: 403, json: {} }),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Attendance");
  await expect(summary).toHaveCount(0);
  await expect(page.locator(".demo-notice")).toHaveCount(0);
});
test("sample data requires an empty account and never replaces a failed read", async ({
  page,
  backend: b,
}) => {
  await b.signIn(page, bob);
  for (const path of ["/", "/attendance"]) {
    await page.goto(b.url + path);
    await expect(page.locator(".demo-notice")).toContainText("Sample data");
  }
  await page.route("**/rest/v1/attendance_marks?**", (r) =>
    r.fulfill({ status: 403, contentType: "application/json", body: "{}" }),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Attendance");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await page.unroute("**/rest/v1/attendance_marks?**");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".demo-notice")).toContainText("Sample data");
});
test("a timetable without entries stays real even alongside another semester", async ({
  page,
  backend: b,
}) => {
  const empty = await b.setup(8);
  await b.setup(9);
  await b.signIn(page);
  await page.goto(b.url + "/index.html");
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(empty.semester);
  await expect(
    page.getByRole("region", { name: "Attendance totals" }),
  ).toContainText("No classes marked yet");
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await expect(page.getByText("Engineering Physics")).toHaveCount(0);
  await page.getByRole("link", { name: "View attendance history" }).click();
  await expect(
    page.getByRole("region", { name: "Attendance history" }),
  ).toBeVisible();
  await expect(page.getByLabel("Semester", { exact: true })).toHaveValue(
    empty.semester,
  );
  await expect(page.locator(".demo-notice")).toHaveCount(0);
});
