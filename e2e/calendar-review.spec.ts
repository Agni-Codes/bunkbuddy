import { test as base, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { startTimetableBackend } from "./support/timetable-backend";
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
    { scope: "worker", timeout: 60000 },
  ],
});
async function open(page: Page, backend: Backend, n: number) {
  const scope = await backend.setup(n);
  await backend.signIn(page);
  await page.goto(backend.url + "/timetable");
  for (const [name, value] of [
    ["Semester", scope.semester],
    ["Section", scope.section],
    ["Timetable", scope.version],
  ])
    await page.getByRole("combobox", { name, exact: true }).selectOption(value);
  await page
    .getByRole("button", { name: "Manage sources", exact: true })
    .click();
  return scope;
}
async function upload(page: Page) {
  const { PDFDocument, StandardFonts } = createRequire(
    new URL("../apps/academic-api/package.json", import.meta.url),
  )("pdf-lib");
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica),
    p = d.addPage([800, 600]);
  for (const [i, text] of [
    "University holiday 2027-01-26",
    "MSE 03/04/2027",
    "Semester begins in January",
  ].entries())
    p.drawText(text, { font, size: 23, x: 30, y: 520 - i * 80 });
  await page.getByLabel("Calendar document", { exact: true }).setInputFiles({
    name: "synthetic-academic-calendar.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await d.save()),
  });
  await page
    .getByRole("button", { name: "Upload private source", exact: true })
    .click();
  const source = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: "synthetic-academic-calendar.pdf",
      exact: true,
    }),
  });
  await expect(source).toContainText("ready · unverified");
  return source;
}
async function extract(page: Page) {
  await page
    .getByRole("button", { name: "Extract academic events", exact: true })
    .click();
  await expect(page.locator(".tt-candidate")).toHaveCount(3, {
    timeout: 30000,
  });
  await expect(
    page.getByRole("img", { name: "Original source page 1", exact: true }),
  ).toBeVisible();
}
test("real PDF review requires evidence and explicit exam dates, and Keep-on-delete erases source evidence", async ({
  page,
  backend,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, backend, 6);
  const source = await upload(page);
  await source
    .getByRole("button", { name: "Review calendar", exact: true })
    .click();
  await extract(page);
  const cards = page.locator(".tt-candidate"),
    holiday = cards.nth(0),
    exam = cards.nth(1),
    unknown = cards.nth(2);
  await expect(exam).toContainText("ambiguous numeric date");
  await expect(unknown.getByLabel(/^First date /)).toHaveValue("");
  await page.screenshot({
    path: "test-results/p4-review-desktop.png",
    fullPage: false,
  });
  await holiday.getByLabel(/^Decision /).selectOption("accept");
  await holiday.getByRole("checkbox", { name: /^Evidence reviewed / }).check();
  await exam.getByLabel(/^Event title /).fill("Reviewed MSE");
  await exam.getByLabel(/^First date /).fill("2027-04-03");
  await exam.getByLabel(/^Last date /).fill("2027-04-03");
  await exam.getByLabel(/^Decision /).selectOption("accept");
  await exam.getByRole("checkbox", { name: /^Evidence reviewed / }).check();
  const save = page.getByRole("button", {
    name: "Save reviewed decisions",
    exact: true,
  });
  await expect(save).toBeDisabled();
  await exam.getByRole("checkbox", { name: /^Exam date confirmed / }).check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Review saved: 2 accepted" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close calendar review", exact: true })
    .click();
  const accepted = page.getByRole("region", {
    name: "Accepted academic events",
    exact: true,
  });
  await expect(
    accepted.getByRole("heading", { name: "Reviewed MSE", exact: true }),
  ).toBeVisible();
  await expect(accepted).toContainText("explicitly confirmed by you");
  await source
    .getByRole("button", { name: "Delete source", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "2 accepted events use this source",
  );
  await page
    .getByRole("checkbox", {
      name: "Keep imported classes and delete this source and staging.",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Confirm source deletion", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(source).toHaveCount(0);
  await accepted
    .getByText("Evidence and provenance", { exact: true })
    .first()
    .click();
  await expect(
    accepted.getByText(/Original source deleted/).first(),
  ).toBeVisible();
});
test("duplicate extraction merges evidence without overwriting accepted values; review remains usable on mobile", async ({
  page,
  backend,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, backend, 7);
  const source = await upload(page);
  await source
    .getByRole("button", { name: "Review calendar", exact: true })
    .click();
  await extract(page);
  const holiday = page.locator(".tt-candidate").first();
  await holiday.getByLabel(/^Decision /).selectOption("accept");
  await holiday.getByRole("checkbox", { name: /^Evidence reviewed / }).check();
  await page
    .getByRole("button", { name: "Save reviewed decisions", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Review saved: 1 accepted" }),
  ).toBeVisible();
  await extract(page);
  const second = page.locator(".tt-candidate").first();
  await second.getByLabel(/^Decision /).selectOption("accept");
  await expect(second).toContainText("Exact duplicate: choose Merge");
  await expect(
    page.getByRole("button", { name: "Save reviewed decisions", exact: true }),
  ).toBeDisabled();
  await second.getByLabel(/^Decision /).selectOption("merge");
  const select = second.getByLabel(/^Merge target /);
  await select.selectOption({ index: 1 });
  await second.getByRole("checkbox", { name: /^Evidence reviewed / }).check();
  await page.screenshot({
    path: "test-results/p4-review-mobile.png",
    fullPage: false,
  });
  await page
    .getByRole("button", { name: "Save reviewed decisions", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 merged" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close calendar review", exact: true })
    .click();
  const accepted = page.getByRole("region", {
    name: "Accepted academic events",
    exact: true,
  });
  await expect(accepted.locator(".tt-accepted-event")).toHaveCount(1);
  await accepted.getByText("Evidence and provenance", { exact: true }).click();
  await expect(accepted.locator(".tt-provenance")).toHaveCount(2);
  expect(
    await page
      .locator("body")
      .evaluate((el) => el.scrollWidth <= window.innerWidth),
  ).toBe(true);
});
