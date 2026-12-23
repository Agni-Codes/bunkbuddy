import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequest } from "./client.mjs";
import { SafeError } from "./safety.mjs";
const { Response, AbortSignal } = globalThis;

const config = {
  apiUrl: "http://127.0.0.1:3001",
  supabaseUrl: "https://synthetic.example.invalid",
  anonKey: "synthetic-key",
};
const users = {
  A: { token: "synthetic-token-a" },
  B: { token: "synthetic-token-b" },
};

test("mocked requests isolate API credentials, enforce timeout and refuse redirects", async () => {
  const fetch = mock.fn(async () => Response.json([]));
  const request = createRequest(config, users, fetch);
  await request("api", "/healthz", { user: null });
  await request("supabase", "/rest/v1/subjects", { user: "B" });
  const api = fetch.mock.calls[0].arguments[1];
  const database = fetch.mock.calls[1].arguments[1];
  assert.equal(api.headers.has("apikey"), false);
  assert.equal(api.headers.has("Authorization"), false);
  assert.equal(
    database.headers.get("Authorization"),
    "Bearer synthetic-token-b",
  );
  assert.equal(database.headers.get("apikey"), config.anonKey);
  assert.equal(database.redirect, "error");
  assert.ok(database.signal instanceof AbortSignal);
});

test("off-origin destinations are rejected before the mocked fetch", async () => {
  const fetch = mock.fn();
  const request = createRequest(config, users, fetch);
  for (const [base, path] of [
    ["other", "/"],
    ["api", "//external.invalid"],
    ["api", "https://external.invalid"],
    ["api", "/\\external.invalid"],
  ])
    await assert.rejects(request(base, path), SafeError);
  assert.equal(fetch.mock.callCount(), 0);
});

test("raw transport errors and malformed JSON cannot leak secret-bearing details", async () => {
  const request = createRequest(config, users, async () => {
    throw new Error("synthetic-password synthetic-token");
  });
  await assert.rejects(
    request("api", "/private"),
    (error) =>
      error instanceof SafeError && !error.message.includes("synthetic-"),
  );
  const invalid = createRequest(
    config,
    users,
    async () =>
      new Response("synthetic-token", {
        headers: { "Content-Type": "application/json" },
      }),
  );
  const receipt = await invalid("api", "/private");
  assert.equal(receipt.status, 200);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.bodyError, true);
  assert.equal(receipt.data, null);
});

test("confirmed write status survives response-stream failure", async () => {
  const request = createRequest(config, users, async () => ({
    status: 201,
    ok: true,
    async arrayBuffer() {
      throw new Error("synthetic-token");
    },
  }));
  const receipt = await request("api", "/synthetic-write", {
    method: "POST",
    body: {},
  });
  assert.equal(receipt.status, 201);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.bodyError, true);
  assert.equal(receipt.bytes.length, 0);
  assert.equal(receipt.data, null);
});
