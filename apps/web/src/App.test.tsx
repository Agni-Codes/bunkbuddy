import { renderToReadableStream } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { App } from "./App";
import { MemoryRouter } from "react-router-dom";

test("an unsafe key blocks even the sample workspace with a safe error", async () => {
  const key = "sb_secret_" + "fixture";
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", key);
  try {
    const stream = await renderToReadableStream(<App />);
    await stream.allReady;
    const markup = await new Response(stream).text();
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("VITE_SUPABASE_ANON_KEY");
    expect(markup).toContain("publishable or legacy anon key");
    expect(markup).not.toContain(key);
    expect(markup).not.toContain("Demo semester");
  } finally {
    vi.unstubAllEnvs();
  }
});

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

test.each(["/calendar", "/settings", "/timetable"])(
  "%s explains missing account configuration without timetable instructions",
  async (path) => {
    const stream = await renderToReadableStream(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
    await stream.allReady;
    const markup = await new Response(stream).text();
    expect(markup).toContain("Sign-in is unavailable in this environment.");
    expect(markup).not.toMatch(
      /weekly timetable|demo timetable|manage sections/i,
    );
  },
);
