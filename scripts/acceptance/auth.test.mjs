import { test } from "node:test";
import assert from "node:assert/strict";
import { URLSearchParams } from "node:url";
import { authenticateAccounts, AuthFailure } from "./auth.mjs";

const ids = {
  A: "00000000-0000-4000-8000-000000000001",
  B: "00000000-0000-4000-8000-000000000002",
};
const response = (data, status = 200, extras = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  data,
  ...extras,
});
const token = (label, stage) => `synthetic-${stage}-${label.toLowerCase()}`;
function fixture(overrides = {}) {
  const calls = [],
    output = [],
    sensitive = [],
    verified = [];
  const ctx = {
    prefix: "acceptance-00000000-0000-4000-8000-000000000003",
    config: {
      authMode: "provision",
      authOnly: false,
      emailDomain: "example.com",
    },
    users: {},
    authSessions: [],
    provisionedAccounts: [],
    addSensitive(...values) {
      sensitive.push(...values.filter(Boolean));
    },
    write(line) {
      output.push(line);
    },
    recordAuthResult(label) {
      verified.push(label);
    },
    async request(base, path, options) {
      calls.push({ base, path, options });
      const label = path.startsWith("/rest/")
        ? options.user
        : options.body.email.endsWith("-b@example.com") ||
            options.body.email === "synthetic-existing-b@example.invalid"
          ? "B"
          : "A";
      if (overrides.respond) {
        const custom = await overrides.respond({
          base,
          path,
          options,
          label,
          ctx,
        });
        if (custom !== undefined) return custom;
      }
      if (path === "/auth/v1/signup")
        return response({
          user: { id: ids[label] },
          access_token: token(label, "signup"),
          refresh_token: token(label, "refresh"),
        });
      if (path === "/auth/v1/token?grant_type=password")
        return response({
          user: { id: ids[label] },
          access_token: token(label, "password"),
          refresh_token: token(label, "refresh"),
        });
      if (path.startsWith("/rest/v1/profiles?"))
        return response([{ id: ids[label] }]);
      assert.fail("Unexpected mocked Auth route");
    },
  };
  return { ctx, calls, output, sensitive, verified };
}

test("default provisioning uses reserved unique emails, memory-only random passwords and both sessions", async () => {
  const { ctx, calls, output, sensitive, verified } = fixture();
  await authenticateAccounts(ctx);
  const signups = calls.filter((call) => call.path === "/auth/v1/signup");
  assert.equal(signups.length, 2);
  assert.equal(ctx.provisionedAccounts.length, 2);
  assert.equal(ctx.authSessions.length, 4);
  assert.equal(ctx.provisioningUncertain, false);
  assert.ok(calls.every((call) => call.base === "supabase"));
  assert.ok(signups.every((call) => call.options.user === null));
  const passwords = signups.map((call) => call.options.body.password);
  assert.ok(passwords.every((password) => password.length >= 32));
  assert.ok(passwords.every((password) => /^[a-zA-Z0-9!_-]+$/.test(password)));
  assert.ok(passwords[0] !== passwords[1]);
  assert.ok(signups[0].options.body.email.startsWith(ctx.prefix + "-a@"));
  assert.ok(signups[1].options.body.email.startsWith(ctx.prefix + "-b@"));
  assert.ok(
    signups.every(
      (call) =>
        call.options.body.email.endsWith("@example.com") &&
        call.options.body.email.split("@")[0].length <= 64,
    ),
  );
  const profiles = calls.filter((call) =>
    call.path.startsWith("/rest/v1/profiles?"),
  );
  assert.equal(profiles.length, 2);
  for (const [i, label] of ["A", "B"].entries()) {
    const query = new URLSearchParams(profiles[i].path.split("?")[1]);
    assert.equal(query.get("id"), "eq." + ids[label]);
    assert.equal(query.get("select"), "id");
    assert.equal(profiles[i].options.user, label);
    assert.equal(ctx.users[label].token, token(label, "password"));
  }
  assert.ok(output[0].startsWith("PASS | Auth account A"));
  assert.ok(output[1].startsWith("PASS | Auth account B"));
  assert.deepEqual(verified, ["A", "B"]);
  for (const secret of sensitive)
    assert.equal(
      output.join("\n").includes(secret),
      false,
      "Auth output exposed a secret",
    );
});

test("auth-only provisioning proves both password grants and profiles without fixture routes", async () => {
  const { ctx, calls } = fixture();
  ctx.config.authOnly = true;
  await authenticateAccounts(ctx);
  assert.equal(calls.length, 6);
  assert.ok(
    calls.every(
      (call) =>
        call.path.startsWith("/auth/") ||
        call.path.startsWith("/rest/v1/profiles?"),
    ),
  );
});

