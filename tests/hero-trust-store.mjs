import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { check, summary } from "./lib.mjs";
import { consumeChallenge, insertAuditEvent, insertChallenge, insertVerification } from "../server/hero-trust-store.mjs";

const raw = new DatabaseSync(":memory:");
raw.exec(readFileSync(new URL("../migrations/0001_hero_trust.sql", import.meta.url), "utf8"));
const db = {
  prepare(sql) {
    let args = [];
    return {
      bind(...values) { args = values; return this; },
      async run() {
        const result = raw.prepare(sql).run(...args);
        return { meta: { changes: Number(result.changes) } };
      },
      async first() { return raw.prepare(sql).get(...args) ?? null; }
    };
  }
};
const now = 1_800_000_000_000;
const challenge = { id: "opaque-random-challenge-identifier-1234567890", issuedAt: now - 1000, expiresAt: now + 60_000 };
const inserted = await insertChallenge(db, { challenge, tenantId: "tenant-a", subjectId: "driver-1", now, cryptoApi: webcrypto });
check("Challenge yalnızca hash olarak D1'e yazılır",
  raw.prepare("SELECT challenge_hash FROM hero_trust_challenges").get().challenge_hash === inserted.challengeHash &&
  inserted.challengeHash !== challenge.id);

const [first, second] = await Promise.all([
  consumeChallenge(db, { challengeId: challenge.id, tenantId: "tenant-a", subjectId: "driver-1", now: now + 100, cryptoApi: webcrypto }),
  consumeChallenge(db, { challengeId: challenge.id, tenantId: "tenant-a", subjectId: "driver-1", now: now + 101, cryptoApi: webcrypto })
]);
check("Eşzamanlı iki tüketim denemesinden yalnızca biri başarılı", [first, second].filter(x => x.consumed).length === 1);
const wrongTenant = await consumeChallenge(db, { challengeId: challenge.id, tenantId: "tenant-b", subjectId: "driver-1", now: now + 200, cryptoApi: webcrypto });
check("Tenant uyuşmazlığı challenge tüketemez", wrongTenant.consumed === false);

const scoped = { id: "subject-bound-challenge-identifier-123456789", issuedAt: now - 1000, expiresAt: now + 60_000 };
await insertChallenge(db, { challenge: scoped, tenantId: "tenant-a", subjectId: "driver-2", now, cryptoApi: webcrypto });
const wrongSubject = await consumeChallenge(db, { challengeId: scoped.id, tenantId: "tenant-a", subjectId: "driver-1", now: now + 50, cryptoApi: webcrypto });
check("Subject uyuşmazlığı challenge tüketemez", wrongSubject.consumed === false);
const rightSubject = await consumeChallenge(db, { challengeId: scoped.id, tenantId: "tenant-a", subjectId: "driver-2", now: now + 60, cryptoApi: webcrypto });
check("Doğru tenant ve subject challenge'ı tüketebilir", rightSubject.consumed === true);

const expired = { id: "expired-challenge-identifier-123456789012345", issuedAt: now - 90_000, expiresAt: now - 1 };
let expiredRejected = false;
try { await insertChallenge(db, { challenge: expired, tenantId: "tenant-a", subjectId: "driver-1", now, cryptoApi: webcrypto }); }
catch { expiredRejected = true; }
check("Süresi dolmuş challenge kaydedilmez", expiredRejected);

const verify = {
  verificationId: "verification-1", challengeHash: inserted.challengeHash,
  tenantId: "tenant-a", subjectId: "driver-1", status: "manual_review",
  reasonCode: "liveness_not_confirmed", issuer: "inference-service",
  livenessModelVersion: "live-v1", faceModelVersion: "face-v1",
  evidenceIssuedAt: now, evidenceExpiresAt: now + 30_000, now
};
const unconsumed = { id: "unconsumed-challenge-identifier-1234567890", issuedAt: now - 1000, expiresAt: now + 60_000 };
const unconsumedRecord = await insertChallenge(db, { challenge: unconsumed, tenantId: "tenant-a", subjectId: "driver-3", now, cryptoApi: webcrypto });
let unconsumedWriteRejected = false;
try { await insertVerification(db, { ...verify, verificationId: "verification-unconsumed", challengeHash: unconsumedRecord.challengeHash, subjectId: "driver-3" }); }
catch { unconsumedWriteRejected = true; }
check("Tüketilmemiş challenge için inference kaydı oluşturulamaz", unconsumedWriteRejected);

await insertVerification(db, verify);
let replayInsertRejected = false;
try { await insertVerification(db, { ...verify, verificationId: "verification-2" }); }
catch { replayInsertRejected = true; }
check("Aynı challenge için ikinci doğrulama kaydı UNIQUE kısıtıyla engellenir", replayInsertRejected);

let invalidStatusRejected = false;
try { await insertVerification(db, { ...verify, verificationId: "verification-3", challengeHash: "other-hash", status: "approved_by_client" }); }
catch { invalidStatusRejected = true; }
check("İzin verilmeyen doğrulama durumu yazılamaz", invalidStatusRejected);

await insertAuditEvent(db, {
  eventId: "audit-1", tenantId: "tenant-a", subjectId: "driver-1",
  verificationId: "verification-1", eventType: "verification_recorded",
  reasonCode: "liveness_not_confirmed", now
});
const audit = raw.prepare("SELECT * FROM hero_trust_audit WHERE event_id = ?").get("audit-1");
check("Audit kaydı yalnızca olay ve karar metadata'sı tutar",
  audit?.event_type === "verification_recorded" && !("image" in (audit || {})) && !("identity_number" in (audit || {})));

raw.close();
process.exit(summary() ? 1 : 0);
