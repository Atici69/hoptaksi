/**
 * HERO TRUST — shared verification policy primitives.
 *
 * This module deliberately does not approve a face from client-provided scores.
 * A production decision must be based on evidence produced by a trusted inference
 * runtime and authenticated by the Worker before evaluateEvidence() is called.
 */
export const HERO_TRUST_VERSION = "0.1.0";

const CHALLENGES = Object.freeze([
  "turn_left",
  "turn_right",
  "look_up",
  "look_down",
  "blink"
]);

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createLivenessChallenge({ now = Date.now(), ttlMs = 90_000, cryptoApi = globalThis.crypto } = {}) {
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("Secure random generator unavailable");
  }
  if (!Number.isFinite(now) || !Number.isFinite(ttlMs) || ttlMs < 15_000 || ttlMs > 180_000) {
    throw new TypeError("Invalid challenge timing");
  }

  const random = new Uint8Array(32);
  cryptoApi.getRandomValues(random);
  const actionBytes = new Uint8Array(CHALLENGES.length);
  cryptoApi.getRandomValues(actionBytes);
  const first = actionBytes[0] % CHALLENGES.length;
  let second = actionBytes[1] % CHALLENGES.length;
  if (second === first) second = (second + 1) % CHALLENGES.length;

  return Object.freeze({
    id: bytesToBase64Url(random),
    actions: Object.freeze([CHALLENGES[first], CHALLENGES[second]]),
    issuedAt: now,
    expiresAt: now + ttlMs,
    version: HERO_TRUST_VERSION
  });
}

export function isChallengeFresh(challenge, now = Date.now()) {
  return !!challenge &&
    typeof challenge.id === "string" &&
    challenge.id.length >= 32 &&
    Number.isFinite(challenge.issuedAt) &&
    Number.isFinite(challenge.expiresAt) &&
    Number.isFinite(now) &&
    challenge.issuedAt <= now &&
    challenge.expiresAt > now &&
    challenge.expiresAt - challenge.issuedAt <= 180_000;
}

export function normalizeTckn(value) {
  return String(value == null ? "" : value).replace(/\D/g, "");
}

/** Turkish ID-number checksum validation only; this is NOT identity verification. */
export function isValidTckn(value) {
  const d = normalizeTckn(value);
  if (!/^([1-9])\d{10}$/.test(d)) return false;
  const n = d.split("").map(Number);
  const odd = n[0] + n[2] + n[4] + n[6] + n[8];
  const even = n[1] + n[3] + n[5] + n[7];
  const tenth = ((odd * 7 - even) % 10 + 10) % 10;
  const eleventh = n.slice(0, 10).reduce((sum, x) => sum + x, 0) % 10;
  return n[9] === tenth && n[10] === eleventh;
}

/**
 * Accept only normalized evidence that has already been authenticated by the
 * server-side inference adapter. Never pass raw client fields to this function.
 */
export function evaluateEvidence(evidence) {
  if (!evidence || evidence.verifiedBy !== "trusted-inference" || evidence.signatureVerified !== true) {
    return Object.freeze({ status: "pending_review", reason: "trusted_evidence_missing" });
  }

  const live = evidence.liveness;
  const face = evidence.faceMatch;
  if (!live || !face || typeof live.passed !== "boolean" || typeof face.passed !== "boolean") {
    return Object.freeze({ status: "pending_review", reason: "incomplete_evidence" });
  }

  if (live.passed !== true) {
    return Object.freeze({ status: "manual_review", reason: "liveness_not_confirmed" });
  }
  if (face.passed !== true) {
    return Object.freeze({ status: "manual_review", reason: "face_match_not_confirmed" });
  }

  if (typeof live.modelVersion !== "string" || !live.modelVersion ||
      typeof face.modelVersion !== "string" || !face.modelVersion) {
    return Object.freeze({ status: "pending_review", reason: "model_provenance_missing" });
  }

  return Object.freeze({
    status: "approved",
    reason: "trusted_liveness_and_face_match_passed",
    modelVersions: Object.freeze({ liveness: live.modelVersion, faceMatch: face.modelVersion })
  });
}
