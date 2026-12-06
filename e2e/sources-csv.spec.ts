import { createRequire } from "node:module";
import { test as base, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { startTimetableBackend } from "./support/timetable-backend";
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
async function open(page: Page, backend: Backend, number: number) {
  const scope = await backend.setup(number);
  await backend.signIn(page);
  await page.goto(backend.url + "/timetable");
  await page
    .getByRole("combobox", { name: "Semester", exact: true })
    .selectOption(scope.semester);
  await page
    .getByRole("combobox", { name: "Section", exact: true })
    .selectOption(scope.section);
  await page
    .getByRole("combobox", { name: "Timetable", exact: true })
    .selectOption(scope.version);
  return scope;
}
async function existing(page: Page) {
  await page.getByRole("button", { name: "+ Add class", exact: true }).click();
  await page.getByLabel("Subject", { exact: true }).fill("Existing class");
  await page.getByLabel("Start time", { exact: true }).fill("08:00");
  await page.getByLabel("End time", { exact: true }).fill("09:00");
  await page.getByLabel("Attendance units", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
const header =
  "schema_version,subject,weekday,start_time,end_time,academic_section,attendance_units";
async function preview(page: Page, csv: string) {
  await page.getByRole("button", { name: "Import CSV", exact: true }).click();
  await page.getByLabel("Timetable CSV", { exact: true }).setInputFiles({
    name: "synthetic-timetable.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Preview CSV", exact: true }).click();
  await expect(
    page.getByLabel("Action for row 1", { exact: true }),
  ).toBeVisible();
}
test("private sources upload, view and confirmed deletion work in the real UI", async ({
  page,
  backend,
}) => {
  await open(page, backend, 10);
  await page
    .getByRole("button", { name: "Manage sources", exact: true })
    .click();
  const sharp = createRequire(
    new URL("../apps/academic-api/package.json", import.meta.url),
  )("sharp");
  const png: Buffer = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#eeeeee" },
  })
    .png()
    .toBuffer();
  await page.getByLabel("Calendar document", { exact: true }).setInputFiles({
    name: "synthetic-calendar.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page
    .getByRole("button", { name: "Upload private source", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Original saved privately",
  );
  const source = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: "synthetic-calendar.png",
      exact: true,
    }),
  });
  await expect(source).toContainText("ready · unverified");
  await source.getByRole("button", { name: "View original" }).click();
  await expect(
    page.getByRole("img", {
      name: "Original uploaded source: synthetic-calendar.png",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Download original privately" }),
  ).toHaveAttribute("href", /^blob:/);
  await page.getByRole("button", { name: "Close original" }).click();
  await source
    .getByRole("button", { name: "Delete source", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Confirm source deletion" }),
  ).toBeDisabled();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Confirm source deletion" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Original and staged import data deleted",
  );
  await expect(source).toHaveCount(0);
});
test("CSV Add/Update/Skip preview commits atomically and export safely round-trips", async ({
  page,
  backend,
}) => {
  await open(page, backend, 11);
  await existing(page);
  await preview(
    page,
    header +
      "\n1,New class,1,10:00,11:00,A,2\n1,Existing class,1,08:00,09:00,A,2\n1,Invalid class,8,12:00,13:00,A,0",
  );
  await expect(page.getByRole("dialog")).toContainText("2 valid · 1 invalid");
  await page
    .getByLabel("Action for row 1", { exact: true })
    .selectOption("add");
  await page
    .getByLabel("Action for row 2", { exact: true })
    .selectOption("update");
  await expect(
    page.getByLabel("Action for row 3", { exact: true }),
  ).toHaveValue("skip");
  await page.getByRole("button", { name: "Commit selected rows" }).click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "1 added, 1 updated, 1 skipped",
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  const classes = page.getByRole("region", { name: "Saved classes" });
  await expect(classes.getByRole("article")).toHaveCount(2);
  await expect(classes).toContainText("2 units");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const download = await downloading;
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("'New class");
  expect(csv).toContain("apostrophe-v1");
  await preview(page, csv);
  await expect(
    page
      .getByLabel("Action for row 1", { exact: true })
      .getByRole("option", { name: "Add new class" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByLabel("Action for row 2", { exact: true })
      .getByRole("option", { name: "Update matched class" }),
  ).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: "test-results/p3-csv-mobile.png",
    fullPage: false,
  });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("conflicts and stale imports preserve existing classes and keep the review draft", async ({
  page,
  backend,
}) => {
  const scope = await open(page, backend, 12);
  await existing(page);
  await preview(page, header + "\n1,Overlapping import,1,08:30,09:30,A,1");
  await page
    .getByLabel("Action for row 1", { exact: true })
    .selectOption("add");
  await page.getByRole("button", { name: "Commit selected rows" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "The entire batch is still unsaved",
  );
  const exportResponse = await page.request.get(
    backend.academicUrl + "/v1/timetables/" + scope.version + "/export",
    {
      headers: {
        Authorization:
          "Bearer " + backend.token("00000000-0000-4000-8000-000000000001"),
      },
    },
  );
  expect(await exportResponse.text()).not.toContain("Overlapping import");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: "test-results/p3-csv-desktop.png",
    fullPage: false,
  });
  await page
    .getByLabel("Action for row 1", { exact: true })
    .selectOption("skip");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await preview(page, header + "\n1,Existing class,1,08:00,09:00,A,2");
  await page
    .getByLabel("Action for row 1", { exact: true })
    .selectOption("update");
  await backend.bumpEntry(
    await backend.entryId("Existing class", scope.version),
  );
  await page.getByRole("button", { name: "Commit selected rows" }).click();
  await expect(page.getByRole("alert")).toContainText("Data changed");
  await expect(
    page.getByLabel("Action for row 1", { exact: true }),
  ).toHaveValue("update");
  await page.getByRole("button", { name: "Close import", exact: true }).click();
  await page.getByRole("button", { name: "Classes", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Saved classes" }),
  ).toContainText("1 units");
});
