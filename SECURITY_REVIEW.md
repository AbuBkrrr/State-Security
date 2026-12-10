# NISIP · Kano State mockup (v3.1): security review

Scope: `nisip-mockup.html`, a static UI mockup of a state security operating system. This review covers what the screens imply for the real system (security controls, privacy, and abuse risk) and what the mockup code itself should change before anyone builds from it.

The header name and state are now editable in the mockup (click "NISIP" or "Kano State"; Enter saves, Escape reverts). That edit is stored per browser only.

---

## 1. Critical: fix before anything else

| # | Finding | Why it matters | Replace with |
|---|---------|----------------|--------------|
| 1 | **All role views ship in the DOM.** Officer, Citizen, Admin, Oversight data is hidden with CSS, not withheld. | Anyone who opens devtools sees every role's data, including named citizens' NIN and phone numbers. | Server-side RBAC and ABAC: the API returns only what the caller's role, tenant, and case assignment allow. The UI never receives data it should not show. |
| 2 | **Mock data looks real.** Named "wanted" person with NIN, phone, plate, bank branch; named citizen with NIN. | Realistic personal data in a shared file can leak or be mistaken for real records. | Synthetic data only. Use clearly fake values (for example an 11-digit NIN that fails checksum, or reserved 555 numbers). Add a "SYNTHETIC DATA" banner. |
| 3 | **Single-click high-impact actions.** "APPROVE" for cross-state access, "APPROVE NPF integration", "Submit Correction", "Escalate", "Remote wipe", "Stealth SOS", Radio "Emergency". | No confirmation, reason, or second approver. Admin says "dual control", but the screens do not show it. | Step-up auth (re-enter password or FIDO2 key), mandatory reason, and two-person approval for cross-agency access, integration, and wipes. |
| 4 | **"Track" and "Alert nearest" on a wanted person** with no legal basis shown. | Location tracking of individuals is the most sensitive action in the product. | Require a case or warrant reference before any tracking. The system checks it and blocks the action without it. |
| 5 | **Biometric hit drives action.** 98.7% face match leads straight to "Track" and "Alert nearest". The mockup's own correction flow shows a person stopped in error. | A match is a lead, not an identity. Error rates vary by demographics and image quality. | Match is a lead only. Require human verification and a second source before any stop or track. Log the threshold, model version, and reviewer. |

## 2. Identity and access

- **MFA and session control.** The Admin and Command login shows no second factor. Add phishing-resistant MFA (FIDO2/WebAuthn) for all staff, and short sessions with idle timeout. Show the session expiry in the header.
- **Login abuse.** "intruder · LOGIN ❌ (3 attempts)" is logged but nothing happens. Add lockout or throttling after N attempts, alerts to the security team, and per-IP and per-account rate limits.
- **Identity collisions.** "CP Adebayo O.", "Watch Officer Adebayo O. Oluwafemi", and the audit line "Watch Adebayo SEARCH" make it unclear who did what. Use unique staff IDs everywhere, and show the ID in audit views.
- **Separation of duties.** The Super Admin can see and change everything. Split into roles that cannot grant themselves access, cannot edit the audit log, and cannot review their own actions.
- **Break-glass access.** For emergency access beyond normal rights, require a reason, notify oversight in real time, and auto-expire the access.
- **Self-search and relationship checks.** Block or flag officers who query their own name, family, or former partners.

## 3. Audit and integrity

- **"WORM-anchored" needs a mechanism.** Describe it: hash-chained entries, signed by the log writer's key, with periodic Merkle roots published to an independent party. The screen should show the last anchor hash and verification status, not just a timestamp.
- **WORM versus data protection.** Immutable logs that hold personal data conflict with erasure and retention rules under the Nigeria Data Protection Act 2023. Use crypto-shredding for personal fields (per-subject keys, destroyed on request) and keep the hash chain intact.
- **Corrections append, not overwrite.** "Flag as wrong" should add a correction event. It should never edit the original record.
- **Correction checkboxes default to checked.** Propagation to other agencies should be opt-in, one action at a time, with each recipient confirmed.
- **Log what matters.** Add search queries with purpose and case ID, export events, role changes, failed logins, device wipes, and federation grants. The current log shows backup and login events only.

## 4. Data protection and minimisation

- **Mask by default.** NIN, phone, and plate should show as `***-**-3210`. Reveal only with a purpose and an audit entry.
- **Search needs a purpose.** The "+ External (logged)" and "+ Federation" tags switch scope with one click. Require a case number and a purpose code before an external query runs.
- **Bulk-query detection.** Alert when one user runs many searches in a short time, or searches many names with no case link. The "44 unexplained accesses" row should trigger an alert, not sit in a monthly report.
- **Stale data.** "NPF central (2024-01-12)" is used as a live wanted source. Show record age, and block or warn on stale sources before any action.
- **Retention.** The officer card says "90 days" for tracking data. Show when deletion last ran and how it was verified.
- **Public portal.** Small-cell suppression: do not publish LGA or unit figures below a minimum count (for example n<10), or aggregates can point to individuals. Also check that no location or incident detail can be derived from the published numbers.

