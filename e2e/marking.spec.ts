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
test("mark a day, handle a partial stale bulk save, edit frozen history and protect cancellations", async ({
  page,
  browser,
  backend: b,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  const day = localCalendarDate(new Date(), "Asia/Kolkata");
  const { semester, lab } = await b.markingDay(day);
  await b.signIn(page);
  await page.goto(b.url + "/calendar");
  await expect(page.getByLabel("Semester", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.getByLabel("Semester", { exact: true }).selectOption(semester);
  const theory = page.getByRole("group", {
    name: "Attendance for Theory",
    exact: true,
  });
  const practical = page.getByRole("group", {
    name: "Attendance for Practical",
    exact: true,
  });
  await expect(theory).toContainText("Unmarked");
  await page.screenshot({
    path: "test-results/marking-day.png",
    fullPage: true,
  });
  await expect(
    page.getByText(/Cancelled means the class did not take place/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear", exact: true }),
  ).toHaveCount(0);
  await b.bumpEntry(lab);
  await page.getByRole("button", { name: "All Present", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/1 of 2.*changed/i);
  await expect(
    theory.getByRole("button", { name: "Present", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(practical).toContainText("Unmarked");
  await page.getByRole("button", { name: "All Absent", exact: true }).click();
  await page.getByRole("button", { name: "Confirm 2 changes" }).click();
  await expect(
    practical.getByRole("button", { name: "Absent", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await theory.getByRole("button", { name: "Cancelled", exact: true }).click();
  await expect(
    theory.getByRole("button", { name: "Cancelled", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "All Present", exact: true }).click();
  await page
    .getByRole("button", { name: "Confirm 1 change", exact: true })
    .click();
  await expect(
    practical.getByRole("button", { name: "Present", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    theory.getByRole("button", { name: "Cancelled", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page.locator(".cal-event").filter({ hasText: "Practical" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Absent", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Absent", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const monthClass = page
    .locator('button[data-date="' + day + '"]')
    .locator("..")
    .locator(".cal-event")
    .filter({ hasText: "Practical" });
  await monthClass.press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Absent", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const present = dialog.getByRole("button", { name: "Present", exact: true });
  await present.press("Enter");
  await expect(present).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(monthClass).toBeFocused();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  const goto = page.getByLabel("Go to date", { exact: true });
  await goto.fill(addCalendarDays(day, 7));
  await expect(page.getByText(/future class/i).first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "All Present", exact: true }),
  ).toBeDisabled();
  await goto.fill(addCalendarDays(day, -7));
  await expect(
    page
      .getByText(/holiday/i)
      .filter({ hasText: /marking/i })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "All Absent", exact: true }),
  ).toBeDisabled();
  await goto.fill(addCalendarDays(day, -14));
  await expect(theory).toContainText(/exam/i);
  await practical.getByRole("button", { name: "Present", exact: true }).click();
  await expect(
    practical.getByRole("button", { name: "Present", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await b.retireMarkedLab(lab);
  await page.goto(b.url + "/attendance");
  await page.getByLabel("Semester", { exact: true }).selectOption(semester);
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 820 });
  const old = page
    .getByRole("article")
    .filter({ hasText: addCalendarDays(day, -14) });
  await expect(old).toContainText("CS-L");
  await expect(old).toContainText("2 units");
  await old.getByRole("button", { name: "Absent", exact: true }).click();
  await expect(
    old.getByRole("button", { name: "Absent", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.getByLabel("Semester", { exact: true }).selectOption(semester);
  await expect(old).toContainText("Revision 2");
  await page.screenshot({
    path: "test-results/marking-history.png",
    fullPage: true,
  });
  await expect(old).toContainText("CS-L");
  await expect(old).toContainText("2 units");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const other = await browser.newPage();
  try {
    await b.signIn(other, bob);
    await other.goto(b.url + "/attendance");
    await expect(
      other.getByText(/Create a semester in Timetable/),
    ).toBeVisible();
    await expect(other.getByRole("article")).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("a stale history tab cannot overwrite a correction and a new time needs explicit review", async ({
  page,
  backend: b,
}) => {
  test.setTimeout(60000);
  const day = addCalendarDays(
    localCalendarDate(new Date(), "Asia/Kolkata"),
    -2,
  );
  const scope = await b.markingDay(day, 14);
  await b.signIn(page);
  await page.goto(b.url + "/calendar");
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption(scope.semester);
  await page.getByLabel("Go to date", { exact: true }).fill(day);
  const lab = page.getByRole("group", {
    name: "Attendance for Practical",
    exact: true,
  });
  const present = lab.getByRole("button", { name: "Present", exact: true });
  await present.click();
  await expect(present).toHaveAttribute("aria-pressed", "true");
  const history = await page.context().newPage();
  try {
    await history.goto(b.url + "/attendance");
    await history
      .getByLabel("Semester", { exact: true })
      .selectOption(scope.semester);
    const record = history.getByRole("article").filter({ hasText: "CS-L" });
    await expect(record).toContainText("Revision 1");
    const absent = lab.getByRole("button", { name: "Absent", exact: true });
    await absent.click();
    await expect(absent).toHaveAttribute("aria-pressed", "true");
    await record
      .getByRole("button", { name: "Cancelled", exact: true })
      .click();
    await expect(history.getByRole("alert")).toContainText("changed elsewhere");
    await expect(record).toContainText("Revision 2");
    await expect(
      record.getByRole("button", { name: "Absent", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await b.rescheduleLab(scope, day);
    await history.reload();
    await history
      .getByLabel("Semester", { exact: true })
      .selectOption(scope.semester);
    const correct = record.getByRole("button", {
      name: "Present",
      exact: true,
    });
    await expect(correct).toBeDisabled();
    await record
      .getByRole("checkbox", { name: "I reviewed the new time" })
      .check();
    await correct.click();
    await expect(record).toContainText("Revision 3");
    await expect(record).toContainText("Originally " + day);
    await expect(record).toContainText(
      addCalendarDays(day, 1) + " · 13:00–15:00",
    );
    await expect(record).toContainText("2 units");
    await expect(history.getByRole("article")).toHaveCount(1);
  } finally {
    await history.close();
  }
});
