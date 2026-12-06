import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App";
import { MemoryRouter } from "react-router-dom";

test("renders the sample dashboard with an explicit demo notice", () => {
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  expect(markup).toContain("Demo semester");
  expect(markup).toContain("79.6%");
  expect(markup).toContain("You’re exploring sample data.");
});
