# ADR-0018 — Unified profile-change sponsor OTP on Save

**Status:** Accepted (amended 2026-12-01 — first fill also OTP from 3.5.9)  
**Date:** 2026-11-24  
**Owners:** @principal-eng  
**Flag:** `ff.profile-change-sponsor-otp`

## Context

Profile already had separate coach/sponsor OTP flows for height, Community ID, and Community Position (plus self email KYC). Product needs one approval model:

1. **Home Profile** (and profile photo): gated **first fills** and **later changes** need coach approval from app **3.5.9+**.
2. **While-entering / field-collection** screens never ask coach OTP — first fills save immediately so onboarding is not blocked.
3. App **3.5.8**: Profile later changes need approval; first fill free.
4. Approval is requested only when the member taps **Save** on Profile (or Save Photo for an existing avatar).
5. Multiple gated updates in one Profile Save share **one** coach approval.

Gated fields: phone, height, health issues, community ID, community position, event translation languages, professional title, date of joining, about me, qualification, profile photo, initial weight. Email remains on self-ownership KYC for now (proving the new address); sponsor gate for email can be added later without changing this ADR’s Save batch pattern.

**Initial weight:** Display prefers coach-approved `team_table.InitialWeightKg` over the computed join-date / oldest log weight. Clients that omit `initialWeight` (pre–edit UI / missing version) keep legacy computed behaviour. Legacy removal for the override column is only after the column is live, unified Save OTP is required for all supported clients, and no workflow still depends on computed-only Initial Weight.

## Decision

1. New table `profile_change_requests_table` stores `PendingPayload` JSON + OTP hash (24h, max 5 attempts).
2. APIs: `POST /api/user/profile-change/request-otp` and `verify-otp`.
3. **Version routing (§5.1):**
   - `appVersion < 3.5.8` or missing → legacy (per-field OTP / immediate save).
   - `appVersion >= 3.5.8` and `< 3.5.9` with flag ON → unified Save OTP; **first fill free**; locked-field **changes** stripped and need OTP.
   - `appVersion >= 3.5.9` with flag ON → unified Save OTP; **first fills and changes** both stripped and need OTP.
4. On `POST /api/user/profile` for the active unified path: free/legacy first fills (3.5.8 only) apply immediately; OTP-gated keys are stripped. Response may include `needsProfileChangeOtp` / `deferredProfileChangeKeys`.
5. Flag is a kill switch; Play activation is automatic via `X-App-Version`. No manual flag ON after Play for first-fill OTP — routing uses `3.5.9+`.

### Legacy removal

- Remove 3.5.8 “first fill free” branch only after `APP_VERSION_MIN_REQUIRED ≥ 3.5.9` and no supported client still needs it.
- Remove per-field height / community-id / community-position OTP paths only after `APP_VERSION_MIN_REQUIRED ≥ 3.5.8`, no supported client still uses those endpoints, and unified traffic is verified.

Propose cleanup for human review — do not auto-delete by date.

## Consequences

- Backend can ship before Play lists 3.5.9; 3.5.8 binaries keep first-fill-free behaviour; older binaries keep per-field OTP.
- Community ID **first create** on 3.5.9+ uses the unified coach OTP (aligns with sponsor approval for empty → value).
- Large `profileImage` payloads use the same 10mb profile body limit on request-otp.
