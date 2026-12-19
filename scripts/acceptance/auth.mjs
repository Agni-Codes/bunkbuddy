import { randomBytes } from "node:crypto";
import { URLSearchParams } from "node:url";
import { SafeError } from "./safety.mjs";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const checks = Object.freeze({
  signup_disabled: "Allow new users to sign up",
  email_provider_disabled: "Email provider enabled",
  confirmation_required: "Confirm email (dev: off)",
  email_not_confirmed: "Confirm email (dev: off)",
  over_request_rate_limit: "Auth signup/sign-in rate limit",
  over_email_send_rate_limit: "Auth email-send rate limit",
  rate_limited: "Auth signup/sign-in rate limit",
  email_address_invalid: "Email provider address policy",
  email_address_not_authorized: "Email provider address policy",
  captcha_failed: "CAPTCHA protection",
  weak_password: "Password requirements",
  invalid_credentials: "Existing-account password provisioning",
  user_banned: "Test-account access restriction",
  malformed_response: "Auth endpoint configuration",
  account_identity_mismatch: "Auth endpoint configuration",
  profile_missing: "Auth profile-creation trigger",
  profile_unavailable: "Profile read permissions",
  42501: "Profile read permissions",
  transport_error: "Supabase endpoint connectivity",
  unclassified: "Dev project Auth configuration",
});

/** Messages contain only fixed labels, numeric status and allowlisted categories. */
export class AuthFailure extends SafeError {
  constructor(label, stage, status, code) {
    const safeLabel = label === "B" ? "B" : "A";
    const safeStage = ["signup", "password", "profile"].includes(stage)
      ? stage
      : "password";
    const safeCode = Object.hasOwn(checks, code) ? code : "unclassified";
    const safeStatus =
      Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0;
    super(
      `Account ${safeLabel} ${safeStage}: HTTP ${safeStatus}; code ${safeCode}; check ${checks[safeCode]}.`,
    );
    this.account = safeLabel;
    this.stage = safeStage;
    this.status = safeStatus;
    this.code = safeCode;
  }
}

function userId(data) {
  const id = data?.session?.user?.id ?? data?.user?.id ?? data?.id;
  return typeof id === "string" && uuid.test(id) ? id.toLowerCase() : null;
}

function session(data) {
  const value = data?.session ?? data;
  const id = userId(data);
  return id &&
    typeof value?.access_token === "string" &&
    value.access_token.length
    ? { id, token: value.access_token }
    : null;
}

function errorCode(result, fallback) {
  const code = result.data?.code ?? result.data?.error_code;
  if (typeof code === "string" && Object.hasOwn(checks, code)) return code;
  if (result.status === 429) return "rate_limited";
  return fallback;
}

function rememberSession(ctx, label, data) {
  const value = data?.session ?? data;
  const token = value?.access_token;
  if (typeof token === "string" && token.length) {
    ctx.addSensitive(
      token,
      typeof value.refresh_token === "string" ? value.refresh_token : undefined,
    );
    if (!ctx.authSessions.some((entry) => entry.token === token))
      ctx.authSessions.push({ label, token });
  }
}

async function request(ctx, label, stage, path, options) {
  try {
    return await ctx.request("supabase", path, options);
  } catch {
    if (stage === "signup") ctx.provisioningUncertain = true;
    throw new AuthFailure(label, stage, 0, "transport_error");
  }
}

async function provision(ctx, label, credentials) {
  const result = await request(ctx, label, "signup", "/auth/v1/signup", {
    user: null,
    method: "POST",
    body: credentials,
  });
  rememberSession(ctx, label, result.data);
  const id = userId(result.data);
  if (result.ok && id) {
    if (!ctx.provisionedAccounts.some((entry) => entry.id === id))
      ctx.provisionedAccounts.push({ label, id });
  } else if (result.ok || result.status >= 500 || result.bodyError)
    ctx.provisioningUncertain = true;
  const signedUp = session(result.data);
  if (!result.ok || result.bodyError || !signedUp) {
    const fallback =
      result.ok && id && !result.bodyError
        ? "confirmation_required"
        : result.ok || result.bodyError
          ? "malformed_response"
          : "unclassified";
    throw new AuthFailure(
      label,
      "signup",
      result.status,
      errorCode(result, fallback),
    );
  }
  return signedUp;
}

async function signIn(ctx, label, credentials, expectedId) {
  const result = await request(
    ctx,
    label,
    "password",
    "/auth/v1/token?grant_type=password",
    {
      user: null,
      method: "POST",
      body: credentials,
    },
  );
  rememberSession(ctx, label, result.data);
  const signedIn = session(result.data);
  if (!result.ok || result.bodyError || !signedIn)
    throw new AuthFailure(
      label,
      "password",
      result.status,
      errorCode(result, result.ok ? "malformed_response" : "unclassified"),
    );
  if (
    (expectedId && signedIn.id !== expectedId) ||
    Object.entries(ctx.users).some(
      ([other, user]) => other !== label && user.id === signedIn.id,
    )
  )
    throw new AuthFailure(
      label,
      "password",
      result.status,
      "account_identity_mismatch",
    );
  ctx.users[label] = signedIn;
}

async function ownProfile(ctx, label) {
  const id = ctx.users[label].id;
  const result = await request(
    ctx,
    label,
    "profile",
    "/rest/v1/profiles?" +
      new URLSearchParams({
        id: "eq." + id,
        select: "id",
      }),
    { user: label },
  );
  const valid =
    result.ok &&
    !result.bodyError &&
    Array.isArray(result.data) &&
    result.data.length === 1 &&
    result.data[0]?.id === id;
  if (!valid)
    throw new AuthFailure(
      label,
      "profile",
      result.status,
      errorCode(result, result.ok ? "profile_missing" : "profile_unavailable"),
    );
}

/** No environment/file access. Credentials exist only during this call and redaction. */
export async function authenticateAccounts(ctx) {
  const mode = ctx.config.authMode ?? "provision";
  if (!["provision", "existing"].includes(mode))
    throw new SafeError("Unsupported acceptance account mode.");
  if (
    mode === "existing" &&
    ["emailA", "emailB", "passwordA", "passwordB"].some(
      (key) => typeof ctx.config[key] !== "string" || !ctx.config[key].trim(),
    )
  )
    throw new SafeError("Existing-account mode needs both dedicated accounts.");
  if (
    !/^acceptance-[a-zA-Z0-9-]+$/.test(ctx.prefix) ||
    ctx.prefix.length + 2 > 64
  )
    throw new SafeError("Invalid throwaway-account run prefix.");
  ctx.authSessions ??= [];
  ctx.provisionedAccounts ??= [];
  ctx.provisioningUncertain ??= false;
  for (const label of ["A", "B"]) {
    const credentials =
      mode === "provision"
        ? {
            email: `${ctx.prefix}-${label.toLowerCase()}@example.com`,
            password: "aA1!" + randomBytes(32).toString("base64url"),
          }
        : {
            email: ctx.config["email" + label],
            password: ctx.config["password" + label],
          };
    ctx.addSensitive(credentials.email, credentials.password);
    const signedUp =
      mode === "provision" ? await provision(ctx, label, credentials) : null;
    await signIn(ctx, label, credentials, signedUp?.id);
    await ownProfile(ctx, label);
    ctx.recordAuthResult?.(label);
    ctx.write(
      `PASS | Auth account ${label} | Password sign-in and own profile read verified.`,
    );
  }
  if (ctx.users.A.id === ctx.users.B.id)
    throw new SafeError("Acceptance accounts must be different users.");
}