for (const shape of ["raw-user", "wrapped-user"])
  test(`confirmation-required ${shape} stops before password login, B signup and profiles`, async () => {
    const { ctx, calls, output } = fixture({
      respond: ({ path }) =>
        path === "/auth/v1/signup"
          ? response(
              shape === "raw-user" ? { id: ids.A } : { user: { id: ids.A } },
            )
          : undefined,
    });
    await assert.rejects(
      authenticateAccounts(ctx),
      (error) =>
        error instanceof AuthFailure &&
        error.account === "A" &&
        error.status === 200 &&
        error.code === "confirmation_required" &&
        error.message.includes("Confirm email"),
    );
    assert.equal(calls.length, 1);
    assert.equal(ctx.provisionedAccounts.length, 1);
    assert.equal(ctx.authSessions.length, 0);
    assert.deepEqual(output, []);
  });

for (const [code, status, expectedSetting] of [
  ["signup_disabled", 422, "Allow new users to sign up"],
  ["email_provider_disabled", 400, "enable the Email provider"],
  ["over_request_rate_limit", 429, "rate limit"],
  ["over_email_send_rate_limit", 429, "email-send rate limit"],
  ["email_address_invalid", 400, "use an address on a real mail domain"],
  ["email_address_not_authorized", 403, "email recipient allowlist"],
  ["captcha_failed", 400, "CAPTCHA protection"],
  ["weak_password", 422, "password policy"],
  ["validation_failed", 400, "signup email and password requirements"],
  ["user_already_exists", 422, "Auth users for this run prefix"],
  ["email_not_confirmed", 400, "Confirm email"],
  ["invalid_api_key", 401, "dev project's public API key"],
])
  for (const fields of [{ code: status, error_code: code }, { code }])
    test(`signup rejection ${code} in ${fields.error_code ? "error_code" : "code"} exposes only a fixed account/status/category/check`, async () => {
      const { ctx, calls, sensitive } = fixture({
        respond: ({ path, options }) =>
          path === "/auth/v1/signup"
            ? response(
                {
                  ...fields,
                  msg: options.body.email + " " + options.body.password,
                },
                status,
              )
            : undefined,
      });
      await assert.rejects(authenticateAccounts(ctx), (error) => {
        assert.ok(error instanceof AuthFailure);
        assert.equal(error.account, "A");
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        assert.ok(error.message.includes(expectedSetting));
        for (const secret of sensitive)
          assert.equal(
            error.message.includes(secret),
            false,
            "Auth error exposed a secret",
          );
        return true;
      });
      assert.equal(calls.length, 1);
      assert.equal(ctx.provisionedAccounts.length, 0);
    });

test("unknown HTTP 429 errors keep the rate-limit advice without echoing the code", async () => {
  const { ctx, sensitive } = fixture({
    respond: ({ options }) =>
      response(
        { code: options.body.password, message: options.body.email },
        429,
      ),
  });
  await assert.rejects(authenticateAccounts(ctx), (error) => {
    assert.equal(error.code, "other");
    assert.match(
      error.message,
      /parsable error_code: no; check the Auth signup\/sign-in rate limit/,
    );
    for (const secret of sensitive)
      assert.equal(
        error.message.includes(secret),
        false,
        "Unknown Auth code exposed a secret",
      );
    return true;
  });
});

test("specific error_code wins over a conflicting string code", async () => {
  const { ctx } = fixture({
    respond: () =>
      response(
        { code: "validation_failed", error_code: "email_address_invalid" },
        400,
      ),
  });
  await assert.rejects(authenticateAccounts(ctx), {
    code: "email_address_invalid",
  });
});

test("password errors use the same allowlist and stop before profile access", async () => {
  const { ctx, calls } = fixture({
    respond: ({ path }) =>
      path.startsWith("/auth/v1/token")
        ? response({ code: 400, error_code: "email_not_confirmed" }, 400)
        : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    stage: "password",
    code: "email_not_confirmed",
  });
  assert.equal(calls.length, 2);
});

for (const extras of [{ bodyError: true }, {}])
  test(`malformed signup response stops without claiming both accounts exist ${Object.keys(extras).length}`, async () => {
    const { ctx, calls } = fixture({
      respond: ({ path }) =>
        path === "/auth/v1/signup" ? response(null, 200, extras) : undefined,
    });
    await assert.rejects(authenticateAccounts(ctx), {
      code: "malformed_response",
      account: "A",
      status: 200,
    });
    assert.equal(ctx.provisioningUncertain, true);
    assert.equal(ctx.provisionedAccounts.length, 0);
    assert.equal(calls.length, 1);
  });