## 5. Field devices and observers

- **Device security.** Add MDM enrolment, device attestation, certificate-bound identity, encrypted storage, and auto-lock. Show OS version and jailbreak/root status on the fleet view.
- **Lost-device wipe.** "Remote wipe initiated 14:23" needs confirmation from the device, and an approver's name in the log. Show the state as "requested / pending / confirmed".
- **Duress.** Replace or add to the one-tap "Stealth SOS" with a duress PIN that looks like a normal unlock and sends a silent alert. Add a callback check so dispatch confirms the alert is real.
- **Offline queue.** "3 reports saved locally" must be encrypted at rest, expire after a set time, and be wiped on logout.
- **Field observers.** Observers are a protection risk. Add pseudonymous observer IDs, face and plate blurring for bystanders, metadata stripping, a hash and trusted timestamp at capture, and end-to-end encryption of the live stream. Tell observers their legal status and how to get help if they are threatened.
- **Tracking should stop at shift end.** The on-duty toggle should not keep tracking running when the officer is off duty. Show a hard stop time.
- **"Fatigue flag" from last dispatch.** Replace with the actual rostered hours. Inferring fatigue from the last dispatch time is not a reliable basis for ruling someone out of an incident.

## 6. Radio

- **Verify the encryption claim.** "AES-256" on screen needs the real algorithm, key length, and key management. Ask the radio vendor for the spec. Check rekeying when a radio is lost.
- **Emergency button.** Add hold-to-confirm (3 seconds) and a reason code. Log who pressed it and clear it with an acknowledgement.
- **Plain-text logs.** The radio log shows names, plates, and places. Store it encrypted and apply the same retention rules as the rest of the audit trail.

## 7. Federation and NPF

- **Approval is not enough.** A federation request needs: requesting agency, scope (fields and record types), legal basis, purpose, expiry date, and a second approver. "APPROVE" should show all of these before the button is enabled.
- **NPF as an untrusted zone.** Put the NPF sync and radio gateway behind separate network zones with mTLS and explicit allowlists. Do not let the NPF feed write to state records.
- **Read-only until approved** is the right default. Keep it, and show it as a permission level, not a note.

## 8. Complaints and oversight

- **Complainant identity.** Show the officer the complaint, not the complainant's identity. Keep the complainant's identity restricted to the oversight body. Add a retaliation check: if the complainant is an officer's subordinate or a citizen with a recent incident, flag it.
- **Fairness metrics.** The LGA equity panel is good. Keep it read-only for oversight, and do not link it to individual officer scores without a review step.

## 9. Mockup code (before anything is built from it)

- **Inline `onclick` handlers everywhere.** This blocks a strict Content Security Policy. Use `addEventListener` and set `script-src 'self'`, `default-src 'self'`, and `frame-ancestors 'none'`.
- **`innerHTML` with interpolated text** in `addRadioLog`. Radio text will come from other people. Use `textContent`.
- **No SRI on Font Awesome.** The CDN link is version 6.0.0-beta3 with no `integrity` attribute. Pin a current version with SRI, or self-host.
- **Icon names.** Some icons (for example `fa-broadcast`) may not match Font Awesome 6 names. Check each one.
- **Clickable `<span>`s.** Role tabs and buttons are not keyboard-focusable. Use `<button>` with ARIA roles for the tabs.
- **Internal notes in client code.** The console logs "Governor is a report consumer..." are design notes. Remove them.
- **No CSP, no security headers, no `frame-ancestors`** in the mockup. Add them in the real deployment.

## 10. Security metrics for the Admin screen

Replace uptime-only panels ("AI Engine 99.98%") with security posture: MFA coverage, failed logins (24h), open critical findings, patch age, key rotation age, last backup restore test, number of break-glass grants open, and last anchor verification.

## 11. Governance points to settle before build

These are not UI changes, but they decide what the screens may show:

- **Legal basis** for facial recognition, tracking, and cross-state sharing, and who signs off on it.
- **Oversight access** to tracking logs, and how long it lasts.
- **Governor and Trust Fund** as recipients of briefs, as the mockup describes. Define exactly what they can and cannot see.
- **Biometric governance:** bias testing across demographics, error-rate reporting, and a retention limit for face templates.
- **Incident response and breach notification** duties under the NDPA, with named owners.
- **Independent pen test and threat model** (for example STRIDE) before any pilot with real data.

---

## Priority order

1. Server-side RBAC, synthetic data, and step-up auth on high-impact actions (sections 1–2).
2. Purpose and case reference on every search and track, with human verification before action on biometric hits (sections 1 and 4).
3. Audit mechanism, masking, and bulk-query alerts (sections 3–4).
4. Device, observer, and radio controls (sections 5–6).
5. Federation dual approval and NPF zone separation (section 7).
6. Mockup code hardening and governance sign-off (sections 9 and 11).
