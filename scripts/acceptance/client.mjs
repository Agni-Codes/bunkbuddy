import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { SafeError } from "./safety.mjs";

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
      let bytes;
      try {
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch {
        // Keep a confirmed HTTP receipt even if its body cannot be consumed.
        // A denial write returning 2xx must remain a hard security failure.
        return {
          status: response.status,
          ok: response.ok,
          data: null,
          bytes: new Uint8Array(),
          bodyError: true,
        };
      }
      let data = null;
      if ((response.headers.get("Content-Type") ?? "").includes("json")) {
        try {
          data = JSON.parse(Buffer.from(bytes).toString("utf8"));
        } catch {
          return {
            status: response.status,
            ok: response.ok,
            data: null,
            bytes,
            bodyError: true,
          };
        }
      }
      return { status: response.status, ok: response.ok, data, bytes };
    } catch (error) {
      if (error instanceof SafeError) throw error;
      throw new SafeError(
        "Request failed or timed out; sensitive response details omitted.",
      );
    }
  };
}
