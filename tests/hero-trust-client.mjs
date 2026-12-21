import assert from "node:assert/strict";
import {
  createHeroTrustSubjectRef,
  requestHeroTrustDriverChallenge,
  HeroTrustBridgeError
} from "../server/hero-trust-client.mjs";

const secret = "synthetic-only-test-secret-with-at-least-32-characters";
const a = await createHeroTrustSubjectRef("driver_123", secret);
const b = await createHeroTrustSubjectRef("driver_123", secret);
const c = await createHeroTrustSubjectRef("driver_456", secret);
assert.equal(a, b);
assert.notEqual(a, c);
assert.match(a, /^drv_[A-Za-z0-9_-]{43}$/);
assert.ok(!a.includes("driver_123"));

const challengeId = "A".repeat(43);
let captured;
const fakeFetch = async (url, options) => {
  captured = { url, options };
  return new Response(JSON.stringify({
    challenge_id: challengeId,
    purpose: "driver_onboarding",
    actions: ["blink", "turn_left"],
    issued_at: "2026-12-11T00:00:00.000Z",
    expires_at: "2026-12-11T00:01:30.000Z"
  }), { status: 201, headers: { "content-type": "application/json" } });
};
const env = {
  HERO_TRUST_ENABLED: "1",
  HERO_TRUST_API_URL: "https://api.example.invalid",
  HERO_TRUST_API_KEY: "ht_live_" + "A".repeat(43),
  HERO_TRUST_SUBJECT_SECRET: secret
};
const result = await requestHeroTrustDriverChallenge(env, "driver_123", fakeFetch);
assert.equal(result.challenge_id, challengeId);
assert.deepEqual(result.actions, ["blink", "turn_left"]);
assert.equal(captured.url, "https://api.example.invalid/v1/challenges");
assert.equal(captured.options.method, "POST");
assert.equal(captured.options.redirect, "error");
assert.equal(captured.options.headers.authorization, "Bearer " + env.HERO_TRUST_API_KEY);
assert.match(captured.options.headers["x-hero-trust-subject"], /^drv_[A-Za-z0-9_-]{43}$/);
assert.deepEqual(JSON.parse(captured.options.body), { purpose: "driver_onboarding" });
assert.ok(!JSON.stringify(result).includes(env.HERO_TRUST_API_KEY));
assert.ok(!JSON.stringify(captured.options).includes("driver_123"));

await assert.rejects(requestHeroTrustDriverChallenge({ ...env, HERO_TRUST_ENABLED: "0" }, "driver_123", fakeFetch),
  error => error instanceof HeroTrustBridgeError && error.code === "disabled");
await assert.rejects(requestHeroTrustDriverChallenge({ ...env, HERO_TRUST_API_URL: "http://api.example.invalid" }, "driver_123", fakeFetch),
  error => error instanceof HeroTrustBridgeError && error.code === "configuration");
await assert.rejects(requestHeroTrustDriverChallenge(env, "driver_123", async () => new Response("not json", {
  status: 200, headers: { "content-type": "application/json" }
})), error => error instanceof HeroTrustBridgeError && error.code === "invalid_response");
await assert.rejects(requestHeroTrustDriverChallenge(env, "driver_123", async () => { throw new Error("secret URL details"); }),
  error => error instanceof HeroTrustBridgeError && error.code === "network_error");
console.log("HeroTaksi HERO TRUST challenge bridge tests passed");
