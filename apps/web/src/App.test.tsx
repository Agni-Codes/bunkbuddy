import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { App } from "./App";

test("renders the preview heading", () => {
  expect(
    renderToStaticMarkup(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    ),
  ).toContain("<h1>BunkBuddy</h1>");
});
