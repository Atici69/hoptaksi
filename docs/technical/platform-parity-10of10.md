# Hero Taksi — 10/10 Platform Parity Workstream

## Scope
Deliver one shared ride-safety and delegated-booking model to the passenger and driver experiences on Android, iOS, and web. Existing Android ride, reservation, stop, messaging, payment, and driver flows are compatibility baselines; do not replace working flows.

## Non-negotiable data and release constraints
- Work only on `feature/platform-parity-10of10` until review and CI pass.
- Never edit production SQLite/D1 data manually.
- Use additive, idempotent migrations only (`CREATE TABLE IF NOT EXISTS`, nullable/defaulted columns, indexes); no destructive DDL or data resets.
- Every new endpoint must authenticate the actor, enforce ride ownership/assigned-driver permissions, validate input, rate-limit sensitive actions, and write an audit event where appropriate.
- No production migration or deployment until isolated migration tests, regression tests, platform builds, and an explicit release review pass.
- Do not claim physical-device, APNs, emergency-call, or payment-provider validation from simulator/static tests.

## Work packages

### A. Delegated ride booking (hotel / company / family)
- Keep `created_by` (authenticated booker) separate from `passenger` (actual rider).
- Support booking purpose/type: personal, hotel, business, family.
- Capture rider name and optional contact number; do not expose booker credentials to driver.
- Driver sees pickup, rider display name, verified contact policy, and relevant accessibility/notes only.
- Booker receives trip status; rider receives trip details through an authorized SMS/push/link channel when available.
- Consent and privacy: do not reveal the rider's phone to the booker or driver by default; use masked contact/relay where supported.
- Audit creation, edits, cancellation, and who accessed the trip.
- Backward compatibility: existing personal booking payloads remain valid and default to the authenticated passenger.

### B. Strong pickup PIN
- Generate a cryptographically secure, per-ride PIN; store only a salted hash server-side.
- Return/display PIN only to the authenticated passenger or explicitly delegated rider.
- Require assigned driver authentication plus constant-time hash verification before transition to `riding`.
- Rate-limit attempts, expire PIN when ride ends/cancels, and support bounded passenger-authorized regeneration before ride start.
- Remove any alternate start path that bypasses verification, while preserving a controlled admin recovery path with audit log.
- Never include PIN in driver feed, logs, analytics, or public ride serialization.

### C. Trusted contacts and private live sharing
- Passenger manages a small trusted-contact list with explicit verification/consent.
- Create revocable, short-lived, unguessable share tokens scoped to one ride and read-only fields.
- Support direct share via native share sheet on Android/iOS/web; optional automatic notification only after recipient consent/channel setup.
- Revoke on ride end/cancel or user action; never expose account tokens or unrelated trip history.
- Keep current generic share action working as a fallback.

### D. Emergency and safety center
- Preserve the existing 112 dial action; never imply the app itself dispatches emergency services.
- Add a clear emergency flow with confirmation, location freshness display, ride/vehicle/driver summary, and trusted-contact alert where configured.
- Record an auditable safety event server-side with idempotency and minimal personal data.
- Add admin safety queue with role-based access, retention policy, and event status; do not expose sensitive records to ordinary operators.
- Handle offline/no-permission states honestly and show the user what was and was not sent.

### E. Route deviation and unusual-stop detection
- Compare fresh GPS samples against the active route/polyline when route data is available.
- Use configurable distance/time thresholds, accuracy checks, hysteresis, and cooldown to avoid false alarms.
- Distinguish GPS loss/jump from a real deviation; never label a passenger or driver as unsafe solely from one sample.
- Notify passenger and optionally trusted contact only after sustained threshold; offer dismiss/confirm-safe action.
- Log detection confidence and sample freshness; do not automatically call emergency services.

## Cross-platform parity
- Shared API contract and server-side state machine are the source of truth.
- Android and iOS use native location/background permission handling and platform notification APIs; web is best-effort while foregrounded.
- Localize all passenger/driver surfaces in Turkish, English, and Arabic (including RTL layout).
- iOS Live Activity is supplemental status UI, not the sole delivery channel.
- Accessibility: large tap targets, screen-reader labels, clear permission rationale.

## Required automated acceptance tests
1. Existing personal booking still works unchanged.
2. Hotel/company user can create a ride for a distinct passenger; unauthorized user cannot read/edit it.
3. Driver cannot start before correct PIN; wrong PIN attempts are rate-limited; correct PIN starts once.
4. PIN never appears in driver feed, public ride response, or logs.
5. Trusted-contact share token is ride-scoped, expires, and revokes; unrelated ride IDs return no data.
6. Emergency event is recorded once; 112 dial action remains distinct from in-app alert; offline/permission-denied UI is accurate.
7. Route deviation requires sustained, accurate samples; GPS jumps and stale samples do not trigger false alerts.
8. Existing reservation, stops, payments, messaging, cancellation, driver settlement, and Android flows regressions pass.
9. iOS passenger and driver simulator builds pass; physical-device permission, background location, APNs, and Dynamic Island checks remain separately tracked.
10. Isolated SQLite/D1 migration tests prove additive migration and existing rows remain intact.

## Release gate
A feature is not complete until server tests, Android tests/build, iOS passenger/driver builds, web regression tests, migration tests, and a documented manual device checklist pass. Production deploy remains a separate approved action.


## Verified baseline findings (2026-12-09)
- The driver status endpoint `POST /api/ride/status` accepts `riding` and calls `startTrip` after driver ownership/state checks, but the inspected block does not verify a pickup PIN.
- The passenger endpoint `POST /api/ride/start` passes `rideOwnerGate` and state checks, then calls `startTrip` without a PIN check in the inspected block.
- This means the PIN feature must be enforced centrally at the server state transition, not only in the UI. Both start routes must converge on one authorization/verification rule so neither client can bypass it.
- The general test workflow run `48389535951` completed successfully.
- iOS workflow run `48389535914`: static parity passed; passenger simulator build passed; driver simulator build was still queued at the last poll.
- No production database migration or deployment has been run as part of this workstream.
