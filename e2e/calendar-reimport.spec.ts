import { test as base, expect, type Page } from "@playwright/test";
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { startTimetableBackend, alice } from "./support/timetable-backend";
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
test.setTimeout(60000);
async function pdf(text: string) {
  const { PDFDocument, StandardFonts } = createRequire(
    new URL("../apps/academic-api/package.json", import.meta.url),
  )("pdf-lib");
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica),
    p = d.addPage([900, 600]);
  for (const [i, line] of text.split("\n").entries())
    p.drawText(line, { font, size: 24, x: 30, y: 520 - i * 65 });
  return Buffer.from(await d.save());
}
async function events(b: Backend, semester: string) {
  return (
    await (
      await fetch(b.academicUrl + "/v1/semesters/" + semester + "/events", {
        headers: { Authorization: "Bearer " + b.token(alice) },
      })
    ).json()
  ).events as {
    id: string;
    title: string;
    category: string;
    starts_on: string;
  }[];
}
async function original(
  page: Page,
  b: Backend,
  n: number,
  text: string,
  correct = false,
) {
  const scope = await b.setup(n);
  await b.signIn(page);
  await page.goto(b.url + "/timetable");
  for (const [name, id] of [
    ["Semester", scope.semester],
    ["Section", scope.section],
    ["Timetable", scope.version],
  ])
    await page.getByRole("combobox", { name, exact: true }).selectOption(id);
  await page
    .getByRole("button", { name: "Manage sources", exact: true })
    .click();
  await page.getByLabel("Calendar document", { exact: true }).setInputFiles({
    name: "synthetic-original.pdf",
    mimeType: "application/pdf",
    buffer: await pdf(text),
  });
  await page
    .getByRole("button", { name: "Upload private source", exact: true })
    .click();
  const source = page.locator(".tt-source-list>article").filter({
    has: page.getByRole("heading", {
      name: "synthetic-original.pdf",
      exact: true,
    }),
  });
  await source
    .getByRole("button", { name: "Review calendar", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Extract academic events", exact: true })
    .click();
  const cards = page.locator(".tt-candidate");
  await expect(cards).toHaveCount(text.split("\n").length, { timeout: 30000 });
  await expect(async () => {
    const retry = page.getByRole("button", {
      name: "Retry page preview",
      exact: true,
    });
    if (await retry.isVisible()) await retry.click();
    await expect(
      page.getByRole("img", { name: "Original source page 1", exact: true }),
    ).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  for (let i = 0; i < text.split("\n").length; i++) {
    const c = cards.nth(i);
    if (correct && i === 0)
      await c.getByLabel(/^Event title /).fill("My corrected holiday");
    await c.getByLabel(/^Decision /).selectOption("accept");
    await c.getByRole("checkbox", { name: /^Evidence reviewed / }).check();
    const exam = c.getByRole("checkbox", { name: /^Exam date confirmed / });
    if (await exam.count()) await exam.check();
  }
  await page
    .getByRole("button", { name: "Save reviewed decisions", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Review saved:" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close calendar review", exact: true })
    .click();
  return { scope, source };
}
async function revise(
  page: Page,
  bytes: Buffer,
  source = page.locator(".tt-source-list>article").first(),
) {
  await source
    .getByRole("button", { name: "Upload revised calendar", exact: true })
    .click();
  await page
    .getByLabel("Revised calendar document", { exact: true })
    .setInputFiles({
      name: "synthetic-revised.pdf",
      mimeType: "application/pdf",
      buffer: bytes,
    });
  await page
    .getByRole("button", { name: "Save revised original", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review calendar changes", exact: true }),
  ).toBeVisible();
}
async function compare(page: Page) {
  await page
    .getByRole("button", { name: "Extract revised source", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Import status: ready" }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "Build comparison", exact: true })
    .click();
  await expect(page.locator(".tt-change")).not.toHaveCount(0);
  const tabs = page.getByRole("group", {
    name: "Comparison pane",
    exact: true,
  });
  if (await tabs.isVisible())
    await tabs.getByRole("button", { name: "Original", exact: true }).click();
  await expect(async () => {
    const retry = page.getByRole("button", {
      name: "Retry page preview",
      exact: true,
    });
    if (await retry.isVisible()) await retry.click();
    await expect(
      page.getByRole("img", { name: "Original source page 1", exact: true }),
    ).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  if (await tabs.isVisible())
    await tabs.getByRole("button", { name: "Changes", exact: true }).click();
}
test("revision review preserves corrections, requires exam confirmation, withdraws explicitly and reuses identical files", async ({
  page,
  backend,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { scope, source } = await original(
      page,
      backend,
      6,
      "Holiday 2027-01-26\nMSE 2027-02-02\nClosure 2027-03-01",
      true,
    ),
    before = await events(backend, scope.semester),
    bytes = await pdf(
      "Holiday 2027-01-26\nMSE 2027-02-03\nVacation 2027-04-01",
    );
  await revise(page, bytes, source);
  await compare(page);
  await expect(page.locator(".tt-change")).toHaveCount(4);
  await expect(page.locator(".tt-change").first()).toContainText(
    "My corrected holiday",
  );
  for (let n = 1; n <= 4; n++) {
    await page
      .getByLabel("Change decision " + n, { exact: true })
      .selectOption("accept");
    await page
      .getByLabel("Revised evidence reviewed " + n, { exact: true })
      .check();
  }
  await page.getByLabel("Distinct event 3", { exact: true }).check();
  await page.getByLabel("Removal confirmed 4", { exact: true }).check();
  const apply = page.getByRole("button", {
    name: "Apply reviewed changes",
    exact: true,
  });
  await expect(apply).toBeDisabled();
  await page
    .getByRole("button", { name: "Save review draft", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Review draft saved." }),
  ).toBeVisible();
  expect(
    (await events(backend, scope.semester)).find((e) => e.category === "exam")!
      .starts_on,
  ).toBe("2027-02-02");
  await page.getByLabel("Exam change confirmed 2", { exact: true }).check();
  await expect(apply).toBeEnabled();
  await page
    .locator(".tt-review-candidates")
    .evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({ path: "test-results/p5-comparison-desktop.png" });
  await apply.click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Calendar revision applied atomically:" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close change review", exact: true })
    .click();
  const after = await events(backend, scope.semester);
  expect(after).toHaveLength(3);
  expect(after.find((e) => e.category === "exam")).toMatchObject({
    id: before.find((e) => e.category === "exam")!.id,
    starts_on: "2027-02-03",
  });
  expect(after.some((e) => e.title === "My corrected holiday")).toBe(true);
  expect(after.some((e) => e.category === "closure")).toBe(false);
  const revised = page.locator(".tt-source-list>article").filter({
    has: page.getByRole("heading", {
      name: "synthetic-revised.pdf",
      exact: true,
    }),
  });
  await revise(page, bytes, revised);
  await expect(
    page.getByRole("status").filter({ hasText: "Import status: applied" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Original source page 1", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close change review", exact: true })
    .click();
  await expect(page.locator(".tt-source-list>article")).toHaveCount(2);
});
test("manual identity review and stale changes retain drafts; comparison works on mobile and in dark mode", async ({
  page,
  backend,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { scope, source } = await original(
    page,
    backend,
    7,
    "Holiday 2027-01-26",
  );
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const event = (await events(backend, scope.semester))[0];
  await revise(page, await pdf("University closure 2027-01-26"), source);
  await compare(page);
  await expect(page.locator(".tt-change")).toHaveCount(2);
  await expect(page.locator(".tt-change").first()).toContainText("ambiguous");
  await page
    .getByLabel("Change decision 1", { exact: true })
    .selectOption("accept");
  await page.getByLabel("Resolution 1", { exact: true }).selectOption("update");
  await page
    .getByLabel("Matched event 1", { exact: true })
    .selectOption(event.id);
  await page
    .getByLabel("Reviewed title 1", { exact: true })
    .fill("My reviewed closure");
  await page.getByLabel("Revised evidence reviewed 1", { exact: true }).check();
  await page
    .getByLabel("Change decision 2", { exact: true })
    .selectOption("reject");
  const apply = page.getByRole("button", {
    name: "Apply reviewed changes",
    exact: true,
  });
  await expect(apply).toBeDisabled();
  await page.getByLabel("Match confirmed 1", { exact: true }).check();
  await expect(apply).toBeEnabled();
  await backend.bumpAcademicEvent(event.id);
  await apply.click();
  await expect(page.getByRole("alert")).toContainText("Data changed");
  await expect(
    page.getByLabel("Reviewed title 1", { exact: true }),
  ).toHaveValue("My reviewed closure");
  await page
    .getByRole("checkbox", {
      name: "Discard the saved comparison and its drafts before rebuilding or re-extracting.",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Rebuild comparison", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Comparison prepared." }),
  ).toBeVisible();
  await page.locator(".tt-review-layout").evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({ path: "test-results/p5-comparison-mobile-dark.png" });
  expect(
    await page
      .locator("body")
      .evaluate((el) => el.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await events(backend, scope.semester))[0]).toMatchObject({
    id: event.id,
    starts_on: "2027-01-26",
    title: "Holiday 2027-01-26",
  });
});
