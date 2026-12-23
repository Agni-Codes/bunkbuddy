import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { runAcceptance } from "./run.mjs";
import { parseArgs } from "./config.mjs";
import { SafeError } from "./safety.mjs";
const { Response } = globalThis;

const ids = {
  A: "00000000-0000-4000-8000-000000000001",
  B: "00000000-0000-4000-8000-000000000002",
};
function environment(overrides = {}) {
  const ref = "abcdefghijklmnopqrst";
  return {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_ALLOWED_PROJECT_REF: ref,
    ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co`,
    ACCEPTANCE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_test_only",
    ...overrides,
  };
}

function backend(behavior = {}) {
  const state = {
    calls: [],
    credentials: [],
    tokens: [],
    closed: [],
    signup: 0,
  };
  const fetchImpl = async (url, options) => {
    state.calls.push({ path: url.pathname, method: options.method });
    if (url.pathname === "/auth/v1/signup") {
      const credentials = JSON.parse(options.body);
      state.credentials.push(credentials);
      const label = ++state.signup === 1 ? "A" : "B";
      if (behavior.signup && (behavior.account ?? "A") === label)
        return behavior.signup(label);
      const token = "synthetic-signup-session-" + label;
      state.tokens.push(token);
      return Response.json({
        access_token: token,
        refresh_token: "synthetic-refresh-" + label,
        expires_in: 3600,
        user: { id: ids[label] },
      });
    }
    if (url.pathname === "/auth/v1/token") {
      const credentials = JSON.parse(options.body);
      const signup = state.credentials.findIndex(
        (entry) => entry.email === credentials.email,
      );
      assert.ok(
        signup >= 0,
        "Password proof must belong to a signup from this run",
      );
      assert.equal(
        credentials.password === state.credentials[signup].password,
        true,
      );
      const label = signup === 0 ? "A" : "B";
      const token = "synthetic-password-session-" + label;
      state.tokens.push(token);
      return Response.json({
        access_token: token,
        refresh_token: "synthetic-signin-refresh-" + label,
        expires_in: 3600,
        user: { id: ids[label] },
      });
    }
    if (url.pathname === "/rest/v1/profiles") {
      const label =
        options.headers.get("Authorization") ===
        "Bearer synthetic-password-session-A"
          ? "A"
          : "B";
      assert.equal(url.searchParams.get("select"), "id");
      assert.equal(url.searchParams.get("id"), "eq." + ids[label]);
      return Response.json([{ id: ids[label] }]);
    }
    if (url.pathname === "/auth/v1/logout") {
      state.closed.push(options.headers.get("Authorization").slice(7));
      return new Response(null, { status: 204 });
    }
    assert.fail("Auth-only must not call API or fixture endpoints");
  };
  return { state, fetchImpl };
}

function noFixtureSteps() {
  return Object.fromEntries(
    [
      "prepareCoverage",
      "runCoverage",
      "inspectCoverage",
      "cleanupCoverage",
      "retainedCoverage",
    ].map((name) => [
      name,
      () => assert.fail("Auth-only called a fixture step"),
    ]),
  );
}

function noSecrets(output, state) {
  const text = output.join("\n");
  for (const value of state.credentials
    .flatMap((item) => [item.email, item.password])
    .concat(state.tokens))
    assert.ok(!text.includes(value), "Generated credential/session leaked");
  assert.equal(text.includes("@example.com"), false);
  assert.equal(text.includes("sb_publishable_synthetic_test_only"), false);
}

test("default auth-only provisions both, proves fresh sign-in/profile, retains accounts and closes all sessions", async () => {
  const { state, fetchImpl } = backend();
  const output = [];
  const result = await runAcceptance(environment(), {
    authOnly: true,
    fetchImpl,
    write: (line) => output.push(line),
    coverageSteps: noFixtureSteps(),
  });
  assert.equal(result.pass, true, output.join("\n"));
  assert.equal(result.authOnly, true);
  assert.equal(result.retainedAccounts, 2);
  assert.equal(state.signup, 2);
  assert.equal(state.closed.length, 4);
  assert.equal(new Set(state.closed).size, 4);
  for (const label of ["A", "B"])
    assert.ok(
      output.some((line) => line.startsWith("PASS | Auth account " + label)),
    );
  assert.ok(
    output.includes(
      "throwaway accounts retained by design: 2, run prefix " + result.prefix,
    ),
  );
  for (const account of state.credentials) {
    assert.ok(account.password.length >= 32);
    assert.ok(account.email.startsWith(result.prefix + "-"));
    assert.ok(account.email.endsWith("@example.com"));
    assert.ok(account.email.split("@")[0].length <= 64);
  }
  assert.notEqual(
    state.credentials[0].password === state.credentials[1].password,
    true,
  );
  noSecrets(output, state);
});

for (const [name, response, expectedCount, expectedCode] of [
  [
    "confirmation required",
    () => Response.json({ id: ids.A }),
    1,
    "confirmation_required",
  ],
  [
    "signup disabled",
    () =>
      Response.json(
        { code: "signup_disabled", message: "untrusted raw detail" },
        { status: 422 },
      ),
    0,
    "signup_disabled",
  ],
  [
    "rate limited",
    () => Response.json({ code: "over_request_rate_limit" }, { status: 429 }),
    0,
    "over_request_rate_limit",
  ],
  [
    "malformed success",
    () =>
      new Response("not JSON", {
        headers: { "Content-Type": "application/json" },
      }),
    0,
    "malformed_response",
  ],
])
  test(`auth-only ${name} stops before the next account and every fixture step`, async () => {
    const { state, fetchImpl } = backend({ signup: response });
    const output = [];
    const result = await runAcceptance(environment(), {
      authOnly: true,
      fetchImpl,
      write: (line) => output.push(line),
      coverageSteps: noFixtureSteps(),
    });
    assert.equal(result.pass, false);
    assert.equal(result.retainedAccounts, expectedCount);
    assert.equal(state.signup, 1);
    assert.ok(
      output.some(
        (line) =>
          line.includes("Account A signup: HTTP") &&
          line.includes("code " + expectedCode),
      ),
    );
    assert.ok(!output.join("\n").includes("untrusted raw detail"));
    noSecrets(output, state);
  });

test("account A diagnostic stops after one successful signup and closes both sessions", async () => {
  const { state, fetchImpl } = backend();
  const output = [];
  const result = await runAcceptance(
    environment({ ACCEPTANCE_EMAIL_DOMAIN: "Mail.example.test" }),
    {
      ...parseArgs(["--auth-only", "--account-a-only"]),
      fetchImpl,
      write: (line) => output.push(line),
      coverageSteps: noFixtureSteps(),
    },
  );
  assert.equal(result.pass, true);
  assert.equal(result.retainedAccounts, 1);
  assert.equal(state.signup, 1);
  assert.ok(
    state.credentials[0].email === result.prefix + "-a@mail.example.test",
  );
  assert.deepEqual(
    state.calls.map((call) => call.path),
    [
      "/auth/v1/signup",
      "/auth/v1/token",
      "/rest/v1/profiles",
      "/auth/v1/logout",
      "/auth/v1/logout",
    ],
  );
  assert.equal(new Set(state.closed).size, 2);
  assert.ok(!output.join("\n").includes("mail.example.test"));
  noSecrets(output, state);
});

test("the one-signup limit cannot be used to bypass two-account acceptance", async () => {
  const fetchImpl = mock.fn();
  for (const args of [
    ["--account-a-only"],
    ["--auth-only", "--existing-accounts", "--account-a-only"],
  ]) {
    await assert.rejects(
      runAcceptance(
        environment({ ACCEPTANCE_API_URL: "http://localhost:3001" }),
        { ...parseArgs(args), fetchImpl },
      ),
      /requires --auth-only with provisioning/,
    );
  }
  assert.equal(fetchImpl.mock.callCount(), 0);
});

for (const [name, field, parsable] of [
  ["unrecognized string", "private-provider-diagnostic", "yes"],
  ["prototype key", "__proto__", "yes"],
  ["internal category", "transport_error", "yes"],
  ["missing field", undefined, "no"],
  ["empty string", "  ", "no"],
  ["number", 400, "no"],
  ["array", ["weak_password"], "no"],
  ["object", { code: "signup_disabled" }, "no"],
  ["invalid JSON", null, "no"],
])
  test(`unknown signup error with ${name} only reveals parsability`, async () => {
    const { state, fetchImpl } = backend({
      signup: () =>
        new Response(
          field === null
            ? "{private-provider-diagnostic"
            : JSON.stringify({
                code: 400,
                error_code: field,
                message: "private-provider-diagnostic",
              }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
    });
    const output = [];
    const result = await runAcceptance(environment(), {
      ...parseArgs(["--auth-only", "--account-a-only"]),
      fetchImpl,
      write: (line) => output.push(line),
      coverageSteps: noFixtureSteps(),
    });
    assert.equal(result.pass, false);
    assert.equal(state.calls.length, 1);
    assert.equal(state.signup, 1);
    assert.deepEqual(
      output.filter((line) => line.startsWith("FAIL | ")),
      [
        `FAIL | Acceptance setup or fixture preparation | Account A signup: HTTP 400; code other; parsable error_code: ${parsable}; check dev project Auth configuration.`,
      ],
    );
    assert.ok(!output.join("\n").includes("private-provider-diagnostic"));
    noSecrets(output, state);
  });

test("partial B confirmation failure retains both accounts but closes A signup/password sessions", async () => {
  const { state, fetchImpl } = backend({
    account: "B",
    signup: () => Response.json({ user: { id: ids.B } }),
  });
  const output = [];
  const result = await runAcceptance(environment(), {
    authOnly: true,
    fetchImpl,
    write: (line) => output.push(line),
    coverageSteps: noFixtureSteps(),
  });
  assert.equal(result.pass, false);
  assert.equal(result.retainedAccounts, 2);
  assert.equal(state.closed.length, 2);
  assert.ok(
    output.some((line) =>
      line.includes("Account B signup: HTTP 200; code confirmation_required"),
    ),
  );
  assert.ok(
    output.includes(
      "throwaway accounts retained by design: 2, run prefix " + result.prefix,
    ),
  );
  noSecrets(output, state);
});

test("guard refuses a mismatched project before mocked network access or file reads", async () => {
  const fetchImpl = mock.fn();
  const readText = mock.fn();
  await assert.rejects(
    runAcceptance(
      environment({ ACCEPTANCE_ALLOWED_PROJECT_REF: "differentprojectrefxx" }),
      { authOnly: true, fetchImpl, readText },
    ),
    SafeError,
  );
  assert.equal(fetchImpl.mock.callCount(), 0);
  assert.equal(readText.mock.callCount(), 0);
});

test("auth-only loads injected public web fields without a real file or any private values", async () => {
  const { state, fetchImpl } = backend();
  const supplied = environment();
  const output = [];
  const readText = mock.fn(async () =>
    [
      "VITE_SUPABASE_URL=" + supplied.ACCEPTANCE_SUPABASE_URL,
      "VITE_SUPABASE_ANON_KEY=" + supplied.ACCEPTANCE_SUPABASE_ANON_KEY,
      "VITE_SUPABASE_PROJECT_REF=" + supplied.ACCEPTANCE_ALLOWED_PROJECT_REF,
    ].join("\n"),
  );
  const result = await runAcceptance(
    { ACCEPTANCE_ENV: "dev" },
    {
      authOnly: true,
      webEnvPath: "apps/web/.env.local",
      readText,
      fetchImpl,
      write: (line) => output.push(line),
      coverageSteps: noFixtureSteps(),
    },
  );
  assert.equal(result.pass, true);
  assert.equal(readText.mock.callCount(), 1);
  noSecrets(output, state);
});
