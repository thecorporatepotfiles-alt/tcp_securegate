# Integration points

The prototype is **software-first**. It ships no device drivers, needs no physical reader, intercom or camera, and contains **no barrier, turnstile or door commands and no automatic admission**. It sends no SMS, WhatsApp, email or push messages. Compatibility with any device, provider or product must not be claimed until that specific product has been integrated and tested, and the operator has approved it.

This document lists where a residential or office site would connect other systems, and describes the one integration boundary that exists in code today: the access-card reader adapter.

## Design principles

1. **Inputs feed the same pipeline.** A reader, camera or calling system is an input for the guard's workstation, never an independent authority. Whatever it reads goes through the same verification the gate screen uses, so every rule (card state, person status, validity, permitted hours, site, presence), alert, audit record and manual-review path applies unchanged.
2. **Verification stays separate from recording.** A read only identifies a record. Entry or exit is recorded as a separate step that a guard confirms, and denied results cannot be recorded.
3. **Outputs follow recorded events.** Anything that acts in the physical world (opening a barrier) or tells people something (a notification) is triggered by a recorded event or decision, never by a scan alone.
4. **Minimal personal data crosses the boundary.** Cards, tags and QR codes carry opaque identifiers. Personal data stays in the protected database, and data sent to providers is limited to what the purpose needs (see [SECURITY.md](SECURITY.md#before-using-real-personal-data)).

```
Card/tag ──► Reader ──► Adapter (normalize UID) ──► POST /api/gate/verify ──► result shown to guard
                                                                         └─► guard confirms ──► POST /api/gate/events
                                                                                                   │
                                                          (future) output adapters ◄── recorded event / decision
                                                          barrier, notifications, lockers
```

## Integration points for sites

| Integration | Purpose | In the prototype today | How it would connect |
|---|---|---|---|
| **Intercom, IVR or calling** (for example through a telephony provider) | Ask the unit to confirm a walk-in visitor when nobody answers in the app | The guard calls on the site's existing intercom or phone, then records a confirmation with the name of the person who confirmed (`POST /api/gate/visits/:id/confirm-intercom`). It is audited as approval method *intercom / phone*. No call is placed by the software. | An adapter places the call (or an IVR prompt) to the unit and, on a key-press answer, calls the same approval path with the provider's call reference. The approval keeps its own method so reports can tell app, intercom and IVR approvals apart. Calling needs host phone numbers, which the prototype does not collect, so notice and consent come first. |
| **WhatsApp, SMS or push notifications** | Tell hosts about walk-ins, deliveries and daily-help movement when the app is closed | In-app notifications only (`notifications` table, bell in the app) | A dispatcher sends new notification rows through an approved provider, with opt-in per host. Messages carry minimal text and a link that requires sign-in. They never contain pass tokens unless the host chose to send a pass. Approve and decline stay inside the signed-in app; a reply-to-approve design would need its own authentication and audit. |
| **Access-control readers** (RFID/NFC cards and tags) | Read residents', employees', staff and vendors' cards at gates and receptions | Mock reader per gate; manual card entry | Through the credential reader adapter described below. |
| **Boom barriers, turnstiles, flap gates, doors** | Open the physical barrier after an admitted movement | **Never actuated.** The prototype has no output to any barrier. | Only after a recorded entry or exit, an output adapter bound to the gate could send an open command to the barrier controller. Guards keep a manual override, and fail-safe behaviour and life-safety rules come from the barrier's own controller. Each command would be audited. This needs the operator's approval and on-site safety testing. |
| **ANPR cameras** | Read number plates at vehicle gates | **Not implemented.** Guards check plates against the register by eye and type them. | A plate read is normalized and sent to `POST /api/gate/verify` in vehicle mode with its own method value, and the guard confirms as now. Low-confidence or unmatched reads go to the guard or to manual review. Plate images would not be stored in SecureGate by default. |
| **CCTV / video management** | Find footage for a recorded event | No integration; no video is stored | Event references and server times could be passed to the video system as bookmarks. SecureGate would store no video. |
| **Parcel lockers** | Keep parcels left at the gate secure until collection | *Leave at the gate* and *collected* are recorded by people | A locker system reports deposit and pick-up, and the pick-up marks the held delivery collected with the locker reference. |
| **Society-management or accounting systems; tenant directories** | Keep units, occupants, residents, employees and parking slots in step | Units, people and host accounts are entered by site staff | A one-way import from the agreed system of record for units, occupants and people. Billing, payments and amenities stay out of SecureGate. |
| **Identity verification at office receptions** | Check a visitor's identity before a pass is issued | The ID check is a recorded step (who, when, note). No document data is collected. | An ID reader or verification service could report the result and its own reference. SecureGate would store that result, not the document number or image, unless the operator's policy requires otherwise. |
| **Identity provider (SSO) for staff accounts** | Sign-in for site managers, guards and the management office | Local accounts with password hashing and lockout | Standard single sign-on for staff and administrators, with multi-factor authentication. |

## Credential reader adapter (exists today)

- `server/src/integrations/credentialReader.ts` defines the integration boundary (`CredentialReaderAdapter`, `CredentialRead`, `ReaderStatus`) and a single `MockReaderAdapter`.
- `GET /api/integrations/readers` lists one **simulated** mock reader per gate (`simulated: true`).
- On the gate screen, the mock reader button ("tap card") fills in a sample card number and sends it with `method: "MOCK_READER"`. Manual entry sends `method: "CREDENTIAL"`.

Internally, cards and tags are *credentials*, and the verification mode for residents', employees' and site staff's cards is `PERSONNEL`. These are internal names; the interface says *access card / tag* and *resident*, *employee* or *site staff*.

### 1. Credential input

The card or tag carries only an **opaque identifier** (its UID). Personal information stays in the protected database.

```ts
interface CredentialRead {
  readerId: string;          // configured reader identifier, bound to one gate
  credentialNumber: string;  // UID as reported by the device
  technology: 'RFID_125KHZ' | 'MIFARE_13_56MHZ' | 'NFC' | 'MANUAL';
  deviceReadAt?: string;     // informational; server time is authoritative
}
```

`adapter.normalize(raw)` converts the device payload (for example a hex UID with separators) to the stored `credential_number` format.

### 2. Verification request

```http
POST /api/gate/verify
Content-Type: application/json
X-SG-Request: 1
Cookie: sg_session=…   (the signed-in guard's session)

{ "gateId": 3, "mode": "PERSONNEL", "input": "RF-8F3A21C4", "method": "MOCK_READER" }
```

A hardware adapter would use a new method value (for example `"READER"`) and a reader-to-gate binding checked on the server.

### 3. Verification response

```json
{
  "attemptId": 10412,
  "result": "VERIFIED",                  // or INVALID_CREDENTIAL, BLOCKED_CREDENTIAL, EXPIRED_CREDENTIAL, OUTSIDE_PERMITTED_HOURS, WRONG_LOCATION, …
  "label": "Verified",
  "message": "…",
  "subject": { "type": "PERSONNEL", "id": 52, "name": "Rohan Iyer", "reference": "…", "lines": [ … ] },
  "presence": { "state": "OUTSIDE", "since": "…", "locationName": "…" },
  "allowedActions": ["ENTRY"],
  "manualReviewEligible": false,
  "expiresAt": "2026-10-24T06:05:00.000Z",
  "simulated": true
}
```

The example values are illustrative and synthetic. `reference` is the person's member ID, and `locationName` is the site.

### 4. Event recording

Recording remains a separate step that the guard confirms:

```http
POST /api/gate/events
{ "attemptId": 10412, "eventType": "ENTRY", "idempotencyKey": "ik-…" }
```

### 5. Error handling

| Situation | Behaviour |
|---|---|
| Unknown, blocked, lost or expired card | `200` with the failure `result`; alert raised per configured rules; no movement possible |
| Repeated failures | `REPEATED_FAILED_VERIFICATION` alert after the configured threshold |
| Reader floods requests | `429` from the per-operator gate rate limit |
| Verification older than the TTL | `422 VERIFICATION_EXPIRED` on record |
| Device offline | Adapter reports `online: false`; guards fall back to manual entry (method `CREDENTIAL`), which is recorded as such |

### 6. Device status (where supported)

```ts
interface ReaderStatus {
  readerId: string; gateId: number; label: string; technology: ReaderTechnology;
  simulated: boolean; online: boolean; lastSeenAt: string | null; note: string;
}
```

## Checklist for integrating a device or provider

1. Obtain the operator's written approval for the device model and firmware (or the provider and service), and for its network placement and data flows.
2. Implement an adapter that only reads (no card write-back, no relay control) for input devices. Keep any output adapter separate, and trigger it only from recorded events.
3. Authenticate the device or provider (mutual TLS, a signed device key or signed webhooks) and bind it to a gate or site on the server.
4. Add a distinct verification or approval method (for example `READER`, `ANPR` or `IVR`), and record the device or provider reference with each attempt or approval.
5. Review the personal data involved (phone numbers, plate images, ID results), and update the privacy notice, retention periods and agreements before going live.
6. Test against the full automated suite plus device-specific tests (tamper, replay, offline, latency, failure modes).
7. Document the results before claiming compatibility.

Out of scope until separately approved: biometrics, automatic number-plate recognition, physical barrier commands, automatic admission, and any connection to live resident, employee or access-control systems.
