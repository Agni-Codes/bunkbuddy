import { Buffer } from "node:buffer";
import { URL } from "node:url";

export class SafeError extends Error {}
export class Inconclusive extends SafeError {}

function required(env, name) {
  const value = env[name];
  if (typeof value !== "string" || !value.trim())
    throw new SafeError(`Missing environment variable: ${name}`);
  return value;
}

function rootUrl(value, message) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SafeError(message);
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new SafeError(message);
  return url;
}

/** The explicit dev selection and production refusal also precede file loading. */
export function assertDevelopment(env) {
  if (
    [env.NODE_ENV, env.ACCEPTANCE_ENV].some((value) =>
      /^(prod|production)$/i.test(value?.trim() ?? ""),
    ) ||
    !/^(dev|development)$/i.test(env.ACCEPTANCE_ENV?.trim() ?? "")
  )
    throw new SafeError(
      "Acceptance requires an explicitly selected dev environment.",
    );
}

function mailDomain(domain = "example.com") {
  // Leave room in the 254-character address for acceptance-<UUID>-a@.
  if (typeof domain === "string" && domain.length <= 204) {
    const labels = domain.split(".");
    if (
      labels.length >= 2 &&
      /^[a-z]/i.test(labels.at(-1)) &&
      labels.every((label) =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
      )
    )
      return domain.toLowerCase();
  }
  throw new SafeError(
    "Invalid ACCEPTANCE_EMAIL_DOMAIN. Use a bare mail domain.",
  );
}

/** Pure validation. Never reads files, starts authentication, or emits configuration. */
export function readConfig(
  env,
  { existingAccounts = false, authOnly = false, accountAOnly = false } = {},
) {
  assertDevelopment(env);
  if (accountAOnly && (!authOnly || existingAccounts))
    throw new SafeError(
      "--account-a-only requires --auth-only with provisioning.",
    );
  const allowedProjectRef = required(env, "ACCEPTANCE_ALLOWED_PROJECT_REF");
  if (!/^[a-z0-9]{20}$/.test(allowedProjectRef))
    throw new SafeError("Invalid allowed project reference.");
  const supabase = rootUrl(
    required(env, "ACCEPTANCE_SUPABASE_URL"),
    "Invalid Supabase project URL.",
  );
  if (
    supabase.protocol !== "https:" ||
    supabase.port ||
    supabase.hostname !== `${allowedProjectRef}.supabase.co`
  )
    throw new SafeError(
      "Supabase URL does not match the allowed project reference.",
    );
  const api = rootUrl(
    authOnly && env.ACCEPTANCE_API_URL === undefined
      ? "http://127.0.0.1:3001"
      : required(env, "ACCEPTANCE_API_URL"),
    "Invalid local API URL.",
  );
  if (
    !["http:", "https:"].includes(api.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)
  )
    throw new SafeError("Acceptance API must be a local loopback listener.");
  const anonKey = required(env, "ACCEPTANCE_SUPABASE_ANON_KEY");
  if (!anonKey.startsWith("sb_publishable_")) {
    let role;
    try {
      role = JSON.parse(Buffer.from(anonKey.split(".")[1], "base64url")).role;
    } catch {
      throw new SafeError("Use only an anon or publishable API key.");
    }
    if (role !== "anon")
      throw new SafeError("Use only an anon or publishable API key.");
  }
  let accountOptions;
  if (existingAccounts) {
    const emailA = required(env, "TEST_USER_A_EMAIL");
    const emailB = required(env, "TEST_USER_B_EMAIL");
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailA) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailB) ||
      emailA.toLowerCase() === emailB.toLowerCase()
    )
      throw new SafeError(
        "Two distinct test-account email addresses are required.",
      );
    accountOptions = {
      emailA,
      emailB,
      passwordA: required(env, "TEST_USER_A_PASSWORD"),
      passwordB: required(env, "TEST_USER_B_PASSWORD"),
    };
  } else {
    accountOptions = { emailDomain: mailDomain(env.ACCEPTANCE_EMAIL_DOMAIN) };
  }
  return Object.freeze({
    supabaseUrl: supabase.origin,
    apiUrl: api.origin,
    allowedProjectRef,
    anonKey,
    authMode: existingAccounts ? "existing" : "provision",
    authOnly,
    accountAOnly,
    ...accountOptions,
  });
}

export function maskEmail() {
  return "[masked-email]";
}

/** Defense in depth; runtime reports use fixed messages, never response bodies. */
export function redact(value, sensitive = []) {
  let text = String(value);
  for (const secret of [...sensitive]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length))
    text = text.replaceAll(secret, "[redacted]");
  return text
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      "[redacted]",
    )
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/[^\s<>"'|]+@[^\s<>"'|]+\.[^\s<>"'|]+/g, maskEmail())
    .replace(/[\r\n\t]/g, " ")
    .slice(0, 16_000);
}