test("lost signup response is uncertain and never leaks raw transport errors", async () => {
  const { ctx, sensitive } = fixture({
    respond: ({ options }) => {
      throw new Error(options.body.password + " " + options.body.email);
    },
  });
  await assert.rejects(authenticateAccounts(ctx), (error) => {
    assert.equal(error.code, "transport_error");
    assert.equal(error.status, 0);
    for (const secret of sensitive)
      assert.equal(
        error.message.includes(secret),
        false,
        "Transport failure exposed a secret",
      );
    return true;
  });
  assert.equal(ctx.provisioningUncertain, true);
});

test("issued signup tokens are recorded before malformed identity rejection", async () => {
  const { ctx } = fixture({
    respond: ({ path }) =>
      path === "/auth/v1/signup"
        ? response({
            user: { id: "not-a-uuid" },
            access_token: token("A", "signup"),
          })
        : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    code: "malformed_response",
  });
  assert.equal(ctx.authSessions.length, 1);
});

test("nested signup sessions are accepted and tracked", async () => {
  const { ctx } = fixture({
    respond: ({ path, label }) =>
      path === "/auth/v1/signup"
        ? response({
            session: {
              user: { id: ids[label] },
              access_token: token(label, "signup"),
            },
          })
        : undefined,
  });
  await authenticateAccounts(ctx);
  assert.equal(ctx.authSessions.length, 4);
});

test("B signup failure preserves A sessions for cleanup and never creates fixtures", async () => {
  const { ctx, calls } = fixture({
    respond: ({ path, label }) =>
      path === "/auth/v1/signup" && label === "B"
        ? response({ code: "signup_disabled" }, 422)
        : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    account: "B",
    code: "signup_disabled",
  });
  assert.equal(ctx.provisionedAccounts.length, 1);
  assert.equal(ctx.authSessions.length, 2);
  assert.ok(
    calls.every(
      (call) =>
        call.path.startsWith("/auth/") ||
        call.path.startsWith("/rest/v1/profiles?"),
    ),
  );
});

test("password sign-in must return the signup identity before profile access", async () => {
  const { ctx, calls } = fixture({
    respond: ({ path }) =>
      path.startsWith("/auth/v1/token")
        ? response({
            user: { id: ids.B },
            access_token: token("B", "password"),
          })
        : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    account: "A",
    code: "account_identity_mismatch",
  });
  assert.equal(ctx.authSessions.length, 2);
  assert.equal(
    calls.filter((call) => call.path.startsWith("/rest/")).length,
    0,
  );
});

test("duplicate A/B identities stop before B can read A's profile", async () => {
  const { ctx, calls } = fixture({
    respond: ({ path, label }) =>
      path.startsWith("/auth/") && label === "B"
        ? response({
            user: { id: ids.A },
            access_token: token(
              "B",
              path === "/auth/v1/signup" ? "signup" : "password",
            ),
          })
        : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    account: "B",
    code: "account_identity_mismatch",
  });
  assert.equal(
    calls.filter((call) => call.path.startsWith("/rest/")).length,
    1,
  );
});

test("profile read requires exactly the signed-in account's ID and no fixture writes", async () => {
  const { ctx, calls } = fixture({
    respond: ({ path }) =>
      path.startsWith("/rest/") ? response([{ id: ids.B }]) : undefined,
  });
  await assert.rejects(authenticateAccounts(ctx), {
    account: "A",
    stage: "profile",
    code: "profile_missing",
  });
  assert.equal(
    calls.filter(
      (call) => call.path.startsWith("/rest/") && call.options.method,
    ).length,
    0,
  );
});

test("existing-account override uses only password grants and own profile reads", async () => {
  const { ctx, calls } = fixture();
  ctx.config = {
    authMode: "existing",
    emailA: "synthetic-existing-a@example.invalid",
    emailB: "synthetic-existing-b@example.invalid",
    passwordA: "synthetic-existing-password-a",
    passwordB: "synthetic-existing-password-b",
  };
  await authenticateAccounts(ctx);
  assert.equal(
    calls.filter((call) => call.path === "/auth/v1/signup").length,
    0,
  );
  assert.equal(calls.length, 4);
  assert.equal(ctx.provisionedAccounts.length, 0);
  assert.equal(ctx.authSessions.length, 2);
});
