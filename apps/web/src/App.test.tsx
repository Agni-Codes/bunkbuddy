import { renderToReadableStream } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App";
import { MemoryRouter } from "react-router-dom";

test("renders the sample dashboard with an explicit demo notice", async () => {
  const stream = await renderToReadableStream(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  await stream.allReady;
  const markup = await new Response(stream).text();
  expect(markup).toContain("Demo semester");
  expect(markup).toContain("79.6%");
  expect(markup).toContain("You’re exploring sample data.");
});
