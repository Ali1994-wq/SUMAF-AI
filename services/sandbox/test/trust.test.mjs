import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createAttestationVerifier, createLeaseIssuer, digestCanonical } from "../src/trust.mjs";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const now = Date.parse("2026-12-22T12:00:00.000Z");
const clock = () => now;
const keyId = "sandbox-key-1";

function signed(payload, key = privateKey) {
  const { sign } = awaitlessCrypto();
  return { ...payload, signature: sign(null, Buffer.from(JSON.stringify(payload)), key).toString("base64url") };
}
function awaitlessCrypto() {
  return { sign: (algorithm, data, key) => {
    const crypto = requireCrypto();
    return crypto.sign(algorithm, data, key);
  }};
}
function requireCrypto() {
  return cryptoModule;
}
import * as cryptoModule from "node:crypto";

function makeAttestation(overrides = {}) {
  const payload = {
    keyId, runtimeId: "runtime-1", backend: "gvisor", hostOS: "linux",
    issuedAt: "2026-12-22T11:59:00.000Z", expiresAt: "2026-12-22T12:04:00.000Z",
    noAmbientSecrets: true, ephemeralWorkspace: true, readOnlyHostRoot: true, networkDefaultDeny: true,
    ...overrides
  };
  return { ...payload, signature: cryptoModule.sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString("base64url") };
}

test("verifies signed runtime attestation and marks only verified output trusted", () => {
  const verifier = createAttestationVerifier({ publicKeys: { [keyId]: publicKey }, clock });
  const result = verifier(makeAttestation());
  assert.equal(result.verified, true);
  assert.match(result.attestationDigest, /^[a-f0-9]{64}$/);
});

test("rejects tampered attestation", () => {
  const verifier = createAttestationVerifier({ publicKeys: { [keyId]: publicKey }, clock });
  const attestation = makeAttestation();
  attestation.backend = "firecracker";
  assert.throws(() => verifier(attestation), /ATTESTATION_SIGNATURE_INVALID/);
});

test("rejects unknown signing key and expired attestation", () => {
  assert.throws(() => createAttestationVerifier({ publicKeys: {}, clock })(makeAttestation()), /ATTESTATION_KEY_UNKNOWN/);
  const verifier = createAttestationVerifier({ publicKeys: { [keyId]: publicKey }, clock });
  assert.throws(() => verifier(makeAttestation({ expiresAt: "2026-12-22T11:59:30.000Z" })), /ATTESTATION_EXPIRED_OR_INVALID/);
});

test("issues short-lived digest-bound execution lease with Ed25519 signature", () => {
  const issue = createLeaseIssuer({ keyId, privateKey, clock, ttlMs: 120000 });
  const lease = issue({ taskId: "task-1", workspaceId: "workspace-1", payloadDigest: "a".repeat(64), capabilities: ["terminal.execute"] });
  const { signature, ...payload } = lease;
  assert.equal(cryptoModule.verify(null, Buffer.from(canonicalForTest(payload)), publicKey, Buffer.from(signature, "base64url")), true);
  assert.equal(Date.parse(lease.expiresAt) - Date.parse(lease.issuedAt), 120000);
});

test("refuses lease requests without execution capability or valid digest", () => {
  const issue = createLeaseIssuer({ keyId, privateKey, clock });
  assert.throws(() => issue({ taskId: "t", workspaceId: "w", payloadDigest: "bad", capabilities: [] }), /LEASE_REQUEST_INVALID/);
});

function canonicalForTest(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalForTest).join(",") + "]";
  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalForTest(value[key])).join(",") + "}";
}
