import test from "node:test";
import assert from "node:assert/strict";
import { restoreAuthSession } from "../src/lib/auth-session.mjs";

test("restores the persisted Supabase session before showing the login screen", async () => {
  const session = { access_token: "restored-session", user: { id: "user-1" } };
  const auth = { getSession: async () => ({ data: { session }, error: null }) };
  assert.equal(await restoreAuthSession(auth), session);
});

test("returns null only after Supabase confirms there is no persisted session", async () => {
  const auth = { getSession: async () => ({ data: { session: null }, error: null }) };
  assert.equal(await restoreAuthSession(auth), null);
});

test("does not silently hide auth restoration errors", async () => {
  const failure = new Error("refresh failed");
  const auth = { getSession: async () => ({ data: { session: null }, error: failure }) };
  await assert.rejects(() => restoreAuthSession(auth), failure);
});
