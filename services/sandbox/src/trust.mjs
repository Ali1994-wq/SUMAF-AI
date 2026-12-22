import { createHash, randomUUID, sign, verify } from "node:crypto";

const MAX_ATTESTATION_TTL_MS = 5 * 60 * 1000;
const MAX_LEASE_TTL_MS = 15 * 60 * 1000;

function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("INVALID_SIGNED_PAYLOAD");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (!value || typeof value !== "object") throw new Error("INVALID_SIGNED_PAYLOAD");
  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

function payloadWithoutSignature(document) {
  const { signature, ...payload } = document;
  return payload;
}

function validWindow(issuedAt, expiresAt, now, maxTtl) {
  const issued = Date.parse(issuedAt);
  const expires = Date.parse(expiresAt);
  return Number.isFinite(issued) && Number.isFinite(expires) &&
    issued <= now && expires > now && expires > issued && expires - issued <= maxTtl;
}

export function digestCanonical(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

/**
 * Public keys must come from trusted deployment configuration, never request data.
 * Returns a trusted internal attestation with verified:true only after Ed25519 verification.
 */
export function createAttestationVerifier({ publicKeys, clock = () => Date.now() }) {
  const keys = new Map(Object.entries(publicKeys || {}));
  return function verifyRuntimeAttestation(document) {
    if (!document || typeof document !== "object" || typeof document.keyId !== "string" ||
        typeof document.signature !== "string") throw new Error("ATTESTATION_MALFORMED");
    const publicKey = keys.get(document.keyId);
    if (!publicKey) throw new Error("ATTESTATION_KEY_UNKNOWN");
    if (!validWindow(document.issuedAt, document.expiresAt, clock(), MAX_ATTESTATION_TTL_MS)) {
      throw new Error("ATTESTATION_EXPIRED_OR_INVALID");
    }
    const payload = payloadWithoutSignature(document);
    let valid = false;
    try {
      valid = verify(null, Buffer.from(canonical(payload)), publicKey, Buffer.from(document.signature, "base64url"));
    } catch {
      valid = false;
    }
    if (!valid) throw new Error("ATTESTATION_SIGNATURE_INVALID");
    const { signature, ...verified } = document;
    return Object.freeze({ ...verified, verified: true, attestationDigest: digestCanonical(payload) });
  };
}

/** Verify a signed lease against trusted control-plane public keys. */
export function createExecutionLeaseVerifier({ publicKeys, clock = () => Date.now() }) {
  const keys = new Map(Object.entries(publicKeys || {}));
  return function verifyExecutionLease(document) {
    if (!document || typeof document !== "object" || typeof document.keyId !== "string" ||
        typeof document.signature !== "string") throw new Error("LEASE_MALFORMED");
    const publicKey = keys.get(document.keyId);
    if (!publicKey) throw new Error("LEASE_KEY_UNKNOWN");
    if (!validWindow(document.issuedAt, document.expiresAt, clock(), MAX_LEASE_TTL_MS)) {
      throw new Error("LEASE_EXPIRED_OR_INVALID");
    }
    const payload = payloadWithoutSignature(document);
    let valid = false;
    try {
      valid = verify(null, Buffer.from(canonical(payload)), publicKey, Buffer.from(document.signature, "base64url"));
    } catch {
      valid = false;
    }
    if (!valid) throw new Error("LEASE_SIGNATURE_INVALID");
    const { signature, ...verified } = document;
    return Object.freeze({ ...verified, verified: true, leaseDigest: digestCanonical(payload) });
  };
}

/**
 * Lease signing is a control-plane operation. Keep privateKey in a secret manager;
 * never expose it to a runtime provider, browser, or model.
 */
export function createLeaseIssuer({ keyId, privateKey, clock = () => Date.now(), ttlMs = 5 * 60 * 1000 }) {
  if (typeof keyId !== "string" || !keyId || !privateKey || !Number.isInteger(ttlMs) ||
      ttlMs < 1000 || ttlMs > MAX_LEASE_TTL_MS) throw new Error("LEASE_ISSUER_CONFIG_INVALID");
  return function issueExecutionLease({ taskId, workspaceId, payloadDigest, capabilities }) {
    if (typeof taskId !== "string" || !taskId || typeof workspaceId !== "string" || !workspaceId ||
        !/^[a-f0-9]{64}$/.test(payloadDigest || "") || !Array.isArray(capabilities) ||
        !capabilities.includes("terminal.execute")) throw new Error("LEASE_REQUEST_INVALID");
    const issued = clock();
    const payload = {
      leaseId: randomUUID(),
      taskId,
      workspaceId,
      payloadDigest,
      capabilities: [...new Set(capabilities)].sort(),
      issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(issued + ttlMs).toISOString(),
      keyId
    };
    return Object.freeze({
      ...payload,
      signature: sign(null, Buffer.from(canonical(payload)), privateKey).toString("base64url")
    });
  };
}

