import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { parseEnv } from "node:util";
import { assertDevelopment, readConfig, SafeError } from "./safety.mjs";

const publicFileFields = {
  ACCEPTANCE_SUPABASE_URL: ["VITE_SUPABASE_URL"],
  ACCEPTANCE_SUPABASE_ANON_KEY: ["VITE_SUPABASE_ANON_KEY"],
  ACCEPTANCE_ALLOWED_PROJECT_REF: [
    "ACCEPTANCE_ALLOWED_PROJECT_REF",
    "VITE_SUPABASE_PROJECT_REF",
  ],
};

/** Flags carry behavior and a local path only, never account credentials. */
export function parseArgs(argv) {
  const options = { authOnly: false, existingAccounts: false };
  const seen = new Set();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (seen.has(flag)) throw new SafeError("Duplicate acceptance option.");
    seen.add(flag);
    if (flag === "--auth-only") options.authOnly = true;
    else if (flag === "--m7") options.m7 = true;
    else if (flag === "--account-a-only") options.accountAOnly = true;
    else if (flag === "--existing-accounts") options.existingAccounts = true;
    else if (flag === "--web-env") {
      const path = argv[++index];
      if (typeof path !== "string" || !path.trim() || path.startsWith("-"))
        throw new SafeError("The web environment option requires a file path.");
      options.webEnvPath = path;
    } else throw new SafeError("Unsupported acceptance option.");
  }
  return options;
}

/** Only owner execution can read an explicitly selected public web env file.
 * Tests inject readText and never read real configuration or mutate process.env.
 */
export async function loadConfig(
  env,
  options = {},
  { readText = readFile } = {},
) {
  assertDevelopment(env);
  const names = [
    "NODE_ENV",
    "ACCEPTANCE_ENV",
    "ACCEPTANCE_SUPABASE_URL",
    "ACCEPTANCE_SUPABASE_ANON_KEY",
    "ACCEPTANCE_ALLOWED_PROJECT_REF",
    "ACCEPTANCE_API_URL",
    ...(options.existingAccounts
      ? [
          "TEST_USER_A_EMAIL",
          "TEST_USER_A_PASSWORD",
          "TEST_USER_B_EMAIL",
          "TEST_USER_B_PASSWORD",
        ]
      : ["ACCEPTANCE_EMAIL_DOMAIN"]),
  ];
  const values = Object.fromEntries(
    names
      .filter((name) => env[name] !== undefined)
      .map((name) => [name, env[name]]),
  );
  if (options.webEnvPath !== undefined) {
    if (typeof options.webEnvPath !== "string" || !options.webEnvPath.trim())
      throw new SafeError("The web environment option requires a file path.");
    const path = resolve(options.webEnvPath);
    if (
      basename(dirname(path)) !== "web" ||
      ![
        ".env",
        ".env.local",
        ".env.development",
        ".env.development.local",
      ].includes(basename(path))
    )
      throw new SafeError(
        "Choose an environment file inside the web directory.",
      );
    let parsed;
    try {
      parsed = parseEnv(await readText(path, "utf8"));
    } catch {
      throw new SafeError(
        "The public web configuration could not be read or parsed.",
      );
    }
    for (const [name, aliases] of Object.entries(publicFileFields)) {
      if (env[name] !== undefined) continue;
      const candidates = aliases
        .filter((alias) => parsed[alias] !== undefined)
        .map((alias) => parsed[alias]);
      if (new Set(candidates).size > 1)
        throw new SafeError(
          "The public web configuration contains conflicting project references.",
        );
      if (candidates.length) values[name] = candidates[0];
    }
  }
  return readConfig(values, options);
}
