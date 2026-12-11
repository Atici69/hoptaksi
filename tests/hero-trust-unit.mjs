import assert from "node:assert/strict";
import {
  createLivenessChallenge,
  evaluateEvidence,
  isChallengeFresh,
  isValidTckn,
  normalizeTckn
} from "../server/hero-trust.mjs";

const fixedCrypto = {
  getRandomValues(bytes) {
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 13 + 7) % 256;
    return bytes;
  }
};

const challenge = createLivenessChallenge({ now: 1_000_000, cryptoApi: fixedCrypto });
assert.equal(challenge.actions.length, 2);
assert.notEqual(challenge.actions[0], challenge.actions[1]);
assert.equal(isChallengeFresh(challenge, 1_000_001), true);
assert.equal(isChallengeFresh(challenge, challenge.expiresAt), false);
assert.equal(isChallengeFresh(challenge, challenge.issuedAt - 1), false);

assert.equal(normalizeTckn(" 123-456 "), "123456");
assert.equal(isValidTckn("10000000146"), true);
assert.equal(isValidTckn("10000000147"), false);
assert.equal(isValidTckn("00000000000"), false);

assert.deepEqual(evaluateEvidence({ liveness: { passed: true }, faceMatch: { passed: true } }), {
  status: "pending_review",
  reason: "trusted_evidence_missing"
});
assert.equal(evaluateEvidence({
  verifiedBy: "trusted-inference",
  signatureVerified: true,
  liveness: { passed: false, modelVersion: "live-1" },
  faceMatch: { passed: true, modelVersion: "face-1" }
}).status, "manual_review");
assert.equal(evaluateEvidence({
  verifiedBy: "trusted-inference",
  signatureVerified: true,
  liveness: { passed: true, modelVersion: "live-1" },
  faceMatch: { passed: true, modelVersion: "face-1" }
}).status, "approved");

console.log("HERO TRUST unit tests passed");
