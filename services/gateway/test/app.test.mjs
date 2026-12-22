import test from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "../src/app.mjs";

function gateway() {
  const authClient = { auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) } };
  const db = { from: () => { throw new Error("Database should not be touched in this test"); } };
  return createGateway({ authClient, db });
}

test("health endpoint is public and identifies the service", async () => {
  const app = gateway();
  const response = await app.request("/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", service: "sumaf-ai-gateway", apiVersion: "v1" });
});

test("protected API rejects missing bearer credentials", async () => {
  const app = gateway();
  const response = await app.request("/api/v1/secure-probe");
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
});

test("protected API rejects invalid sessions", async () => {
  const authClient = { auth: { getUser: async () => ({ data: { user: null }, error: new Error("invalid") }) } };
  const app = createGateway({ authClient, db: {} });
  const response = await app.request("/api/v1/secure-probe", { headers: { authorization: "Bearer invalid" } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "INVALID_SESSION");
});
