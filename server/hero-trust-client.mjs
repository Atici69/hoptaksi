const ACTIONS = new Set(["turn_left", "turn_right", "look_up", "look_down", "blink"]);
const API_KEY_RE = /^ht_live_[A-Za-z0-9_-]{43}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/;
const MAX_RESPONSE_BYTES = 8192;

export class HeroTrustBridgeError extends Error {
  constructor(code) {
    super("HERO TRUST is temporarily unavailable");
    this.name = "HeroTrustBridgeError";
    this.code = code;
  }
}

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Stable, tenant-scoped pseudonymous subject. Raw driver IDs never leave this Worker. */
export async function createHeroTrustSubjectRef(driverId, secret, cryptoApi = globalThis.crypto) {
  if (typeof driverId !== "string" || !ID_RE.test(driverId) ||
      typeof secret !== "string" || secret.length < 32 ||
      !cryptoApi?.subtle) throw new TypeError("Invalid subject configuration");
  const key = await cryptoApi.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const digest = await cryptoApi.subtle.sign("HMAC", key, new TextEncoder().encode("hero-trust-driver|" + driverId));
  return "drv_" + b64url(new Uint8Array(digest));
}

function baseUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new HeroTrustBridgeError("configuration"); }
  if (url.protocol !== "https:" || url.username || url.password ||
      (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new HeroTrustBridgeError("configuration");
  }
  return url.origin;
}

async function readBoundedJson(response) {
  const type = response.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("application/json") || !response.body) {
    throw new HeroTrustBridgeError("invalid_response");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new HeroTrustBridgeError("invalid_response");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof HeroTrustBridgeError) throw error;
    throw new HeroTrustBridgeError("invalid_response");
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new HeroTrustBridgeError("invalid_response"); }
}

/**
 * Server-to-server challenge request. This is deliberately challenge-only:
 * no selfie, image, upload URL, media token or inference result is accepted.
 */
export async function requestHeroTrustDriverChallenge(env, driverId, fetchImpl = globalThis.fetch) {
  if (env?.HERO_TRUST_ENABLED !== "1") throw new HeroTrustBridgeError("disabled");
  if (typeof env.HERO_TRUST_API_KEY !== "string" || !API_KEY_RE.test(env.HERO_TRUST_API_KEY) ||
      typeof env.HERO_TRUST_SUBJECT_SECRET !== "string" || env.HERO_TRUST_SUBJECT_SECRET.length < 32 ||
      typeof fetchImpl !== "function") throw new HeroTrustBridgeError("configuration");

  const origin = baseUrl(env.HERO_TRUST_API_URL);
  const subjectRef = await createHeroTrustSubjectRef(driverId, env.HERO_TRUST_SUBJECT_SECRET);
  let response;
  try {
    response = await fetchImpl(origin + "/v1/challenges", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization: "Bearer " + env.HERO_TRUST_API_KEY,
        "x-hero-trust-subject": subjectRef,
        "content-type": "application/json"
      },
      body: JSON.stringify({ purpose: "driver_onboarding" })
    });
  } catch {
    throw new HeroTrustBridgeError("network_error");
  }

  const payload = await readBoundedJson(response);
  if (!response.ok) throw new HeroTrustBridgeError("upstream_unavailable");
  if (!payload || typeof payload.challenge_id !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(payload.challenge_id) ||
      payload.purpose !== "driver_onboarding" ||
      !Array.isArray(payload.actions) || payload.actions.length !== 2 ||
      !payload.actions.every(action => ACTIONS.has(action)) ||
      typeof payload.issued_at !== "string" || typeof payload.expires_at !== "string" ||
      !Number.isFinite(Date.parse(payload.issued_at)) ||
      !Number.isFinite(Date.parse(payload.expires_at)) ||
      Date.parse(payload.expires_at) <= Date.parse(payload.issued_at) ||
      Date.parse(payload.expires_at) - Date.parse(payload.issued_at) > 180000) {
    throw new HeroTrustBridgeError("invalid_response");
  }

  return Object.freeze({
    challenge_id: payload.challenge_id,
    purpose: payload.purpose,
    actions: Object.freeze([...payload.actions]),
    issued_at: payload.issued_at,
    expires_at: payload.expires_at
  });
}
