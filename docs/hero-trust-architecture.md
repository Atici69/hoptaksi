# HERO TRUST — Architecture and delivery gates

HERO TRUST is the first-party identity and liveness subsystem for the Hero Taksi passenger and driver applications.

## Current repository baseline

- Driver selfie capture exists, but the current Worker stores the encrypted image as `pending`; it does not perform liveness detection or face matching.
- Passenger TCKN handling currently validates the Turkish ID-number checksum and stores the value encrypted with a separate key. A checksum is not proof that the number belongs to the account holder and is not a query against the civil registry.
- Driver shift/rest enforcement is server-side. UI reminders may be muted independently, but the server-side fatigue/safety guard must not be silently bypassed in production.

## Shared architecture

1. **Capture clients** — native Android/iOS camera capture with explicit camera permission and consent.
2. **Challenge service** — short-lived, one-use server challenge; randomized liveness prompts; replay protection.
3. **Trusted inference runtime** — performs liveness and face comparison outside untrusted client JavaScript. The runtime must return signed, versioned evidence. Client-supplied scores are never accepted.
4. **Policy engine** — fail-closed decision: approve only when authenticated liveness and face-match evidence both pass; otherwise retry or send to exception review.
5. **Identity vault** — encrypt identity numbers and biometric templates separately; never return raw values to clients; strict access controls and short retention.
6. **Admin console** — show status, evidence provenance, reason codes and audit trail; raw biometric material is not shown by default.

## Passenger KYC boundary

- Local TCKN checksum validation can detect malformed numbers only.
- Official name/TCKN/identity status confirmation requires an authorized government interface or a legally permitted verification channel. HERO TRUST must not claim official verification when it has only performed checksum validation.
- KYC must be purpose-limited. Do not collect identity documents or biometrics unless necessary, with a valid legal basis, transparent notice and appropriate explicit consent where required.

## Automatic approval policy

Automatic approval is disabled until all of the following are true:
- A trusted inference runtime is deployed and reachable from the Worker through an authenticated private binding.
- Liveness and face-match models have documented versions, calibrated thresholds and demographic performance evaluation.
- The Worker verifies signed inference results, challenge freshness, one-time use and account binding.
- Replay, printed-photo, screen-replay, video-injection, low-light, occlusion and false-reject tests pass.
- KVKK assessment, retention/deletion rules, access logging and incident response are approved.

The current Worker runtime does not contain a trusted face-recognition/liveness inference engine. Do not replace this missing capability with client-side booleans or unconditional approval.

## Operating cost note

The policy code can be owned by Hero Taksi and avoid per-verification SaaS fees. Inference still needs compute. A self-hosted model avoids a third-party per-check provider but requires an owned server/compute environment, operations and security maintenance. No zero-cost or error-free guarantee is made.

## Delivery sequence

- Phase 1: common challenge, evidence contract, status model and tests (this foundation).
- Phase 2: authenticated inference runtime and model packaging.
- Phase 3: Worker routes, D1 migrations, passenger and driver client integration.
- Phase 4: admin console, retention automation, security and accessibility tests.
- Phase 5: staged device tests; no production auto-approval until all gates pass.
