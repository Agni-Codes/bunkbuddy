import { expect, test } from "@playwright/test";

test("opens an editable rule template and rejects invalid edits", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Academic rules", exact: true })
    .click();
  const editor = page.getByLabel("Editable rules (JSON)");
  await expect(editor).toBeVisible();
  const config = JSON.parse(await editor.inputValue());
  config.assessments.mooc.policy = {
    certificateWeight: 0.5,
    eseWeight: 0.5,
    allowCertificateOnly: false,
  };
  config.grading.scale[0].minPercent = 95;
  await editor.fill(JSON.stringify(config));
  await page.getByRole("button", { name: "Validate rules" }).click();
  await expect(page.getByRole("status")).toContainText("Rules are valid");
  config.assessments.theory.components[0].weightPercent = 99;
  await editor.fill(JSON.stringify(config));
  await page.getByRole("button", { name: "Validate rules" }).click();
  await expect(page.getByRole("status")).toContainText(
    "weights must total 100",
  );
});
