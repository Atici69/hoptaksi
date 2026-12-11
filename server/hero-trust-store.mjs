/**
 * HERO TRUST D1 persistence primitives.
 * Store only opaque challenge hashes and verification metadata; never biometric media.
 * The caller must derive tenantId/subjectId from authenticated server-side context.
 */
const encoder = new TextEncoder();
const ALLOWED_STATUS = new Set(["pending_review", "manual_review", "approved", "rejected"]);

function requiredText(value, name, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError("Invalid " + name);
  }
  return value.trim();
}

export async function hashChallengeId(challengeId, cryptoApi = globalThis.crypto) {
  const id = requiredText(challengeId, "challengeId", 256);
  if (!cryptoApi?.subtle) throw new Error("SHA-256 unavailable");
  const digest = await cryptoApi.subtle.digest("SHA-256", encoder.encode(id));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function insertChallenge(db, {
  challenge, tenantId, subjectId, purpose = "identity", now = Date.now(), cryptoApi = globalThis.crypto
} = {}) {
  if (!challenge || !Number.isFinite(challenge.issuedAt) || !Number.isFinite(challenge.expiresAt) ||
      challenge.issuedAt > now || challenge.expiresAt <= now ||
      challenge.expiresAt - challenge.issuedAt > 180_000) throw new TypeError("Invalid or expired challenge");
  const tenant = requiredText(tenantId, "tenantId");
  const subject = requiredText(subjectId, "subjectId");
  const purposeValue = requiredText(purpose, "purpose", 80);
  const challengeHash = await hashChallengeId(challenge.id, cryptoApi);
  await db.prepare(`INSERT INTO hero_trust_challenges
    (challenge_hash, tenant_id, subject_id, purpose, issued_at, expires_at, consumed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`)
    .bind(challengeHash, tenant, subject, purposeValue, challenge.issuedAt, challenge.expiresAt, now).run();
  return Object.freeze({ challengeHash, tenantId: tenant, subjectId: subject, expiresAt: challenge.expiresAt });
}

/**
 * Atomic compare-and-set: exactly one concurrent request can consume a challenge.
 * A consumed challenge remains consumed if later persistence fails (fail closed).
 */
export async function consumeChallenge(db, {
  challengeId, tenantId, subjectId, purpose = "identity", now = Date.now(), cryptoApi = globalThis.crypto
} = {}) {
  if (!Number.isFinite(now)) throw new TypeError("Invalid clock");
  const challengeHash = await hashChallengeId(challengeId, cryptoApi);
  const result = await db.prepare(`UPDATE hero_trust_challenges
    SET consumed_at = ?
    WHERE challenge_hash = ? AND tenant_id = ? AND subject_id = ? AND purpose = ?
      AND consumed_at IS NULL AND issued_at <= ? AND expires_at > ?`)
    .bind(now, challengeHash, requiredText(tenantId, "tenantId"),
      requiredText(subjectId, "subjectId"), requiredText(purpose, "purpose", 80), now, now).run();
  const changes = Number(result?.meta?.changes ?? result?.changes ?? 0);
  return Object.freeze({ consumed: changes === 1, challengeHash });
}

export async function insertVerification(db, {
  verificationId, challengeHash, tenantId, subjectId, status, reasonCode,
  issuer, livenessModelVersion, faceModelVersion, evidenceIssuedAt, evidenceExpiresAt,
  now = Date.now()
} = {}) {
  if (!ALLOWED_STATUS.has(status)) throw new TypeError("Invalid verification status");
  const consumed = await db.prepare(`SELECT challenge_hash FROM hero_trust_challenges
    WHERE challenge_hash = ? AND tenant_id = ? AND subject_id = ? AND consumed_at IS NOT NULL`)
    .bind(requiredText(challengeHash, "challengeHash", 128),
      requiredText(tenantId, "tenantId"), requiredText(subjectId, "subjectId")).first();
  if (!consumed) throw new Error("Challenge must be consumed for this tenant and subject before recording evidence");
  if (!Number.isFinite(evidenceIssuedAt) || !Number.isFinite(evidenceExpiresAt) ||
      evidenceExpiresAt <= evidenceIssuedAt || evidenceExpiresAt - evidenceIssuedAt > 120_000) {
    throw new TypeError("Invalid evidence time range");
  }
  await db.prepare(`INSERT INTO hero_trust_verifications
    (verification_id, challenge_hash, tenant_id, subject_id, status, reason_code,
     inference_issuer, liveness_model_version, face_model_version,
     evidence_issued_at, evidence_expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(requiredText(verificationId, "verificationId", 128),
      requiredText(challengeHash, "challengeHash", 128),
      requiredText(tenantId, "tenantId"), requiredText(subjectId, "subjectId"),
      status, requiredText(reasonCode, "reasonCode", 100), requiredText(issuer, "issuer", 200),
      requiredText(livenessModelVersion, "livenessModelVersion", 100),
      requiredText(faceModelVersion, "faceModelVersion", 100),
      evidenceIssuedAt, evidenceExpiresAt, now).run();
  return Object.freeze({ verificationId, status });
}

export async function insertAuditEvent(db, {
  eventId, tenantId, subjectId, verificationId = null, eventType, reasonCode, now = Date.now()
} = {}) {
  await db.prepare(`INSERT INTO hero_trust_audit
    (event_id, tenant_id, subject_id, verification_id, event_type, reason_code, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(requiredText(eventId, "eventId", 128), requiredText(tenantId, "tenantId"),
      requiredText(subjectId, "subjectId"), verificationId,
      requiredText(eventType, "eventType", 80), requiredText(reasonCode, "reasonCode", 100), now).run();
}
