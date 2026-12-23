import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readConfig, redact, maskEmail, SafeError } from "./safety.mjs";

const ref = "abcdefghijklmnopqrst";
export function syntheticEnvironment(overrides = {}) {
  return {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_ALLOWED_PROJECT_REF: ref,
    ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co`,
    ACCEPTANCE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_test_only",
    ACCEPTANCE_API_URL: "http://127.0.0.1:3001",
    TEST_USER_A_EMAIL: "synthetic-a@example.invalid",
    TEST_USER_B_EMAIL: "synthetic-b@example.invalid",
    TEST_USER_A_PASSWORD: "synthetic-password-a",
    TEST_USER_B_PASSWORD: "synthetic-password-b",
    ...overrides,
  };
}

test("matching dev project and local API pass without mutating inputs", () => {
  const env = syntheticEnvironment();
  const before = { ...env };
  const result = readConfig(env, { existingAccounts: true });
  assert.equal(result.allowedProjectRef, ref);
  assert.equal(result.apiUrl, env.ACCEPTANCE_API_URL);
  assert.deepEqual(env, before);
  assert.ok(Object.isFrozen(result));
});

for (const env of [
  { NODE_ENV: "production" },
  { NODE_ENV: " PrOd " },
  { ACCEPTANCE_ENV: "production" },
  { ACCEPTANCE_ENV: "test" },
  { ACCEPTANCE_ENV: "" },
  { ACCEPTANCE_ALLOWED_PROJECT_REF: "" },
  { ACCEPTANCE_ALLOWED_PROJECT_REF: "differentprojectrefxx" },
  { ACCEPTANCE_SUPABASE_URL: `http://${ref}.supabase.co` },
  { ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co.attacker.invalid` },
  { ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co/?secret=hidden` },
  { ACCEPTANCE_SUPABASE_URL: `https://credential@${ref}.supabase.co` },
  { ACCEPTANCE_API_URL: "https://external.example.invalid" },
  { ACCEPTANCE_API_URL: "http://localhost:3001/other" },
  { ACCEPTANCE_SUPABASE_ANON_KEY: "sb_secret_synthetic_test_only" },
  { TEST_USER_A_PASSWORD: "" },
  { TEST_USER_B_EMAIL: "SYNTHETIC-A@example.invalid" },
])
  test(`guard rejects unsafe configuration variant ${JSON.stringify(Object.keys(env))} ${Object.values(env)[0]?.slice(0, 16)}`, () => {
    assert.throws(
      () => readConfig(syntheticEnvironment(env), { existingAccounts: true }),
      SafeError,
    );
  });

test("legacy anon JWT accepted; elevated role rejected", () => {
  const token = (role) =>
    [
      "synthetic",
      Buffer.from(JSON.stringify({ role })).toString("base64url"),
      "synthetic",
    ].join(".");
  assert.ok(
    readConfig(
      syntheticEnvironment({ ACCEPTANCE_SUPABASE_ANON_KEY: token("anon") }),
    ),
  );
  assert.throws(
    () =>
      readConfig(
        syntheticEnvironment({
          ACCEPTANCE_SUPABASE_ANON_KEY: token("service_role"),
        }),
      ),
    SafeError,
  );
});

test("provisioning is default and does not consume preset account variables", () => {
  const result = readConfig(syntheticEnvironment());
  assert.equal(result.authMode, "provision");
  assert.equal(result.authOnly, false);
  for (const key of ["emailA", "emailB", "passwordA", "passwordB"])
    assert.equal(key in result, false);
  const onlyPublic = syntheticEnvironment();
  for (const key of Object.keys(onlyPublic))
    if (key.startsWith("TEST_USER_")) delete onlyPublic[key];
  assert.equal(readConfig(onlyPublic).authMode, "provision");
  assert.throws(
    () => readConfig(onlyPublic, { existingAccounts: true }),
    SafeError,
  );
});

test("auth-only needs no local listener but still rejects supplied remote API URLs", () => {
  const env = syntheticEnvironment();
  delete env.ACCEPTANCE_API_URL;
  const config = readConfig(env, { authOnly: true });
  assert.equal(config.authOnly, true);
  assert.equal(config.apiUrl, "http://127.0.0.1:3001");
  assert.throws(() => readConfig(env), SafeError);
  assert.throws(
    () =>
      readConfig(
        { ...env, ACCEPTANCE_API_URL: "https://external.example.invalid" },
        { authOnly: true },
      ),
    SafeError,
  );
});

test("masking removes complete emails, supplied secrets, JWTs and log injection", () => {
  const token = [
    Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url"),
    Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url"),
    Buffer.from("synthetic").toString("base64url"),
  ].join(".");
  const text = redact(
    `synthetic-a@example.invalid secret-value ${token} sb_secret_fake Bearer opaque\n| injected`,
    ["secret-value"],
  );
  assert.equal(maskEmail("synthetic-a@example.invalid"), "[masked-email]");
  for (const secret of [
    "synthetic-a",
    "example.invalid",
    "secret-value",
    token,
    "sb_secret_fake",
    "opaque",
    "\n",
  ])
    assert.ok(!text.includes(secret));
  assert.ok(text.includes("[masked-email]"));
});
