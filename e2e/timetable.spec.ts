import { test as base, expect, type Page } from "@playwright/test";
import { startTimetableBackend, bob } from "./support/timetable-backend";

type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
const test = base.extend<object, { backend: Backend }>({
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
async function workspace(page: Page, backend: Backend, number: string) {
  await backend.signIn(page);
  await page.goto(backend.url + "/timetable");
  await page.getByRole("button", { name: "New semester", exact: true }).click();
  await page.getByLabel("Semester number").fill(number);
  await page.getByLabel("Semester label").fill("Synthetic semester " + number);
  await page
    .getByRole("button", { name: "Create semester", exact: true })
    .click();
  await page.getByRole("button", { name: "New section", exact: true }).click();
  await page.getByLabel("Section name").fill("Section A");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page
    .getByRole("button", { name: "New timetable", exact: true })
    .click();
  await page.getByLabel("Timetable name").fill("Synthetic teaching window");
  await page.getByLabel("First teaching date").fill("2027-01-04");
  await page
    .getByLabel("End date (exclusive)", { exact: true })
    .fill("2027-02-01");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByLabel("Week containing", { exact: true }).fill("2027-01-04");
}
async function newClass(
  page: Page,
  subject: string,
  start = "13:00",
  end = "15:00",
  units = "2",
) {
  await page.getByRole("button", { name: "+ Add class", exact: true }).click();
  await page.getByLabel("Subject", { exact: true }).fill(subject);
  await page.getByLabel("Start time", { exact: true }).fill(start);
  await page.getByLabel("End time", { exact: true }).fill(end);
  await page.getByLabel("Attendance units", { exact: true }).fill(units);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
}
test("CRUD persists, warns on overlaps, protects stale revisions and separates sections/accounts", async ({
  page,
  backend,
  browser,
}) => {
  await workspace(page, backend, "6");
  await newClass(page, "Synthetic lab");
  await expect(
    page.getByRole("article").filter({ hasText: "Synthetic lab" }),
  ).toContainText("Faculty unknown");
  await newClass(page, "Synthetic theory", "14:00", "15:00", "1");
  await expect(page.getByRole("alert")).toContainText(
    "No change has been saved",
  );
  await expect(page.getByRole("article")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Save despite these conflicts" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await page
    .getByRole("button", { name: "Edit Synthetic lab", exact: true })
    .click();
  await page.getByLabel("Room", { exact: true }).fill("Draft room");
  const id = await backend.entryId("Synthetic lab");
  await backend.bumpEntry(id);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Your draft is preserved",
  );
  await expect(page.getByLabel("Room", { exact: true })).toHaveValue(
    "Draft room",
  );
  await expect.poll(() => backend.revisions(id)).toBe(2);
  await page
    .getByRole("button", { name: "Replace draft with latest saved values" })
    .click();
  await expect(page.getByLabel("Faculty", { exact: true })).toHaveValue(
    "Changed in another tab",
  );
  await expect(page.getByLabel("Room", { exact: true })).toHaveValue("");
  await page.getByLabel("Room", { exact: true }).fill("Confirmed room");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page
    .getByRole("button", { name: "Save despite these conflicts" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption({ label: "Synthetic semester 6" });
  await page
    .getByLabel("Section", { exact: true })
    .selectOption({ label: "Section A" });
  await page
    .getByRole("combobox", { name: "Timetable", exact: true })
    .selectOption({ label: "Synthetic teaching window · draft" });
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Saved classes" }),
  ).toContainText("Confirmed room");
  await page
    .getByRole("button", { name: "Delete Synthetic theory", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit Synthetic theory", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "New section", exact: true }).click();
  await page.getByLabel("Section name").fill("Section B");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Timetable", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Edit Synthetic lab", exact: true }),
  ).toHaveCount(0);
  const bobContext = await browser.newContext(),
    bobPage = await bobContext.newPage();
  await backend.signIn(bobPage, bob);
  await bobPage.goto(backend.url + "/timetable");
  await expect(
    bobPage.getByLabel("Semester", { exact: true }).locator("option"),
  ).toHaveCount(1);
  await bobContext.close();
});
test("exceptions change occurrences without duplicating a moved class; desktop and mobile remain usable", async ({
  page,
  backend,
}) => {
  await workspace(page, backend, "7");
  await newClass(page, "Synthetic practical");
  await page.getByRole("button", { name: "Exceptions", exact: true }).click();
  await page
    .getByRole("button", { name: "+ Add exception", exact: true })
    .click();
  await page.getByLabel("Exception type").selectOption("reschedule");
  await page.getByLabel("Original / first date").fill("2027-01-04");
  await page.getByLabel("Replacement date", { exact: true }).fill("2027-01-05");
  await page.getByLabel("Replacement start time").fill("09:00");
  await page.getByLabel("Replacement end time").fill("11:00");
  await page.getByLabel("Reason / source note").fill("Synthetic room change");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Edit Synthetic room change", exact: true })
    .click();
  await expect(page.getByLabel("Original / first date")).toBeDisabled();
  await expect(page.getByLabel("Applies to")).toBeDisabled();
  await page.getByLabel("Replacement start time").fill("09:30");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Weekly view", exact: true }).click();
  await expect(
    page.getByRole("article").filter({ hasText: "Rescheduled class" }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("article").filter({ hasText: "moved" }),
  ).toHaveCount(2);
  await page.getByRole("button", { name: "Exceptions", exact: true }).click();
  await page
    .getByRole("button", { name: "+ Add exception", exact: true })
    .click();
  await page.getByLabel("Recurrence", { exact: true }).selectOption("weekly");
  await page.getByLabel("Original / first date").fill("2027-01-11");
  await page
    .getByLabel("End date (exclusive)", { exact: true })
    .fill("2027-02-01");
  await page.getByLabel("Repeat every N weeks").fill("2");
  await page
    .getByLabel("Reason / source note")
    .fill("Synthetic recurring cancellation");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Weekly view", exact: true }).click();
  await page.getByLabel("Week containing", { exact: true }).fill("2027-01-11");
  await expect(page.getByRole("article")).toContainText("cancelled");
  await page.getByLabel("Week containing", { exact: true }).fill("2027-01-18");
  await expect(page.getByRole("article")).not.toContainText("cancelled");
  await page.getByRole("button", { name: "Exceptions", exact: true }).click();
  await page
    .getByRole("button", { name: "+ Add exception", exact: true })
    .click();
  await page.getByLabel("Exception type").selectOption("holiday");
  await page.getByLabel("Applies to").selectOption("");
  await page.getByLabel("Original / first date").fill("2027-01-18");
  await page
    .getByLabel("Reason / source note")
    .fill("Synthetic holiday — manually confirmed");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Resolve this conflict first",
  );
  await expect(
    page.getByRole("button", { name: "Save despite these conflicts" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Delete Synthetic recurring cancellation",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "+ Add exception", exact: true })
    .click();
  await page.getByLabel("Exception type").selectOption("holiday");
  await page.getByLabel("Applies to").selectOption("");
  await page.getByLabel("Original / first date").fill("2027-01-18");
  await page
    .getByLabel("Reason / source note")
    .fill("Synthetic holiday — manually confirmed");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Weekly view", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("cancelled");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/p2-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.screenshot({ path: "test-results/p2-dark.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/p2-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "+ Add class", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("missing D1 and signed-out states never substitute a mock timetable", async ({
  page,
  backend,
}) => {
  await workspace(page, backend, "8");
  backend.missing(true);
  await page.reload();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption({ label: "Synthetic semester 8" });
  await expect(page.getByRole("alert")).toContainText(
    "D1 has not been installed",
  );
  backend.missing(false);
  await page.getByRole("button", { name: "Retry loading" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("BunkBuddy email")).toBeVisible();
  await expect(page.getByLabel("Semester", { exact: true })).toHaveCount(0);
});

test("M3 navigation, account and theme stay shared with the saved timetable", async ({
  page,
  backend,
}) => {
  await workspace(page, backend, "9");
  await newClass(page, "Synthetic shared-shell class");
  await page.getByRole("button", { name: "Search pages and subjects" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search pages and subjects" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }),
  ).toHaveCount(1);
  await expect(page.locator(".topbar")).toHaveCount(1);
  await expect(page.locator(".tt-sidebar, .tt-topbar")).toHaveCount(0);
  await expect(page.locator(".demo-notice")).toHaveCount(0);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await expect(
      page.getByRole("button", { name: "Sign out", exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.setViewportSize({ width: 1440, height: 700 });
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New semester", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await navigation
    .getByRole("link", { name: "Timetable", exact: true })
    .click();
  await page
    .getByLabel("Semester", { exact: true })
    .selectOption({ label: "Synthetic semester 9" });
  await page
    .getByLabel("Section", { exact: true })
    .selectOption({ label: "Section A" });
  await page
    .getByRole("combobox", { name: "Timetable", exact: true })
    .selectOption({ label: "Synthetic teaching window · draft" });
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Saved classes" }),
  ).toContainText("Synthetic shared-shell class");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("BunkBuddy email")).toBeVisible();
  await expect(page.getByLabel("Semester", { exact: true })).toHaveCount(0);
});
