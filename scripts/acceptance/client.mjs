import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { SafeError } from "./safety.mjs";

// Only keep known directives and cache outcomes. Cache identifiers, keys,
// free-form details and extension values can contain private URLs or credentials.
const cacheDirective =
  /^(?:(?:s-maxage|max-age|stale-while-revalidate|stale-if-error)=\d{1,10}|public|private|no-cache|no-store|no-transform|must-revalidate|proxy-revalidate|immutable|must-understand)$/i;
const cacheOutcome =
  /^(?:hit|miss|dynamic|bypass|stale|expired|revalidated|updating|uncacheable|pass|stored|collapsed|fwd=(?:bypass|method|uri-miss|vary-miss|miss|request|stale|partial)|ttl=-?\d{1,10}|fwd-status=\d{3})$/i;

function cacheHeaders(headers) {
  if (!headers?.keys) return "cache headers unavailable";
  const fields = [];
  for (const name of headers.keys()) {
    const status = /^(?:[a-z0-9-]+-)?cache-status$/.test(name);
    if (name !== "cache-control" && name !== "age" && !status) continue;
    const value = headers.get(name) ?? "";
    const pattern = status
      ? cacheOutcome
      : name === "age"
        ? /^\d{1,10}$/
        : cacheDirective;
    const safe = value
      .split(status ? /[,;]/ : /,/)
      .map((part) => part.trim())
      .filter((part) => pattern.test(part));
    // Allow custom cache-status headers without echoing arbitrary header names.
    const label =
      status &&
      !/^(?:(?:cf|cdn|x|x-edge|x-proxy|x-vercel|x-cdn|x-nginx|x-fastcgi)-)?cache-status$/.test(
        name,
      )
        ? "other-cache-status"
        : name;
    fields.push(label + "=" + (safe.slice(0, 12).join(", ") || "[redacted]"));
  }
  return fields.join(" | ") || "cache headers absent";
}

// No SDK persistence, redirect following, automatic retries or credential logging.
export function createRequest(config, users, fetchImpl) {
  return async function request(base, path, options = {}) {
    const baseUrl = base === "api" ? config.apiUrl : config.supabaseUrl;
    if (
      !["api", "supabase"].includes(base) ||
      !path.startsWith("/") ||
      path.startsWith("//")
    )
      throw new SafeError("Invalid acceptance request destination.");
    const url = new URL(path, baseUrl);
    if (url.origin !== new URL(baseUrl).origin)
      throw new SafeError("Acceptance request left its approved origin.");
    const {
      user = "A",
      method = "GET",
      body,
      headers = {},
      rawToken,
    } = options;
    const requestHeaders = new globalThis.Headers(headers);
    if (base === "supabase") requestHeaders.set("apikey", config.anonKey);
    const token = rawToken ?? (user ? users[user]?.token : undefined);
    if (token) requestHeaders.set("Authorization", "Bearer " + token);
    let payload = body;
    if (
      body !== undefined &&
      !(body instanceof globalThis.FormData) &&
      !(body instanceof Uint8Array)
    ) {
      payload = JSON.stringify(body);
      requestHeaders.set("Content-Type", "application/json");
    }
    try {
      const response = await fetchImpl(url, {
        method,
        headers: requestHeaders,
        ...(payload !== undefined ? { body: payload } : {}),
        signal: globalThis.AbortSignal.timeout(30_000),
        redirect: "error",
      });
      const receipt = { status: response.status, ok: response.ok };
      if (options.reportCache) receipt.cache = cacheHeaders(response.headers);
      let bytes;
      try {
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch {
        // Keep a confirmed HTTP receipt even if its body cannot be consumed.
        // A denial write returning 2xx must remain a hard security failure.
        return {
          ...receipt,
          data: null,
          bytes: new Uint8Array(),
          bodyError: true,
          unreadable: true,
        };
      }
      let data = null;
      if ((response.headers.get("Content-Type") ?? "").includes("json")) {
        try {
          data = JSON.parse(Buffer.from(bytes).toString("utf8"));
        } catch {
          return {
            ...receipt,
            data: null,
            bytes,
            bodyError: true,
          };
        }
      }
      return { ...receipt, data, bytes };
    } catch (error) {
      if (error instanceof SafeError) throw error;
      throw new SafeError(
        "Request failed or timed out; sensitive response details omitted.",
      );
    }
  };
}
