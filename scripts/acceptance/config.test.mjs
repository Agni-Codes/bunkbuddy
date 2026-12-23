import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadConfig, parseArgs } from "./config.mjs";
import { SafeError } from "./safety.mjs";

const ref = "abcdefghijklmnopqrst";
const publicValues = {
  ACCEPTANCE_ENV: "dev",
  ACCEPTANCE_ALLOWED_PROJECT_REF: ref,
  ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co`,
  ACCEPTANCE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_test_only",
  ACCEPTANCE_API_URL: "http://127.0.0.1:3001",
};
const filePath = "apps/web/.env.local";
const syntheticFile = [
  `VITE_SUPABASE_URL="https://${ref}.supabase.co"`,
  'VITE_SUPABASE_ANON_KEY="sb_publishable_synthetic_file_only"',
  `VITE_SUPABASE_PROJECT_REF=${ref}`,
  "UNRELATED_VALUE=must_not_be_consumed",
].join("\n");

test("flags select behavior without taking credentials", () => {
  assert.deepEqual(parseArgs([]), { authOnly: false, existingAccounts: false });
  assert.deepEqual(
    parseArgs(["--auth-only", "--existing-accounts", "--web-env", filePath]),
    { authOnly: true, existingAccounts: true, webEnvPath: filePath },
  );
  for (const args of [
    ["--password=synthetic"],
    ["--web-env"],
    ["--web-env", "--auth-only"],
    ["--auth-only", "--auth-only"],
  ])
    assert.throws(() => parseArgs(args), SafeError);
});

test("process-only configuration never reads a file", async () => {
  const readText = mock.fn(() => assert.fail("No file read is permitted"));
  const config = await loadConfig(publicValues, {}, { readText });
  assert.equal(config.authMode, "provision");
  assert.equal(readText.mock.callCount(), 0);
});

test("the owner can select a mail domain only through process configuration", async () => {
  const options = { webEnvPath: filePath };
  const reader = {
    readText: async () =>
      syntheticFile + "\nACCEPTANCE_EMAIL_DOMAIN=ignored.test",
  };
  const config = await loadConfig(publicValues, options, reader);
  assert.equal(config.emailDomain, "example.com");
  const custom = await loadConfig(
    { ...publicValues, ACCEPTANCE_EMAIL_DOMAIN: "QA-Mail.example.test" },
    options,
    reader,
  );
  assert.equal(custom.emailDomain, "qa-mail.example.test");
});

test("invalid mail domains stop before signup and are never echoed", async () => {
  for (const domain of [
    "",
    "localhost",
    "a@b.test",
    "https://mail.test",
    "mail.test:25",
    "a..test",
    "-mail.test",
    "mail-.test",
    "127.0.0.1",
    "mail.test\n",
    "a".repeat(64) + ".test",
    "mail.".repeat(41) + "test",
  ]) {
    await assert.rejects(
      loadConfig({ ...publicValues, ACCEPTANCE_EMAIL_DOMAIN: domain }),
      { message: "Invalid ACCEPTANCE_EMAIL_DOMAIN. Use a bare mail domain." },
    );
  }
});

test("default mode does not read preset credentials or unrelated process values", async () => {
  const supplied = { ...publicValues };
  for (const name of [
    "TEST_USER_A_EMAIL",
    "TEST_USER_A_PASSWORD",
    "TEST_USER_B_EMAIL",
    "TEST_USER_B_PASSWORD",
    "UNRELATED_PRIVATE_VALUE",
  ])
    Object.defineProperty(supplied, name, {
      enumerable: true,
      get() {
        throw new Error("Unrelated credential value was accessed");
      },
    });
  const config = await loadConfig(supplied);
  assert.equal(config.authMode, "provision");
  assert.equal("passwordA" in config, false);
});

test("explicit mocked web file supplies only public configuration", async () => {
  const input = {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_API_URL: publicValues.ACCEPTANCE_API_URL,
  };
  const original = { ...input };
  const readText = mock.fn(async () => syntheticFile);
  const config = await loadConfig(
    input,
    { webEnvPath: filePath },
    { readText },
  );
  assert.equal(config.supabaseUrl, publicValues.ACCEPTANCE_SUPABASE_URL);
  assert.equal(config.allowedProjectRef, ref);
  assert.equal(config.anonKey, "sb_publishable_synthetic_file_only");
  assert.equal(config.UNRELATED_VALUE, undefined);
  assert.deepEqual(input, original);
  assert.deepEqual(readText.mock.calls[0].arguments, [
    resolve(filePath),
    "utf8",
  ]);
});

test("explicit process fields override mocked public file values", async () => {
  const config = await loadConfig(
    publicValues,
    { webEnvPath: filePath },
    { readText: async () => syntheticFile },
  );
  assert.equal(config.anonKey, publicValues.ACCEPTANCE_SUPABASE_ANON_KEY);
});

test("expected project reference is explicit, never inferred from the URL", async () => {
  const input = {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_API_URL: publicValues.ACCEPTANCE_API_URL,
  };
  await assert.rejects(
    loadConfig(
      input,
      { webEnvPath: filePath },
      {
        readText: async () =>
          syntheticFile.replace(`VITE_SUPABASE_PROJECT_REF=${ref}`, ""),
      },
    ),
    /Missing environment variable: ACCEPTANCE_ALLOWED_PROJECT_REF/,
  );
  await assert.rejects(
    loadConfig(
      input,
      { webEnvPath: filePath },
      {
        readText: async () =>
          syntheticFile.replace(ref, "differentprojectrefxx"),
      },
    ),
    SafeError,
  );
});

test("production refusal precedes even a mocked file read", async () => {
  const readText = mock.fn();
  for (const input of [
    { ...publicValues, NODE_ENV: "production" },
    { ...publicValues, ACCEPTANCE_ENV: "production" },
    { ...publicValues, ACCEPTANCE_ENV: undefined },
  ])
    await assert.rejects(
      loadConfig(input, { webEnvPath: filePath }, { readText }),
      SafeError,
    );
  assert.equal(readText.mock.callCount(), 0);
});

test("non-web paths are rejected before reading their contents", async () => {
  const readText = mock.fn();
  for (const webEnvPath of [
    "apps/academic-api/.env",
    "secrets.txt",
    "web/credentials.txt",
  ])
    await assert.rejects(
      loadConfig(publicValues, { webEnvPath }, { readText }),
      SafeError,
    );
  assert.equal(readText.mock.callCount(), 0);
});

test("read failures omit file contents, paths and original errors", async () => {
  const secret = "synthetic-private-error";
  await assert.rejects(
    loadConfig(
      publicValues,
      { webEnvPath: filePath },
      {
        readText: async () => {
          throw new Error(secret);
        },
      },
    ),
    (error) =>
      error instanceof SafeError &&
      !error.message.includes(secret) &&
      !error.message.includes(filePath),
  );
});

test("conflicting file references are rejected instead of guessed", async () => {
  const input = {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_API_URL: publicValues.ACCEPTANCE_API_URL,
  };
  await assert.rejects(
    loadConfig(
      input,
      { webEnvPath: filePath },
      {
        readText: async () =>
          syntheticFile +
          "\nACCEPTANCE_ALLOWED_PROJECT_REF=differentprojectrefxx",
      },
    ),
    /conflicting project references/,
  );
});

test("file credentials and dev selectors cannot silently override process controls", async () => {
  const config = await loadConfig(
    publicValues,
    { webEnvPath: filePath },
    {
      readText: async () =>
        syntheticFile +
        "\nACCEPTANCE_ENV=dev\nTEST_USER_A_PASSWORD=ignored_synthetic",
    },
  );
  assert.equal(config.authMode, "provision");
  assert.equal("passwordA" in config, false);
  const withoutDev = { ...publicValues };
  delete withoutDev.ACCEPTANCE_ENV;
  await assert.rejects(
    loadConfig(
      withoutDev,
      { webEnvPath: filePath },
      { readText: async () => syntheticFile + "\nACCEPTANCE_ENV=dev" },
    ),
    SafeError,
  );
});
