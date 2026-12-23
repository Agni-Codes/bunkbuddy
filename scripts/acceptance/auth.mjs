import { randomBytes } from "node:crypto";
import { URLSearchParams } from "node:url";
import { SafeError } from "./safety.mjs";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const providerActions = Object.freeze({
  signup_disabled: "enable Allow new users to sign up",
  confirmation_required: "check Confirm email (dev: off)",
  email_provider_disabled: "enable the Email provider",
  email_not_confirmed: "check Confirm email (dev: off)",
  over_request_rate_limit: "check the Auth signup/sign-in rate limit",
  over_email_send_rate_limit: "check the Auth email-send rate limit",
  rate_limited: "check the Auth signup/sign-in rate limit",
  email_address_invalid: "use an address on a real mail domain",
  email_address_not_authorized: "check the email recipient allowlist",
  captcha_failed: "check CAPTCHA protection",
  weak_password: "check the password policy",
  validation_failed: "check the signup email and password requirements",
  user_already_exists: "check Auth users for this run prefix",
  invalid_api_key: "check the dev project's public API key",
  invalid_credentials: "check existing-account password provisioning",
  user_banned: "check test-account access restrictions",
  42501: "check profile read permissions",
});
const actions = Object.freeze({
  ...providerActions,
  malformed_response: "check Auth endpoint configuration",
  account_identity_mismatch: "check Auth endpoint configuration",
  profile_missing: "check the profile-creation trigger",
  transport_error: "check Supabase endpoint connectivity",
  other: "check dev project Auth configuration",
});

/** Messages contain only fixed labels, numeric status and allowlisted categories. */
export class AuthFailure extends SafeError {
  constructor(label, stage, status, code, hasErrorCode = false) {
    const safeLabel = label === "B" ? "B" : "A";
    const safeStage = ["signup", "password", "profile"].includes(stage)
      ? stage
      : "password";
    const safeCode =
      typeof code === "string" && Object.hasOwn(actions, code) ? code : "other";
    const safeStatus =
      Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0;
    const detail =
      safeCode === "other"
        ? `; parsable error_code: ${hasErrorCode ? "yes" : "no"}`
        : "";
    let action = actions[safeCode];
    if (safeCode === "other") {
      if (safeStatus === 429) action = actions.rate_limited;
      else if (safeStage === "profile") action = actions[42501];
    }
    super(
      `Account ${safeLabel} ${safeStage}: HTTP ${safeStatus}; code ${safeCode}${detail}; ${action}.`,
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

function responseFailure(label, stage, result, successFallback) {
  // The numeric HTTP code can coexist with a more specific Auth error_code.
  const data = result.bodyError ? null : result.data;
  const field = data?.error_code;
  const code = [field, data?.code].find(
    (value) =>
      typeof value === "string" && Object.hasOwn(providerActions, value),
  );
  return new AuthFailure(
    label,
    stage,
    result.status,
    code ?? (result.ok ? successFallback : "other"),
    typeof field === "string" && field.trim().length > 0,
  );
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
    throw responseFailure(
      label,
      "signup",
      result,
      id && !result.bodyError ? "confirmation_required" : "malformed_response",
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
    throw responseFailure(label, "password", result, "malformed_response");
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
    throw responseFailure(label, "profile", result, "profile_missing");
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
  for (const label of ctx.config.accountAOnly ? ["A"] : ["A", "B"]) {
    const credentials =
      mode === "provision"
        ? {
            email: `${ctx.prefix}-${label.toLowerCase()}@${ctx.config.emailDomain}`,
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
  if (!ctx.config.accountAOnly && ctx.users.A.id === ctx.users.B.id)
    throw new SafeError("Acceptance accounts must be different users.");
}
