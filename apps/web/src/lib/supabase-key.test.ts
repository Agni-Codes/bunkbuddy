import { Buffer } from "node:buffer";
import { afterEach, expect, test, vi } from "vitest";
import { supabaseKeyError } from "./supabase-key";

const createClient = vi.hoisted(() => vi.fn(() => ({})));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

function syntheticJwt(role: string) {
  const payload = Buffer.from(JSON.stringify({ label: "📚", role })).toString(
    "base64url",
  );
  return "header." + payload + ".test";
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  createClient.mockClear();
});

for (const [kind, key] of [
  ["secret prefix", "sb_secret_" + "synthetic"],
  ["service role JWT", syntheticJwt("service_role")],
]) {
  test(
    "blocks a " + kind + " before creating a client and omits its value",
    async () => {
      const error = supabaseKeyError("  " + key + "\n");
      expect(error).toContain("VITE_SUPABASE_ANON_KEY");
      expect(error).not.toContain(key);
      vi.stubEnv("VITE_SUPABASE_URL", "https://example.invalid");
      vi.stubEnv("VITE_SUPABASE_ANON_KEY", key);
      const { supabase } = await import("./supabase");
      expect(supabase).toBeNull();
      expect(createClient).not.toHaveBeenCalled();
    },
  );
}

test("publishable keys and legacy anon JWTs keep the PKCE client", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.invalid");
  for (const key of ["sb_publishable_synthetic", syntheticJwt("anon")]) {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", key);
    await import("./supabase");
    expect(createClient).toHaveBeenLastCalledWith(
      "https://example.invalid",
      key,
      { auth: { flowType: "pkce" } },
    );
  }
  expect(createClient).toHaveBeenCalledTimes(2);
});

test("missing, opaque and malformed inputs do not trigger a false privileged role", () => {
  for (const value of [
    undefined,
    "",
    "test-public-key",
    "a.%.c",
    "a.bm90LWpzb24.c",
    "a.bnVsbA.c",
  ])
    expect(supabaseKeyError(value)).toBeNull();
});
