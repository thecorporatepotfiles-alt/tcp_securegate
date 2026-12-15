# API reference

TCP SecureGate's web client talks to one JSON API under `/api`. The browser edition runs the same routes inside the page (see [BROWSER_EDITION.md](BROWSER_EDITION.md)). This reference follows the code in `server/src/routes/` and `server/src/services/`. Field names are those the server returns.

Examples use the synthetic demo dataset: Green Meadows Residency (Demo), site `GMR`, id 2; flat **A-1204 · Mehta family**, unit id 48, hosted by `gm.a1204` (Ananya Mehta) and `gm.a1204b` (Rohan Mehta); flat **A-1203 · Nair family**, which has no host account; the guard `gm.guard` at Main Gate (gate id 1). Ids, references and times in the examples come from a demo database and will differ in yours.

## Internal names

Some paths, fields and codes keep internal names from the data model. The interface never shows them; it uses the words on the left.

| Shown in the app | Internal name in the API |
|---|---|
| Site | `location`, `locationId`. The management office is a location of kind `HQ`; sites have kind `LOCATION` and a `siteType`. |
| Site Manager · Management Office Admin | Roles `LOCATION_ADMIN` · `HQ_ADMIN` |
| Unit (flat, villa, office, shop) | `unit`, `unitId`, `hostUnitId` (visits), `recipientUnitId` (deliveries) |
| People: residents, employees, site staff | `/api/personnel`, `personnelId`, permissions `personnel.view` / `personnel.manage`, subject type, register category and gate mode `PERSONNEL`, result code `INACTIVE_PERSONNEL` (*Person Inactive*), report key `personnel-movement` |
| Member ID | `memberCode` |
| Access card / tag | `/api/credentials`, `credential…` fields, permissions `credentials.*` |
| Staff & vendors (daily help, vendors, contractors) | `/api/contractors`, `contractor…` fields, subject type and gate mode `CONTRACTOR` |
| Agency / company | `/api/contractor-companies` |
| Temporary pass | `/api/temporary-access`, permissions `temp_access.*`, `TEMPORARY` |
| Approver of a visit | `approvingOfficerId`, `approvingOfficerName` |
| ID check before a pass is issued | `security-check`, `requiresSecurityCheck`, permission `visitors.security_check` |
| Allow in · Decline (deliveries) | `authorize` / `AUTHORIZED` · `reject` / `REJECTED` |
| Vehicle of the site or the management company | vehicle owner type `ESTABLISHMENT` |

## Conventions

### Requests and sessions

- Requests and responses are JSON (UTF-8, at most 100 kB). Endpoints need a signed-in session unless marked *public*.
- The session is the httpOnly cookie `sg_session` (`SameSite=Strict`; `Secure` when `SECURE_COOKIES` is on, the default in production), set by `/api/auth/login` or `/api/auth/demo-login`. It ends after the idle timeout (60 minutes in demo mode, 15 in production; `SESSION_IDLE_MINUTES`) or 12 hours in all (`SESSION_ABSOLUTE_HOURS`). Deactivating a user or changing their password revokes their sessions.
- **CSRF header.** Every request other than `GET`, `HEAD` and `OPTIONS` must carry `X-SG-Request: 1`, including sign-in. Without it the answer is `403 CSRF`. Browsers cannot add this header cross-site without a CORS preflight, which the API never grants, so it complements the `SameSite=Strict` cookie.
- Responses carry `Cache-Control: no-store`.
- Timestamps are ISO 8601 in UTC (`2026-10-24T06:00:00.000Z`). Dates (`YYYY-MM-DD`) and times (`HH:MM`) in requests are local to the configured time zone (`APP_TIMEZONE`, default `Asia/Kolkata`). Flags read from the database come back as `0`/`1` (for example `heldAtGate`, `requiresSecurityCheck`, `voided`).
- Rate limits: 1,200 API requests per minute per IP address; 20 sign-in attempts per 5 minutes per IP address (sign-in and demo sign-in); 120 calls a minute per user to `/gate/verify` and `/gate/events` together. Over the limit: `429 RATE_LIMITED` with `Retry-After`.

### Errors

Every error has the same shape:

```json
{ "error": { "code": "BAD_REQUEST", "message": "hostUnitId: Select the unit being visited", "details": { "fields": [ … ] } } }
```

| Status | Codes | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST`, `BAD_JSON` | Validation failed. `details.fields` lists `{ path, message }`; the message starts with the first field's path. |
| 401 | `UNAUTHENTICATED`, `SESSION_EXPIRED`, `ACCOUNT_DISABLED`, `INVALID_CREDENTIALS` | No valid session, or sign-in failed. |
| 403 | `FORBIDDEN`, `CSRF`, `INTERCOM_DISABLED`, `HOLD_DISABLED` | The caller lacks the permission, or a setting turns the action off. Denied requests are written to the audit trail (`access.denied`). |
| 404 | `NOT_FOUND` | The record does not exist **or is outside the caller's scope**; also an unknown endpoint. |
| 409 | for example `ALREADY_DECIDED`, `ALREADY_HELD`, `ALREADY_COLLECTED`, `COURIER_INSIDE`, `DUPLICATE_UNIT_CODE`, `ALREADY_INSIDE`, `CONSTRAINT` | Conflict with the current state or a duplicate. |
| 413 · 415 | `TOO_LARGE` · `UNSUPPORTED_MEDIA_TYPE` | Body over 100 kB · not plain UTF-8 JSON. |
| 422 | for example `INVALID_TRANSITION`, `WINDOW_PASSED`, `NOT_HELD`, `VERIFICATION_EXPIRED`, `GATE_INACTIVE` | The action is not possible in the record's current state. |
| 429 | `RATE_LIMITED` | Too many requests. |

### Lists and pagination

List endpoints return a page:

```json
{ "items": [ … ], "total": 1, "page": 1, "pageSize": 25 }
```

They accept `page` (from 1), `pageSize` (1–200, default 25), `q` (free-text search, at most 100 characters), `sort` (one of the keys listed for that endpoint; others are ignored), `dir` (`asc` or `desc`) and `locationId`. Reports allow `pageSize` up to 500 (default 50). Lookups and small lists (`/units/blocks`, `/lookups/*`, gate queues) return plain arrays.

### Scope and host privacy

- **Sites.** Every account is scoped to its sites: System Administrator, Management Office Admin and Committee Member / Auditor see all sites; everyone else sees the sites assigned to them. A `locationId` filter outside the caller's sites is refused with `403` ("You are not authorized for the selected site"). A record at another site, or another site named in a request body, answers `404`, so the API never confirms that it exists.
- **Permissions.** Each endpoint needs the permission shown in its table. Without it the answer is `403`.
- **Host privacy rule.** A host account (role `HOST`, linked to one unit through `users.unit_id`) acts for **its own unit only**:
  - It holds at most `visitors.view`, `visitors.create`, `visitors.approve` and `deliveries.acknowledge` (`HOST_PERMISSION_CEILING` in `shared/constants.ts`). Other grants are refused when roles are edited and ignored if present in the database.
  - It sees its unit's visits (`hostUnitId` = its unit) and deliveries (`recipientUnitId` = its unit). Records from before units existed are visible only when they name the account.
  - Another unit's or site's records answer **`404`**, whether they are read or acted on (naming another unit's account in a request gives `400`). Endpoints that need a permission it lacks (people, vehicles, staff & vendors, the units list, presence, register, dashboard, reports, alerts, exceptions, gate screens) answer **`403`**.
  - Notifications reach it only for its own unit. Site-wide notifications (deliveries waiting for a decision at the site, high-severity alerts, manual reviews) go only to site staff, never to accounts with a unit or the `HOST` role.

```http
GET /api/units/47            (as gm.a1204; unit 47 is A-1203, the neighbours)
→ 404 { "error": { "code": "NOT_FOUND", "message": "Unit not found" } }

GET /api/presence            (as gm.a1204)
→ 403 { "error": { "code": "FORBIDDEN", "message": "You do not have permission to perform this action" } }
```

## Session and configuration

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | *Public.* `{ ok, mode, time }` |
| GET | `/config` | *Public.* `{ appName, mode, demo, demoBanner, timezone, sessionIdleMinutes, demoAccounts }`. In demo mode `demoAccounts` lists `{ username, displayName, role, roleName, designation, locationName, unitCode }`, the walkthrough's accounts first; otherwise it is empty. |
| POST | `/auth/login` | *Public.* `{ username, password }`. Wrong username or password: `401 INVALID_CREDENTIALS` with the same message either way. After 8 failures the account is locked for 15 minutes. |
| POST | `/auth/demo-login` | *Public, demo mode only* (`404` otherwise). `{ username }` of an active demo account. |
| POST | `/auth/logout` | Revokes the session and clears the cookie. |
| GET | `/auth/me` | The signed-in user, permissions, sites with their gates, and option lists (see below). |
| POST | `/auth/change-password` | `{ currentPassword, newPassword }` (at least 10 characters with letters and digits). Signs out everywhere: `{ ok, reloginRequired: true }`. Demo accounts cannot change passwords in demo mode (`403`). |

`GET /auth/me` as `gm.a1204` (shortened):

```json
{
  "user": {
    "id": 13, "username": "gm.a1204", "displayName": "Ananya Mehta",
    "role": "HOST", "roleName": "Resident / Employee (Host)", "designation": "Resident (owner)", "department": "A-1204",
    "isDemo": true, "unitId": 48, "unitCode": "A-1204",
    "allLocations": false, "primaryLocationId": 2, "assignedGateId": null
  },
  "permissions": ["deliveries.acknowledge", "visitors.approve", "visitors.create", "visitors.view"],
  "locations": [
    { "id": 2, "code": "GMR", "name": "Green Meadows Residency (Demo)", "kind": "LOCATION", "siteType": "RESIDENTIAL",
      "gates": [ { "id": 1, "locationId": 2, "code": "GMR-MAIN", "name": "Main Gate", "gateType": "MAIN" }, … ] }
  ],
  "options": { "vehicleCategories": [ … ], "deliveryCategories": [ … ], "visitTransitions": { … },
               "requireSecurityCheck": false, "manualReviewEligible": [ … ], "verificationTtlSeconds": 300 },
  "session": { "idleMinutes": 60 }
}
```

`unitId` and `unitCode` are set only for host accounts. A client shows *My home* when `unitId` is set.

## Dashboard, presence and the register

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/dashboard?locationId&gateId&from&to&category` | `dashboard.view` | `{ filters, generatedAt, timezone, metrics[], totals, charts, recentEvents }`. Each metric is `{ key, label, value, link, tone, hint? }`; `link` opens the matching filtered list. `charts` has `activity` (hourly for up to 2 days, else daily), `locationActivity` (per site, for the management office's consolidated view), `gateActivity`, `visitStatus`, `deliveryActivity` and `verificationOutcomes`. Defaults to today. |
| GET | `/presence?category&state&gateId&q&locationId` | `presence.view` | Who is inside, from the latest valid entry or exit of each subject. `state=OUTSIDE` lists residents, employees and site staff not recorded inside (only with `category` empty or `PERSONNEL`). Sort: `since`, `name`, `category`. |
| GET | `/events?…` | `events.view` | The unified register (see below). |
| GET | `/events/:id` | `events.view` | An event with `link`, `corrections`, `attempt` (the verification it came from), `manualReview` and `canCorrect`. |
| POST | `/events/:id/void` | `events.correct` | `{ reason }` (at least 5 characters). The event stays in the register, marked voided; presence and visit status are re-derived. `409 ALREADY_VOIDED`. Returns `{ correctionId, reference, event }`. |
| POST | `/corrections/missing-event` | `events.correct` | `{ subjectType, subjectId, eventType, gateId, reportedOccurredAt, reason }`. Adds a marked correction entry (method `ADMIN_CORRECTION`). The subject must belong to one of the caller's sites; a missing exit is recorded at the site where the subject is inside (`409 NOT_INSIDE`, `INSIDE_ELSEWHERE`); a missing entry only at a site the subject belongs to (`422 WRONG_LOCATION`). |

Register categories (`category`): `PERSONNEL` (residents, employees and site staff), `VISITOR`, `CONTRACTOR`, `VENDOR`, `SERVICE` (daily help), `TEMPORARY`, `DELIVERY`, `VEHICLE`.

### Register filters, including unit and block

`GET /events` accepts `category`, `subjectType`, `subjectId`, `eventType` (`ENTRY`, `EXIT`), `gateId`, `operatorId`, `outcome` (`RECORDED`, `RECORDED_AFTER_REVIEW`, `CORRECTION_ENTRY`, `VOIDED`), `from`, `to`, `q` (reference, name, member ID or reference, driver reference), `locationId`, and:

- `unitId`: activity linked to one unit, that is its people, its visitors, the staff & vendors who serve it, its vehicles and its deliveries.
- `block` (with `locationId`): the same for every unit of a block. The block is matched at the caller's sites, or only at `locationId` when given. A block name that exists at more than one of those sites answers `400` ("locationId: Tower A is a block name at more than one site. Select the site."), so always send the `locationId` that `/units/blocks` returns with the block.

Sort: `recordedAt` (default, newest first), `category`, `gate`, `eventType`. Each row has `link` to the subject's page.

```http
GET /api/events?block=Tower%20A&locationId=2&pageSize=1      (as gm.manager)
→ 200 { "items": [ { "reference": "EV-2026-0003626", "eventType": "ENTRY", "subjectType": "DELIVERY", "category": "DELIVERY",
                     "subjectName": "Zoya Trivedi", "subjectReference": "DL-2026-00136", "subjectOrganization": "QuickBasket (Demo)",
                     "locationName": "Green Meadows Residency (Demo)", "gateName": "Service Gate", "verificationMethod": "REFERENCE",
                     "outcome": "RECORDED", "operatorName": "Suresh Yadav", "voided": 0, "link": "/deliveries/136", … } ],
        "total": 307, "page": 1, "pageSize": 1 }
```

## Gate operations

All endpoints in this section need `gate.operate` unless noted, and work only at gates of the caller's sites (`404` otherwise; an inactive gate gives `422 GATE_INACTIVE`).

| Method | Path | Notes |
|---|---|---|
| POST | `/gate/verify` | Check a card, pass, reference or plate. Rate-limited. |
| POST | `/gate/events` | Record an entry or exit from a successful check. Rate-limited. |
| GET | `/gate/:gateId/home` | Counts and options for the gate screen. |
| GET | `/gate/:gateId/recent` | `{ events, attempts }`: the gate's last 40 recorded events and checks. |
| GET | `/gate/:gateId/visitors` | Today's visitor queue (see [Walk-ins](#walk-in-by-unit)). |
| GET | `/gate/:gateId/deliveries` | Open deliveries at the site, including parcels held at the gate and not yet collected. |
| GET | `/gate/:gateId/hosts?unitId` | Accounts that can approve visitors, narrowed to one unit's hosts plus site staff when `unitId` is given (a unit at another site: `400`). Rows as in [Lookups](#lookups). |
| GET | `/gate/:gateId/recipients?unitId` | Accounts a delivery can be addressed to, narrowed the same way. |
| GET | `/gate/:gateId/alerts` | Unresolved alerts at the gate's site (`alerts.view`). |
| GET | `/gate/:gateId/demo-samples` | *Demo mode only* (`404` otherwise). Simulated-scanner samples. |
| POST | `/gate/walk-in` | Register a visitor who arrived without an invitation, by unit. |
| POST | `/gate/visits/:id/arrive` | `{ gateId }`. Mark an invited visitor as arrived. |
| POST | `/gate/visits/:id/confirm-intercom` | Record the unit's confirmation by intercom or phone. |
| POST | `/gate/deliveries` | Register a delivery arriving at the gate. |
| POST | `/gate/deliveries/:id/arrive` | `{ gateId, courierName?, courierPhone? }`. Record the arrival of an expected delivery; the courier fields fill in a courier who was not known in advance. |
| POST | `/gate/deliveries/:id/depart` | `{ gateId, reason? }`. Record the courier leaving. |
| POST | `/gate/vehicles` | Register a vehicle that is not in the register. |
| POST | `/gate/manual-reviews` | Refer a denied check to the site office. |

### Verify and record

`POST /gate/verify` `{ gateId, mode, input, method? }` identifies a record. It **never** records movement by itself.

| `mode` | Shown as | `input` |
|---|---|---|
| `PERSONNEL` | Resident / employee card | Card or tag number (`CREDENTIAL`, `MOCK_READER`), or a member ID (`REFERENCE`, which needs a manual review) |
| `VISITOR` | Visitor pass | Pass QR token `SGV1.…` (`QR`) or visit reference `VR-…` (`REFERENCE`) |
| `CONTRACTOR` | Staff & vendors | QR token `SGC1.…`, card number or reference `CW-…` |
| `TEMPORARY` | Temporary pass | QR token `SGT1.…` or reference `TA-…` |
| `VEHICLE` | Vehicle | Number plate (`PLATE`) |
| `DELIVERY` | Delivery | Delivery reference `DL-…` |

The response is `{ attemptId, mode, method, result, label, tone, message, subject, presence, allowedActions, manualReviewEligible, expiresAt, gate, simulated: true }`:

- `subject` is `{ type, id, category, name, reference, subtitle, lines[] }` or `null`. `lines` are label/value pairs for the guard: a visitor shows **Unit** (`A-1204 · Mehta family`) and **Approval** (for example `Confirmed by intercom / phone (Smita Nair)`); staff & vendors show **Units served**. For a `WRONG_LOCATION` result only the *Site*, *Registered at* and *Card / tag* lines are kept (a delivery keeps none), so another site's details are not shown.
- `result` is one of `VERIFIED`, `INVALID_CREDENTIAL`, `INACTIVE_CREDENTIAL`, `BLOCKED_CREDENTIAL`, `LOST_CREDENTIAL`, `EXPIRED_CREDENTIAL`, `INACTIVE_PERSONNEL`, `INACTIVE_RECORD`, `EXPIRED_ACCESS`, `REVOKED_ACCESS`, `NOT_YET_VALID`, `OUTSIDE_PERMITTED_HOURS`, `WRONG_LOCATION`, `INVALID_PASS`, `EXPIRED_PASS`, `CANCELLED_PASS`, `NOT_APPROVED`, `ALREADY_USED`, `UNREGISTERED_VEHICLE`, `BLOCKED_VEHICLE`, `MANUAL_REVIEW_REQUIRED` or `NOT_FOUND`. `label` is the text the gate shows (`RESULT_INFO` in `shared/constants.ts`).
- `allowedActions` (`ENTRY`, `EXIT`) is empty unless the result permits recording. `expiresAt` is when the check stops being usable (`gate.verificationTtlSeconds`, default 300 s).

`POST /gate/events` `{ attemptId, eventType, idempotencyKey?, notes?, driverReference?, purpose?, sponsoringDepartment?, linkedSubjectType?, linkedSubjectId? }` records `ENTRY` or `EXIT` from the caller's own check and returns `{ duplicate, event, presence }`. Repeating the same `idempotencyKey` (8–80 characters) or `attemptId` returns the first event with `duplicate: true`. The record's state is checked again when an entry is recorded. Main refusals:

| Status | Code | When |
|---|---|---|
| 409 | `ALREADY_INSIDE` · `NOT_INSIDE` · `INSIDE_ELSEWHERE` | Duplicate entry · exit without an entry · inside at another site (the first two also raise an alert) |
| 409 | `RECORD_CHANGED` · `VISIT_STATE` · `DELIVERY_STATE` | The card, person, staff record, pass, vehicle, visit or delivery changed after the check |
| 409 | `IDEMPOTENCY_CONFLICT` · `REVIEW_PENDING` | Key used by another operator · manual review still pending |
| 422 | `ACTION_NOT_PERMITTED` · `VERIFICATION_EXPIRED` · `NO_SUBJECT` | The check does not allow this action · is too old · identified nothing |

An entry or exit of a visitor notifies the visit's host and the unit's hosts (`VISITOR_ENTERED`, `VISITOR_EXITED`). An entry or exit of daily help or a vendor notifies the hosts of the units they serve (`STAFF_ENTERED`, `STAFF_EXITED`, for example "Kamala Bai (Maid) entered at Service Gate", link `/home`) when `staff.notifyUnitsOnMovement` is on.

### Gate home

`GET /gate/:gateId/home` returns `{ gate, generatedAt, options, insideByCategory, counts }`:

- `options`: `{ allowIntercomConfirmation, allowHoldAtGate }`, from the settings of the same names, so the screen offers only what is allowed.
- `counts`: `eventsToday`, `failuresToday`, `visitorsWaiting`, `visitorsExpectedToday`, `deliveriesOpen`, `parcelsHeld` (held at the gate, not collected), `openAlerts` (`null` without `alerts.view`), `myPendingReviews`, `myApprovedReviews`.

### Walk-in by unit

`POST /gate/walk-in` `{ gateId, visitor: { fullName, company?, phone?, email? }, hostUnitId, hostUserId?, purpose, destination?, departureTime, vehicle?: { registration, category?, makeModel? }, notes? }`

- `hostUnitId` is required at sites with a site type (`400 hostUnitId: Select the unit being visited`) and must be a unit at the gate's site (`400`). The guard finds it with [`/lookups/units`](#unit-lookup).
- `hostUserId`, if sent, must be a host account of the unit (`400`). By default the host is the unit's first host account, or the site office (the site's first Site Manager) for a unit without one.
- `destination` defaults to the unit (`Flat A-1204, Tower A`, `Villa V-12`, `Office B2-305, Building 2`, `Shop S-04`). `departureTime` must be later today.
- The visit is created as `HOST_NOTIFIED` and every active host account of the unit gets `VISITOR_ARRIVED`. If the unit has no host account but a member of the site staff approves visitors, that person becomes the approver and is notified; otherwise the visit is confirmed by intercom (`decisionRoute: "GATE"`).

```http
POST /api/gate/walk-in
X-SG-Request: 1

{ "gateId": 1, "visitor": { "fullName": "Ravi Kumar" }, "hostUnitId": 48, "purpose": "Electrician visit", "departureTime": "15:00" }

→ 200
{ "id": 184, "reference": "VR-2026-00184", "status": "HOST_NOTIFIED", "source": "WALK_IN",
  "visitorName": "Ravi Kumar", "visitorCompany": null, "hostName": "Ananya Mehta",
  "destination": "Flat A-1204, Tower A", "purpose": "Electrician visit",
  "expectedArrival": "2026-10-24T06:00:00.000Z", "expectedDeparture": "2026-10-24T09:30:00.000Z", "arrivedAt": "2026-10-24T06:00:00.000Z",
  "hostUnitId": 48, "hostUnitCode": "A-1204", "hostUnitOccupant": "Mehta family",
  "approvalMethod": null, "intercomConfirmedBy": null, "unitHostCount": 2, "decisionRoute": "UNIT", "vehicleRegistration": null }
```

This shape, the *gate summary*, is also returned by `arrive` and `confirm-intercom`. `GET /gate/:gateId/visitors` returns the same fields for today's queue: visitors waiting, inside or overdue, and today's expected and approved visitors (at most 100). `unitHostCount: 0` tells the guard the unit has no app account and must be called.

`POST /gate/visits/:id/arrive` `{ gateId }` moves an `EXPECTED` visit to `ARRIVED` and then `HOST_NOTIFIED`, and notifies the unit's hosts. For an `APPROVED` visit it records the arrival and tells the unit's hosts that the visitor is at the gate, once; repeating it changes nothing and notifies nobody again. Other statuses: `422 INVALID_TRANSITION`.

### Intercom confirmation

When nobody answers in the app, or the unit has no app account, the guard calls the unit and records who confirmed. It is an explicit, audited approval (`visit.intercom_confirm`), never a bypass.

`POST /gate/visits/:id/confirm-intercom` `{ confirmedBy, note?, gateId? }`

- `confirmedBy`: the person who confirmed, 2–80 characters. `note`: at most 500 characters.
- Only for a visit at the guard's site (`404` otherwise; also when `gateId` is at another site) that is waiting at the gate: `ARRIVED`, `HOST_NOTIFIED` or `WAITING`. It works whatever the `decisionRoute`.
- The visit becomes `APPROVED` with `approvalMethod: "INTERCOM"` and `intercomConfirmedBy`; the pass is issued (after the ID check, if one is required) and the unit's hosts get `VISIT_APPROVED`.
- Errors: `403 INTERCOM_DISABLED` (setting `visit.allowIntercomConfirmation` off), `409 ALREADY_DECIDED`, `422 INVALID_TRANSITION`, `422 WINDOW_PASSED`. Hosts get `403`.

```http
POST /api/gate/visits/185/confirm-intercom
X-SG-Request: 1

{ "confirmedBy": "Smita Nair", "gateId": 1 }

→ 200 { "id": 185, "reference": "VR-2026-00185", "status": "APPROVED", "hostUnitCode": "A-1203", "hostUnitOccupant": "Nair family",
        "unitHostCount": 0, "approvalMethod": "INTERCOM", "intercomConfirmedBy": "Smita Nair", "decisionRoute": null,
        "passNumber": "VP-2026-00185", … }

(the same request again)
→ 409 { "error": { "code": "ALREADY_DECIDED", "message": "A decision has already been recorded for this visit." } }
```

### Deliveries at the gate

- `POST /gate/deliveries` takes the body of [`POST /deliveries`](#deliveries) with `gateId`, and records the arrival at once. The site setting `delivery.requireAuthorization` (on by default) puts it in `AWAITING_AUTHORIZATION` and notifies the recipient, the sponsor, every host of the unit and the site staff who decide deliveries (`DELIVERY_ARRIVED`); otherwise it is `AUTHORIZED` at once.
- `POST /gate/deliveries/:id/arrive` `{ gateId, courierName?, courierPhone? }` records the arrival of an `EXPECTED` delivery. A courier name or phone given here replaces what was stored (useful when the unit did not know the courier). One the unit registered itself becomes `AUTHORIZED` with the note "Expected by the unit; no further decision needed".
- `POST /gate/deliveries/:id/depart` `{ gateId, reason? }` records the courier leaving (with an exit event if the courier was recorded inside). A received or held parcel becomes `DEPARTED`; one that was not received becomes `RETURNED` and needs a `reason`. `409 ALREADY_DEPARTED`.
- Guards decide deliveries themselves only when `gate.guardCanAuthorizeDelivery` is on. Holding at the gate and marking collection are under [Deliveries](#deliveries).

### Vehicles at the gate

`POST /gate/vehicles` `{ gateId, registration, category, makeModel?, colour?, ownerType?, ownerName?, notes? }` adds an unknown vehicle as `PENDING` (`ownerType` `VISITOR`, `CONTRACTOR`, `DELIVERY` or `OTHER`, the default). A pending vehicle needs authorization or a manual review before it can enter. `409 DUPLICATE_VEHICLE` if the plate is registered.

### Manual reviews

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/gate/manual-reviews` | `gate.operate` | `{ attemptId, requestedAction: ENTRY \| EXIT, note }` (note at least 5 characters). Only for the caller's own check, and only for results in `gate.manualReviewEligible` (`422 NOT_ELIGIBLE`; never for `VERIFIED`, and by default not for blocked or lost cards). One per check (`409 DUPLICATE_REVIEW`). |
| GET | `/manual-reviews?status&mine` | `gate.manual_review` or `gate.operate` | Operators see only their own requests. |
| GET | `/manual-reviews/:id` | as above | |
| POST | `/manual-reviews/:id/decide` | `gate.manual_review` | `{ decision: APPROVED \| DECLINED, note }`. The requester cannot decide their own review (`403`). An approval permits exactly one movement of the requested kind within `gate.manualReviewValidityMinutes`. |

### Demo samples

`GET /gate/:gateId/demo-samples` (demo mode only) returns `[{ mode, method, label, expected, input }]`, built from the live database at the gate's site: visitor passes (valid, inside, used, expired, cancelled, forged, for another site), a visit awaiting the unit's approval, cards (active, inside, blocked, lost, replaced, of someone who moved out, from another site, unknown), staff passes (within and outside permitted hours, expired, inactive, from another site), temporary passes, vehicles (registered, inside, blocked, pending, unregistered) and a delivery allowed in. `expected` is the result label the check will return. Records of another site are labelled without naming them: *Card from another site*, *Vendor registered at another site*, *Pass issued for &lt;site&gt;*.

## Units

Units are flats, villas, offices and shops (`unitType` `FLAT`, `VILLA`, `OFFICE`, `SHOP`) in a block, tower or building of a site. `status` is `OCCUPIED` or `VACANT`. By default `units.view` is held by every role except `HOST`, and `units.manage` by System Administrator, Management Office Admin and Site Manager. Guards see units only at their own site.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/units?locationId&q&block&unitType&status` | `units.view` | Page of unit rows. Sort: `code`, `occupant`, `block`, `status`, `unitType`, `location`. |
| GET | `/units/blocks?locationId` | `units.view` | `[{ block, units, locationId }]` |
| GET | `/units/:id` | `units.view`, or the unit's own host | Unit row plus sections (see below). |
| GET | `/lookups/units?locationId&q` | `units.view` | Up to 15 units for walk-ins and deliveries. |
| POST | `/units` | `units.manage` | Create a unit. |
| PATCH | `/units/:id` | `units.manage` | Change a unit (not its site). |

A **unit row** is `{ id, code, block, floor, number, unitType, occupantName, status, locationId, locationName, siteType, parkingSlots, notes, peopleCount, hostCount, vehicleCount, staffCount, createdAt, updatedAt }`. `q` matches the code, also without the dash (`a1204` finds `A-1204`), or the occupant name.

### Unit detail

`GET /units/:id` returns the row plus `hosts[{ userId, name }]` and `canManage`, always, and these sections. Each section needs its own permission, or being the unit's own host; a section the caller may not see is `null`.

| Section | Rows | Needs |
|---|---|---|
| `people` | `{ id, name, personType, relationship, memberCode, status, presenceState }` | `personnel.view` |
| `vehicles` | `{ id, registration, category, makeModel, colour, parkingSlot, authorizationStatus, presenceState }` | `vehicles.view` |
| `staff` | `{ id, reference, name, category, role, companyName, status, windowStart, windowEnd, allowedDays, validUntil, presenceState }` | `contractors.view` |
| `recentVisits` | Up to 10 `{ id, reference, visitorName, status, source, visitDate, expectedArrival, approvalMethod }` | `visitors.view_all` |
| `recentDeliveries` | Up to 10 `{ id, reference, company, category, status, arrivedAt, heldAtGate, collectedAt }` | `deliveries.view` |

`presenceState` (`INSIDE`, `OUTSIDE` or `null`) is `null` without `presence.view`. **Guards** therefore get the unit, its counts and its hosts, which is what the gate needs, and `null` for every section: not who lives there, who is home or the unit's history. A host may open only its own unit; any other unit, at its site or elsewhere, is `404`.

```http
GET /api/units/48            (as gm.guard)
→ 200 { "id": 48, "code": "A-1204", "block": "Tower A", "floor": 12, "number": "1204", "unitType": "FLAT",
        "occupantName": "Mehta family", "status": "OCCUPIED", "locationId": 2, "locationName": "Green Meadows Residency (Demo)",
        "siteType": "RESIDENTIAL", "parkingSlots": "B1-059, B1-060", "notes": null,
        "peopleCount": 4, "hostCount": 2, "vehicleCount": 1, "staffCount": 2, …,
        "people": null, "hosts": [ { "userId": 13, "name": "Ananya Mehta" }, { "userId": 14, "name": "Rohan Mehta" } ],
        "vehicles": null, "staff": null, "recentVisits": null, "recentDeliveries": null, "canManage": false }
```

### Unit lookup

`GET /lookups/units?locationId&q` returns up to 15 `{ id, code, block, unitType, occupantName, status, locationId, hostCount, hosts[{ userId, name }] }` at the caller's sites, the exact code first, then codes starting with the text.

```http
GET /api/lookups/units?locationId=2&q=a1204      (as gm.guard)
→ 200 [ { "id": 48, "code": "A-1204", "block": "Tower A", "unitType": "FLAT", "occupantName": "Mehta family", "status": "OCCUPIED",
          "locationId": 2, "hostCount": 2, "hosts": [ { "userId": 13, "name": "Ananya Mehta" }, { "userId": 14, "name": "Rohan Mehta" } ] } ]
```

### Create and update

`POST /units` `{ locationId, block, floor?, number, code, unitType, occupantName?, status? (default OCCUPIED), parkingSlots?, notes? }`; `PATCH /units/:id` takes the same fields except `locationId`, all optional. The code (letters, digits, spaces, `-` and `/`) is stored upper-case and is unique per site (`409 DUPLICATE_UNIT_CODE`). A site outside the caller's scope answers `404`; the management office cannot hold units (`400`). Both are audited (`unit.create`, `unit.update`) and return the unit detail.

## My home

`GET /me/home` gives a host account everything about **its own unit** in one call. Accounts without a unit get `404` ("Home unit not found").

```jsonc
{
  "unit": { "id": 48, "code": "A-1204", "block": "Tower A", "floor": 12, "unitType": "FLAT", "occupantName": "Mehta family",
            "status": "OCCUPIED", "locationId": 2, "locationName": "Green Meadows Residency (Demo)", "siteType": "RESIDENTIAL",
            "parkingSlots": "B1-059, B1-060" },
  "hosts": [ { "userId": 13, "name": "Ananya Mehta" }, { "userId": 14, "name": "Rohan Mehta" } ],
  "options": { "autoApproveHostInvites": true, "allowHoldAtGate": true },

  // Visits of the unit awaiting a decision: EXPECTED, ARRIVED, HOST_NOTIFIED or WAITING (at most 50)
  "pendingApprovals": [ { …V, "createdByName": "Suresh Yadav", "decisionRoute": "UNIT", "canDecide": true, "canAcknowledge": true } ],

  // Deliveries at the gate: ARRIVED or AWAITING_AUTHORIZATION, or held at the gate and not yet collected
  "deliveriesAtGate": [ { "id": 133, "reference": "DL-2026-00133", "status": "AWAITING_AUTHORIZATION", "category": "PARCEL",
                          "company": "ParcelGo (Demo)", "courierName": "Ritu Oberoi", "description": "Small parcel", "itemCount": 1,
                          "arrivedAt": "…", "receivedAt": null, "gateName": "Service Gate", "heldAtGate": 0, "collectedAt": null,
                          "canDecide": true, "canHold": true, "canCollect": false } ],

  // APPROVED visits from today to today + 7 days
  "upcomingVisits": [ { …V, "hasPass": 1 } ],
  // Visitors INSIDE or OVERDUE
  "visitorsInside": [ { …V } ],

  // Daily help and vendors serving the unit, with today's attendance
  "staffToday": [ { "contractorId": 2, "name": "Kamala Bai", "role": "Maid", "category": "SERVICE", "companyName": "Independent (Demo)",
                    "status": "ACTIVE", "windowStart": "08:00", "windowEnd": "12:00", "allowedDays": "1111111", "validUntil": "2027-09-22",
                    "inside": false, "firstEntryAt": null, "lastExitAt": null } ],

  // Active residents or employees of the unit
  "household": [ { "id": 12, "name": "Ananya Mehta", "personType": "RESIDENT", "relationship": "Owner",
                   "memberCode": "GMR-R-00012", "status": "ACTIVE", "presence": "INSIDE" } ],
  "vehicles": [ { "id": 8, "registration": "DM 18 VU 3465", "category": "CAR", "makeModel": "Compact SUV", "colour": "White",
                  "parkingSlot": "B1-059", "authorizationStatus": "AUTHORIZED", "presence": "INSIDE" } ],

  // The 20 latest entries and exits of the unit's people, visitors, staff, vehicles and deliveries, newest first
  "recentActivity": [ { "id": 3575, "reference": "EV-2026-0003575", "eventType": "EXIT", "subjectType": "CONTRACTOR", "subjectId": 1,
                        "category": "SERVICE", "subjectName": "Sunita Devi", "gateName": "Service Gate", "recordedAt": "…", "voided": 0 } ]
}
```

`V` (a visit row on *My home*) is `{ id, reference, status, source, visitorName, visitorCompany, purpose, visitDate, expectedArrival, expectedDeparture, arrivedAt, enteredAt, hostName, approvalMethod, vehicleRegistration }`.

- `canDecide` is true when the unit decides the visit (its approver is one of the unit's host accounts, or this account), the account holds `visitors.approve`, and it did not register the visit itself (unless self-approval is allowed). `canAcknowledge` is true for `HOST_NOTIFIED`.
- `canDecide` and `canHold` on a delivery are true while it awaits a decision (`canHold` also needs `allowHoldAtGate`); `canCollect` is true for a held parcel.
- `presence` is `INSIDE` or `OUTSIDE` (`OUTSIDE` also when nothing has been recorded yet).

## People and access cards

People are residents and employees (who belong to a unit) and site staff (who belong to a team). The path and permissions keep the internal name `personnel`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/personnel?locationId&q&status&presence&personType&unitId&department&credential` | `personnel.view` | Page. `q` matches name, member ID, unit code, occupant, team or an exact card number. `credential` is `ASSIGNED` or `NONE`. Sort: `name`, `memberCode`, `unit`, `personType`, `status`, `updatedAt`, `location`. |
| GET | `/personnel/departments` | `personnel.view` | Team names of site staff at the caller's sites, for filters and forms. |
| GET | `/personnel/:id` | `personnel.view` | Detail with `authorizedLocations`, `credentials` (with `credentials.view`), `events` (movement history) and `canManage`. |
| POST | `/personnel` | `personnel.manage` | Create (audited). |
| PATCH | `/personnel/:id` | `personnel.manage` | Partial update; fields not sent are kept. |
| POST | `/personnel/:id/status` | `personnel.manage` | `{ status: ACTIVE \| INACTIVE, reason }`. `409 NO_CHANGE`. |

A row has `{ id, memberCode, fullName, personType, unitId, unitCode, unitBlock, unitOccupant, relationship, designation, department, locationId, locationName, status, statusReason, accessValidFrom, accessValidUntil, notes, activeCredential, presenceState, presenceSince, presenceLocation, createdAt, updatedAt }`. `activeCredential` is masked (`RF-…91C5`).

`POST /personnel` `{ memberCode, fullName, personType, unitId?, relationship?, designation?, department?, locationId, authorizedLocationIds?, accessValidFrom?, accessValidUntil?, notes? }`:

- `personType` is `RESIDENT`, `EMPLOYEE` or `SITE_STAFF`. Residents and employees need a `unitId` at their own site (`400` otherwise, with one message whether the unit is unknown or at another site); site staff must not have one and use `department` for their team. Changing a person to site staff drops the unit.
- `memberCode` (letters, digits, `-`, `/`) is stored upper-case and is unique (`409 DUPLICATE_MEMBER_CODE`). The demo uses `GMR-R-00012` (resident), `…-E-…` (employee) and `…-S-…` (site staff).
- `relationship` is free text: `Owner`, `Tenant` or `Family member` for residents, `Employee` for employees.
- Sites in `authorizedLocationIds` must be within the caller's scope. An edit keeps authorizations for sites the editor cannot see.

### Access cards and tags

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/credentials?locationId&q&status&type&holderType&temporary` | `credentials.view` | Page. Sort: `issuedAt`, `status`, `holder`, `number`. |
| GET | `/credentials/:id` | `credentials.view` | Detail with `history`, `recentUse` (last 20 checks) and `canManage`. |
| POST | `/credentials` | `credentials.manage` | `{ holderType: PERSONNEL \| CONTRACTOR, holderId, credentialNumber, credentialType, validFrom?, validUntil?, temporary?, reason? }`. `credentialType`: `RFID_CARD`, `NFC_CARD`, `NFC_TAG`, `TEMPORARY_CARD`. A temporary card needs `validUntil`. |
| POST | `/credentials/:id/status` | `credentials.manage` | `{ action: BLOCK \| REPORT_LOST \| DEACTIVATE \| REACTIVATE, reason }`. A blocked or lost card raises an alert when it is presented at a gate. |
| POST | `/credentials/:id/replace` | `credentials.manage` | `{ newCredentialNumber, credentialType, reason, markOldAs?: REPLACED \| LOST \| BLOCKED, validUntil? }`. Retires the old card and links the new one. |

A card number can be issued only once (`409 DUPLICATE_CREDENTIAL`); a holder has at most one active permanent and one active temporary card (`409 ACTIVE_CREDENTIAL_EXISTS`); cards go only to active records (`422 HOLDER_INACTIVE`). Card numbers are masked in the audit trail.

## Visitors

A visit is for a unit at sites with a site type. Visit rows and details carry `hostUnitId`, `hostUnitCode`, `hostUnitOccupant`, `hostUnitBlock`, `hostUnitType`, `approvalMethod`, `intercomConfirmedBy` and `decisionRoute`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/visits?…` | `visitors.view` or `visitors.view_all` | Page (see filters below). |
| GET | `/visits/waiting-list?locationId&date` | as above | `{ date, generatedAt, counts, groups }` with groups `expected`, `arrived`, `awaitingAuthorization`, `awaitingHostAcknowledgement`, `approvedNotInside`, `inside`, `overdue`, `completed`. |
| POST | `/visits` | `visitors.create` | Invite or register a visitor. |
| GET | `/visits/:id` | as for the list | Detail. |
| GET | `/visits/:id/pass` | as for the list | The QR pass. |
| POST | `/visits/:id/approve` | `visitors.approve` | `{ reason? }` |
| POST | `/visits/:id/reject` | `visitors.approve` | `{ reason }` (at least 3 characters) |
| POST | `/visits/:id/security-check` | `visitors.security_check` | The ID check: `{ note }`. Issues the pass. |
| POST | `/visits/:id/cancel` | `visitors.create` or `visitors.manage` | `{ reason }`. Revokes an active pass. |
| POST | `/visits/:id/acknowledge` | `visitors.view` or `visitors.view_all` | `HOST_NOTIFIED` → `WAITING` ("seen, deciding"). |

Who sees what: with `visitors.view_all` (Site Managers, the management office and the committee), every visit at the caller's sites; a host, its unit's visits; another account without a unit, the visits it hosts, registered or must approve. Guards act on visits at their gate's site for gate actions without directory access.

### List filters

`GET /visits` accepts `status`, `statusGroup` (`AWAITING_AUTHORIZATION`, `ACTIVE`, `CLOSED`), `from`, `to` (visit date), `source` (`PRE_REGISTERED`, `WALK_IN`), `unitId`, `mine=true` (the caller hosts or registered it, or it is for the caller's unit), `approvalQueue=true` (awaiting a decision and assigned to the caller or to the caller's unit, excluding visits only the gate can confirm), `q` (reference, visitor name or company, destination, host name, unit code or occupant) and `locationId`. Sort: `expectedArrival` (default, newest first), `visitorName`, `status`, `reference`, `createdAt`, `unit`. A host asking for another unit's `unitId` gets an empty page.

### Invite or register a visitor

`POST /visits` `{ locationId, hostUnitId?, hostUserId?, approvingOfficerId?, visitorId? | visitor: { fullName, company?, phone?, email? }, purpose, destination?, visitDate, arrivalTime, departureTime, vehicle?, notes?, requiresSecurityCheck?, hostDepartment? }`

- **The unit.** Site staff must send `hostUnitId` at sites with a site type (`400 hostUnitId: …`). A host invites for its own unit, the default; another unit, or a site other than its own, gives `404`. `hostUserId` must be a host account of the unit (`400`). `destination` defaults from the unit (`Flat A-1204, Tower A`).
- **Dates.** `visitDate` from today to 90 days ahead; `departureTime` after `arrivalTime` and not already past.
- **Visitor record.** `visitorId` must be a visitor the caller can already see through a visit at its sites (`404`). A visitor sent by name and phone is reused only under the same condition; otherwise a new visitor record is created, so details entered for another unit or site are never attached or disclosed.
- **ID check.** `requiresSecurityCheck: true` adds the ID check; it cannot waive `visit.requireSecurityCheck` when that is on.
- **Auto-approval.** With `visit.autoApproveHostInvites` on (the default), a host's invite for its own unit comes back `APPROVED` with `approvalMethod: "AUTO_HOST_INVITE"` and an active pass (after the ID check, if one is required).
- **Otherwise the approver** is, in order:
  1. `approvingOfficerId` if sent. It must hold `visitors.approve` at the site and must not be a host of another unit (`400`); choosing yourself gives `400` unless `visit.allowSelfApproval` is on.
  2. Another host account of the unit that may approve (the host chosen, if eligible), never the requester unless self-approval is allowed.
  3. A member of the site staff assigned to the site who holds `visitors.approve`. In the default configuration nobody qualifies (Site Managers do not hold `visitors.approve`), so this step applies only when an administrator grants it, for example to Site Managers.
  4. Nobody in the app: the visit is confirmed by intercom when the visitor arrives (`decisionRoute: "GATE"`), and stays with its host (the site office for a unit without an app account). If `visit.allowIntercomConfirmation` is off, this case is refused: `400 approvingOfficerId: Nobody can approve this visit in the app…`.
- **Notifications.** `VISIT_APPROVAL_REQUESTED` goes only to accounts that can decide: every host of the unit who may approve (except the requester) for `UNIT`, the approver for `APPROVER`. For `GATE` nobody is asked, and the host's `VISIT_CREATED_FOR_HOST` says the visit will be confirmed by intercom.
- **Response:** the visit detail plus `pass` (the newest pass row, without its token, or `null`).

```http
POST /api/visits                (as gm.a1204)
X-SG-Request: 1

{ "locationId": 2, "visitor": { "fullName": "Priya Shah" }, "purpose": "Dinner",
  "visitDate": "2026-10-24", "arrivalTime": "19:00", "departureTime": "22:00" }

→ 200 { "id": 183, "reference": "VR-2026-00183", "status": "APPROVED", "source": "PRE_REGISTERED",
        "visitorName": "Priya Shah", "hostName": "Ananya Mehta", "destination": "Flat A-1204, Tower A",
        "hostUnitId": 48, "hostUnitCode": "A-1204", "hostUnitOccupant": "Mehta family", "hostUnitBlock": "Tower A", "hostUnitType": "FLAT",
        "approvalMethod": "AUTO_HOST_INVITE", "intercomConfirmedBy": null, "decisionRoute": null,
        "history": [ … ], "approval": { "decision": "APPROVED", … }, "passes": [ … ], "events": [], "permissions": { … },
        "pass": { "passNumber": "VP-2026-00183", "status": "ACTIVE", "singleUse": 1,
                  "validFrom": "2026-10-24T12:30:00.000Z", "validUntil": "2026-10-24T17:30:00.000Z", … } }
```

### Decision routes and approval methods

`decisionRoute` says who can decide a visit that awaits approval. It is computed on every read, so it changes if, for example, a second host account is added, and it is `null` once the visit is decided or closed. Labels are in `VISIT_DECISION_ROUTE_LABEL`.

| `decisionRoute` | Meaning |
|---|---|
| `UNIT` | Any host account of the unit decides in the app (*Awaiting the unit's decision*). |
| `APPROVER` | The assigned approver (`approvingOfficerName`) decides in the app. |
| `GATE` | Nobody can approve it in the app; the guard confirms it with the unit by intercom at the gate (*To be confirmed by intercom at the gate*). Show this label instead of the approver's name. |

| `approvalMethod` | Shown as | Recorded when |
|---|---|---|
| `AUTO_HOST_INVITE` | Host invite (auto-approved) | A host invites a guest for its own unit and auto-approval is on |
| `HOST` | Approved by host | A host of the unit approves in the app |
| `INTERCOM` | Confirmed by intercom / phone | The guard records the unit's confirmation (`intercomConfirmedBy` names who confirmed) |
| `STAFF` | Approved by site staff | Anyone else approves (an assigned site-staff approver) |

### Approve, reject, cancel, acknowledge, ID check

- **Approve / reject.** Allowed for the assigned approver, or for **any** active host of the unit when the assigned approver is one of the unit's hosts. The person who registered the visit cannot decide it (`403`) unless `visit.allowSelfApproval` is on. One decision per visit (`409 ALREADY_DECIDED`); `422 INVALID_TRANSITION` outside the awaiting statuses and `422 WINDOW_PASSED` when the visit window is over. Approval issues the pass unless an ID check comes first, and notifies the host, the unit's hosts and the requester (`VISIT_APPROVED`; `VISIT_REJECTED` with the reason). A rejected visit never produces a valid pass.
- **Cancel.** The unit's hosts, the visit's host, the person who registered it, or `visitors.manage`.
- **Acknowledge.** The unit's hosts, the visit's host or `visitors.manage`. It notifies the assigned approver only when the route is `APPROVER`.
- **ID check** (`/security-check`). For an `APPROVED` visit that requires it: `422 NOT_PENDING` otherwise, `409 ALREADY_DONE` if recorded. Issues the pass and notifies (`VISIT_PASS_READY`).

`GET /visits/:id` returns the row with `history`, `approval`, `passes`, `events` and `permissions: { canApprove, selfApprovalBlocked, canAcknowledge, canSecurityCheck, canCancel, canViewPass }`, which reflect the rules above.

`GET /visits/:id/pass` returns `{ passNumber, status, singleUse, validFrom, validUntil, visitReference, visitorName, visitorCompany, hostName, locationName, destination, visitStatus, token, qrSvg, simulated: true }` for the unit's hosts, the visit's host, the requester, the approver or `visitors.manage` (`403` for others; `404` before a pass exists). The token is an opaque signed value, `SGV1.<nonce>.<mac>`. A scan only identifies the pass; entry still needs verification and an explicit recording step.

Visit statuses: `EXPECTED`, `ARRIVED`, `HOST_NOTIFIED`, `WAITING` (awaiting a decision), `APPROVED`, `INSIDE`, `OVERDUE`, `EXITED`, `REJECTED` (*Declined*), `CANCELLED`, `EXPIRED`. Transitions are configurable (`visit.transitions`) and enforced by the server; `INSIDE` and `EXITED` are reached only through recorded movement.

## Deliveries

Delivery rows and details carry `recipientUnitId`, `recipientUnitCode`, `recipientUnitOccupant`, `recipientUnitBlock`, `heldAtGate` (0/1), `collectedAt`, `collectedByName` and `collectedByUser`, besides the courier, recipient, timestamps and `presenceState` of the courier.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/deliveries?…` | `deliveries.view`, `deliveries.manage` or `deliveries.acknowledge` | Page. Hosts see their unit's deliveries. |
| POST | `/deliveries` | `deliveries.manage`, `gate.operate` or `deliveries.acknowledge` | Register a delivery (rules below). |
| GET | `/deliveries/:id` | as for the list, or `gate.operate` | Detail with `history`, `events` and `permissions`. |
| POST | `/deliveries/:id/authorize` | see below | *Allow to my door.* `{ note? }` |
| POST | `/deliveries/:id/reject` | see below | *Decline.* `{ reason }` |
| POST | `/deliveries/:id/hold-at-gate` | see below | *Leave at the gate.* `{ note? }` |
| POST | `/deliveries/:id/collected` | see below | A held parcel was picked up. `{ collectedByName? }` |
| POST | `/deliveries/:id/acknowledge` | the unit's hosts, recipient or sponsor, or `deliveries.manage` | Confirm receipt of an `AUTHORIZED` delivery: `{ receivedByName?, note? }`. Not proof of inspection. |
| POST | `/deliveries/:id/cancel` | `deliveries.manage`, or the unit for its own expected delivery | `{ reason }` |

`GET /deliveries` accepts `status`, `statusGroup` (`AWAITING_COMPLETION`, `OPEN`, `CLOSED`), `category`, `from`, `to`, `mine=true`, `unitId`, `heldAtGate=true` (held and not yet collected) or `false`, `q` (reference, company, courier, recipient, unit code or occupant) and `locationId`. Sort: `arrivedAt`, `status`, `company`, `reference`, `unit`.

### Registering a delivery

`POST /deliveries` `{ locationId?, gateId?, arrivedNow?, category, company, courierName, courierPhone?, vehicleRegistration?, recipientUnitId?, recipientUserId?, recipientName?, recipientDepartment?, sponsorUserId?, description, itemCount, expectedAt?, requiresAuthorization?, notes? }`

- **Site staff** send `recipientUnitId` at sites with a site type (`400`). `recipientName` defaults to the unit's occupant and `recipientDepartment` to the unit code. Guards register arrivals only (`POST /gate/deliveries`); the site office can also register expected deliveries. Staff can add the decision step but never waive `delivery.requireAuthorization`.
- **A host** registers an `EXPECTED` delivery for its own unit only: another unit or site gives `404`, and `gateId` or `arrivedNow` give `403`. `requiresAuthorization` defaults to `false` and `recipientUserId` to the host, so on arrival it becomes `AUTHORIZED` with no further decision.
- A recipient or sponsor must be an active user at the site and must not be a host of another unit (`400`).
- `category` must be one of `delivery.categories` (`PARCEL`, `FOOD`, `GROCERY`, `DOCUMENTS`, `LARGE_ITEM`, `OTHER` by default).

### The unit's choices

| Action | Allowed for | Result |
|---|---|---|
| Allow to my door (`authorize`) | A host of the unit (or the recipient or sponsor) with `deliveries.acknowledge`; `deliveries.authorize`; a guard when `gate.guardCanAuthorizeDelivery` is on | `ARRIVED`/`AWAITING_AUTHORIZATION` → `AUTHORIZED`; the courier is then verified at the gate and enters. Notifies `DELIVERY_AUTHORIZED`. |
| Decline (`reject`) | The same | → `REJECTED` with the reason. |
| Leave at the gate (`hold-at-gate`) | On a delivery still awaiting a decision: the same as *allow*. On an `AUTHORIZED` delivery: also any site staff (`deliveries.manage`, `deliveries.authorize`, `gate.operate`). | → `RECEIVED` with `heldAtGate: 1` (recorded as allowed first if undecided). The courier then departs to `DEPARTED` with no reason needed. Notifies `DELIVERY_HELD`. |
| Collected (`collected`) | A host of the unit, `gate.operate` or `deliveries.manage` | Sets `collectedAt` and `collectedByName` (default: the caller's name). Audited (`delivery.collected`); notifies `DELIVERY_COLLECTED`. |

`hold-at-gate` errors: `403 HOLD_DISABLED` (`delivery.allowHoldAtGate` off), `403` without the authority above, `409 ALREADY_HELD`, `409 COURIER_INSIDE` (the courier is recorded inside with the parcel), `422 INVALID_TRANSITION`. `collected` errors: `422 NOT_HELD`, `409 ALREADY_COLLECTED`. A held parcel stays on the gate queue and on *My home* until collected; after `delivery.heldUncollectedHours` (48) the scheduled checks raise a `HELD_PARCEL_UNCOLLECTED` alert.

`permissions` on the detail is `{ canAuthorize, canReject, canHoldAtGate, canCollect, canAcknowledge, canCancel }` and mirrors these rules.

```http
POST /api/deliveries/164/hold-at-gate      (as gm.a1204; delivery for A-1204 awaiting a decision)
X-SG-Request: 1

{ "note": "Will pick up tonight" }

→ 200 { "id": 164, "status": "RECEIVED", "heldAtGate": 1, "receivedByName": "Held at the gate", "collectedAt": null, …,
        "permissions": { "canAuthorize": false, "canReject": false, "canHoldAtGate": false, "canCollect": true,
                         "canAcknowledge": false, "canCancel": false } }

POST /api/deliveries/164/collected      (as gm.a1204)
→ 200 { "id": 164, "status": "RECEIVED", "heldAtGate": 1, "collectedAt": "2026-10-24T06:00:00.000Z", "collectedByName": "Ananya Mehta", … }
```

Delivery statuses: `EXPECTED`, `ARRIVED` (*At the gate*), `AWAITING_AUTHORIZATION` (*Awaiting Decision*), `AUTHORIZED` (*Allowed In*), `RECEIVED`, `DEPARTED` (*Completed*), `REJECTED` (*Declined*), `CANCELLED`, `RETURNED`. Transitions are configurable (`delivery.transitions`).

## Staff & vendors

Daily help (cooks, maids, drivers, nannies), vendors and contractors share one module. The path keeps the internal name `contractors`. `category` is `SERVICE` (*Daily help / service staff*), `VENDOR` or `CONTRACTOR`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/contractor-companies?category&q` | `contractors.view` or `contractors.manage` | Agencies and companies with `peopleInScope` and `insideNow`. |
| POST | `/contractor-companies` | `contractors.manage` | `{ name, category, contactName?, contactPhone?, contactEmail?, status?, notes? }`. `409 DUPLICATE_COMPANY`. |
| PATCH | `/contractor-companies/:id` | `contractors.manage` | A Site Manager cannot change a company that also has staff at other sites (`403`). |
| GET | `/contractors?locationId&q&unitId&category&companyId&status&validity&presence` | `contractors.view` | Page. `validity` is `CURRENT`, `EXPIRED` or `UPCOMING`; `q` also matches the codes of units served. Sort: `name`, `company`, `validUntil`, `reference`. |
| GET | `/contractors/:id` | `contractors.view` | Detail with `units`, `attendanceToday`, `credentials`, `events`, `temporaryAccess` and `canManage`. |
| POST | `/contractors` | `contractors.manage` | Create (below). |
| PATCH | `/contractors/:id` | `contractors.manage` | Partial update, plus `status` (`ACTIVE`, `INACTIVE`, `CANCELLED`) with a required `statusReason`. A cancelled record cannot be reactivated. |
| GET | `/contractors/:id/pass` | `contractors.manage` | `{ reference, fullName, companyName, locationName, validFrom, validUntil, token, qrSvg, simulated }` (token `SGC1.…`). |
| POST | `/contractors/:id/pass/reissue` | `contractors.manage` | New QR; the previous one stops working. |

`POST /contractors` `{ companyId, fullName, category?, phone?, sponsoringDepartment, sponsorUserId?, purpose, locationId, validFrom, validUntil, windowStart? (08:00), windowEnd? (18:00), allowedDays? ("1111100", seven 0/1 flags from Monday), notes?, unitIds? }`

- `unitIds` are the **units served** (up to 30), all at the record's site (`400` otherwise). `PATCH` replaces them when sent. Moving a record that serves units to another site needs new `unitIds`, or `[]` (`400` otherwise).
- Rows and details include `units[{ id, code, occupantName }]`. The detail adds `attendanceToday: { firstEntryAt, lastExitAt, inside }`, from today's recorded movement with voided events left out.
- Entries and exits notify the hosts of the units served (`STAFF_ENTERED`, `STAFF_EXITED`; setting `staff.notifyUnitsOnMovement`).
- Checks at the gate refuse expired, cancelled and inactive records and entries outside the permitted days and hours (`OUTSIDE_PERMITTED_HOURS`, which can be referred for manual review).

## Temporary passes

For movers, interior works crews, long-stay guests and staff covering at another site.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/temporary-access?locationId&q&effectiveStatus&holderType` | `temp_access.view` | Page. `effectiveStatus` is `ACTIVE`, `UPCOMING`, `EXPIRED` or `REVOKED`. Sort: `validUntil`, `holder`, `createdAt`. |
| GET | `/temporary-access/:id` | `temp_access.view` | Detail with `events` and `canManage`. |
| POST | `/temporary-access` | `temp_access.manage` | `{ locationId, holderType: PERSONNEL \| CONTRACTOR \| INDIVIDUAL, personnelId?, contractorId?, holderName?, holderOrganization?, holderPhone?, reason, sponsoringDepartment?, validFrom, validUntil }`. At most 31 days. A person or staff record must be active and within the issuer's sites; an individual needs `holderName`. |
| GET | `/temporary-access/:id/pass` | `temp_access.manage` | QR pass (token `SGT1.…`). |
| POST | `/temporary-access/:id/revoke` | `temp_access.manage` | `{ reason }`. `409 ALREADY_REVOKED`. |

## Vehicles

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/vehicles?locationId&q&category&authorizationStatus&presence&ownerType&unitId` | `vehicles.view` | Page. `q` matches the plate (spaces ignored), make and model, owner name, parking slot or unit code. Sort: `registration`, `category`, `updatedAt`, `presenceSince`. |
| GET | `/vehicles/:id` | `vehicles.view` | Detail with `authorizedLocations`, `events`, `linkedVisits`, `linkedDeliveries` and `canManage`. |
| POST | `/vehicles` | `vehicles.manage` | Register (below). `409 DUPLICATE_VEHICLE`. |
| PATCH | `/vehicles/:id` | `vehicles.manage` | Partial update with an optional `reason`; an authorization change is audited as `vehicle.authorization.change`. |

`POST /vehicles` `{ registration, category, makeModel?, colour?, ownerType, personnelId?, contractorId?, ownerName?, locationId, authorizationStatus? (default PENDING), authorizedUntil?, authorizedLocationIds?, notes?, unitId?, parkingSlot? }`

- `unitId` links a resident's or employee's vehicle to a unit at its registered site (`400` otherwise); `parkingSlot` is free text (`B1-059`). Rows carry `unitId`, `unitCode` and `parkingSlot`.
- `ownerType`: `PERSONNEL` (resident, employee or site staff; needs `personnelId`), `VISITOR`, `CONTRACTOR` (needs `contractorId`), `DELIVERY`, `ESTABLISHMENT` (internal code for a vehicle of the site or the management company) or `OTHER`.
- `category` must be one of `vehicle.categories` (`CAR`, `TWO_WHEELER`, `TAXI`, `DELIVERY_VEHICLE`, `GOODS_VEHICLE`, `SITE_VEHICLE` by default). `authorizationStatus`: `AUTHORIZED`, `PENDING`, `NOT_AUTHORIZED`, `BLOCKED`.
- Vehicle movement is recorded separately from the people in the vehicle. There is no automatic number-plate recognition: plates are checked against the register (`mode: VEHICLE`).

## Alerts, exceptions and shift handover

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/alerts?locationId&q&status&statusGroup&severity&type&gateId&from&to` | `alerts.view` | Page. `statusGroup=UNRESOLVED`. Sort: `lastSeenAt`, `severity`, `status`, `type`; by default open first. |
| GET | `/alerts/:id` | `alerts.view` | Detail with `history` and the triggering check (`attempt`). |
| POST | `/alerts/:id/acknowledge` | `alerts.acknowledge` | `{ note? }`. `409 ALERT_STATE` unless open. |
| POST | `/alerts/:id/resolve` | `alerts.resolve` | `{ note }` (at least 3 characters). The underlying record is never deleted. |
| GET | `/exceptions?locationId&q&status&statusGroup&category&mine` | `exceptions.view` | Page. Sort: `createdAt`, `status`, `category`. |
| GET | `/exceptions/:id` | `exceptions.view` | Detail with `history` and `canManage`. |
| POST | `/exceptions` | `exceptions.manage` | `{ locationId, category, title, description, relatedType?, relatedId?, relatedReference?, responsibleRole?, responsibleUserId? }`. The responsible user must be active at the site. |
| POST | `/exceptions/:id/status` | `exceptions.manage` | `{ status, note? }`. `OPEN` → `UNDER_REVIEW` or `RESOLVED`; `UNDER_REVIEW` → `RESOLVED` or back to `OPEN`. Resolving needs a note of at least 5 characters. |
| POST | `/exceptions/:id/assign` | `exceptions.manage` | `{ responsibleRole?, responsibleUserId? }`. |
| GET | `/handover/summary?locationId` | `handover.manage` or `exceptions.view` | Open items at the site for the shift handover. |
| GET | `/handovers?locationId` | `handover.manage` or `exceptions.view` | Page of handovers with `summary` and `canAcknowledge`. |
| POST | `/handovers` | `handover.manage` | `{ locationId, gateId?, shiftLabel, handedOverTo?, notes? }`. The incoming user must be active at the site and not the caller. |
| POST | `/handovers/:id/acknowledge` | `handover.manage` | Not by the outgoing user (`422 SELF_ACK`); a handover addressed to someone only by them (`422 NOT_RECIPIENT`). `409 ALREADY_ACKNOWLEDGED`. |

Alert types: `INVALID_CREDENTIAL`, `EXPIRED_CREDENTIAL`, `BLOCKED_CREDENTIAL`, `CANCELLED_PASS`, `INVALID_QR`, `WRONG_LOCATION`, `REPEATED_FAILED_VERIFICATION`, `VISITOR_OVERSTAY`, `UNCLOSED_VISIT`, `INCONSISTENT_EVENT`, `INCOMPLETE_DELIVERY_ACK`, `HELD_PARCEL_UNCOLLECTED` (*Parcel at the gate not collected*) and `UNRESOLVED_ADMIN_RECORD`. Each can be switched on or off, with a severity, in `alerts.rules`. Repeats of the same alert are merged (`occurrenceCount`). High and critical alerts notify the site staff who resolve alerts.

## Reports and CSV export

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/reports` | `reports.view` | Definitions: `[{ key, title, description, group, columns, filters, dateFiltered, sortable }]`. |
| GET | `/reports/:key?from&to&locationId&gateId&category&status&unitId&block&q&sort&dir&page&pageSize` | `reports.view` | `{ key, title, columns, items, total, page, pageSize }` (`pageSize` up to 500, default 50). |
| GET | `/reports/:key/export?…` | `reports.export` | The same filters as CSV: `text/csv`, file name `securegate-<key>-<local date>.csv`, header `X-Row-Count`, at most 50,000 rows. Cells that could run as spreadsheet formulas are neutralised. Every export is audited (`report.export`) with its filters. |

`filters` tells the client which filters a report takes: `gate`, `category` and `status` (allowed values) and `unit`:

- `unit: "subject"`: movement reports, narrowed to the movement of the unit's (or block's) people, visitors, staff serving it, vehicles and deliveries, as in the register.
- `unit: "column"`: reports whose rows belong to a unit (visits by `hostUnitId`, deliveries by `recipientUnitId`).

Both kinds take `unitId`, or `block` with `locationId` (the same ambiguity rule as the register: `400` without `locationId` when the block name exists at more than one site in scope).

| Key | Title | Unit filter |
|---|---|---|
| `daily-movement` | Daily entry and exit | subject |
| `personnel-movement` (internal key) | Residents, employees & staff movement | subject |
| `contractor-movement` | Contractor movement | subject |
| `vendor-visits` | Daily help & vendor visits | subject |
| `vehicle-movement` | Vehicle movement | subject |
| `visitor-register` | Visitor register (with an *Approved by* column, `approvalMethod`) | column |
| `active-visitors` | Active visitors (not date-filtered) | column |
| `overdue-visits` | Overdue visits | column |
| `delivery-activity` | Delivery activity (with *Held at gate* and *Collected*) | column |
| `temporary-access` | Temporary passes | — |
| `denied-verifications` | Failed gate checks | — |
| `gate-activity` | Gate-wise activity | — |
| `location-activity` | Site-wise activity (the management office's comparison of sites) | — |
| `credential-history` | Access card history (needs `credentials.view`) | — |
| `admin-exceptions` | Exceptions | — |
| `audit-history` | Audit trail (needs `audit.view`) | — |

## Audit trail

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/audit/record?entityType&entityId` | `audit.view` | Up to 100 entries for one record: `{ id, createdAt, actor, actorRole, action, outcome, metadata }`. Entries without a site are shown only to all-sites accounts. |
| GET | `/audit/verify` | `audit.view` | Re-computes the hash chain: `{ ok, checked, brokenAtId }`. |

The audit trail is append-only (database triggers block updates and deletes) and hash-chained. It records sign-ins and sign-outs, changes to records and settings, denied requests, exports and system checks, without passwords or tokens. Examples of actions: `visit.request.create`, `visit.approve`, `visit.walk_in.register`, `visit.intercom_confirm`, `delivery.hold_at_gate`, `delivery.collected`, `unit.create`, `unit.update`, `movement.entry`, `movement.correction.void`, `report.export`, `settings.update`, `role.permissions.update`, `access.denied`. The full trail is also the `audit-history` report.

## Notifications

In-app only; nothing is sent by SMS, WhatsApp or push.

| Method | Path | Notes |
|---|---|---|
| GET | `/notifications?unreadOnly&limit` | The caller's own: `{ items, unread }`. `limit` 1–200, default 30. Each item is `{ id, type, title, body, link, relatedType, relatedId, channel, createdAt, readAt }`. |
| POST | `/notifications/:id/read` | Mark one read (`404` for another user's). |
| POST | `/notifications/read-all` | `{ updated }` |

| Types | Sent to |
|---|---|
| `VISIT_APPROVAL_REQUESTED` | Only accounts that can decide the visit; nobody for a `GATE` visit |
| `VISIT_CREATED_FOR_HOST` | The visit's host, unless it registered the visit or was asked to decide it |
| `VISITOR_ARRIVED` | Every host account of the unit (for a visit without a unit, its host) |
| `VISIT_APPROVED`, `VISIT_REJECTED`, `VISIT_CANCELLED`, `VISITOR_ENTERED`, `VISITOR_EXITED`, `VISITOR_OVERDUE` | The visit's host and every host account of the unit; a decision also tells the requester, a cancellation the approver |
| `VISIT_PASS_READY` | The visit's host and the requester, once the ID check issues the pass |
| `VISITOR_AT_GATE` | The visit's host, when a valid pass is checked at the gate |
| `DELIVERY_ARRIVED`, `DELIVERY_AUTHORIZED`, `DELIVERY_HELD`, `DELIVERY_COLLECTED` | Recipient, sponsor and the unit's host accounts; arrivals awaiting a decision also go to the site staff who decide deliveries |
| `STAFF_ENTERED`, `STAFF_EXITED` | Hosts of the units the daily help or vendor serves |
| `ALERT`, `MANUAL_REVIEW_REQUESTED`, `MANUAL_REVIEW_DECIDED`, `EXCEPTION_ASSIGNED`, `HANDOVER` | Site staff concerned |

## Lookups

| Path | Permission | Returns |
|---|---|---|
| `/lookups/units?locationId&q` | `units.view` | Units with their host accounts (see [Unit lookup](#unit-lookup)). |
| `/lookups/approvers?locationId&unitId` | `visitors.create`, `visitors.manage` or `gate.operate` | Accounts at the site that can approve visitors: `[{ id, name, designation, department, unitId, unitCode }]`, host accounts first. |
| `/lookups/hosts?locationId&unitId` | as above | Host accounts and Site Managers who can host a visit, same rows. |
| `/lookups/recipients?locationId&unitId` | `deliveries.manage`, `gate.operate` or `deliveries.acknowledge` | Accounts a delivery can be addressed to: `[{ id, name, department, unitId, unitCode }]`. |
| `/lookups/personnel?q` | `personnel.view`, `vehicles.manage` or `temp_access.manage` (otherwise an empty list) | Up to 10 people: `{ id, memberCode, name, personType, unitId, unitCode, department, status }`. |
| `/lookups/visitors?q` | `visitors.create` | Up to 10 visitors reachable through visits the caller may open, with `lastVisit` and `visitCount`. |
| `/lookups/contractors?q` | `contractors.view`, `temp_access.manage` or `vehicles.manage` | Up to 10 staff & vendor records. |
| `/lookups/users?locationId` | `exceptions.manage` or `handover.manage` | Active users at the site (exception owners, handover recipients). |

For approvers, hosts and recipients, site staff see every account at the site, or **one unit's host accounts plus the site staff** when `unitId` is given (a unit at another site gives `400`). A host always gets only **its own unit's** host accounts plus the site staff, whatever `unitId` it sends. A site outside the caller's scope gives `404`. The people, visitor and staff lookups need at least 2 characters of `q`.

```http
GET /api/lookups/approvers?locationId=2      (as gm.a1204)
→ 200 [ { "id": 13, "name": "Ananya Mehta", "designation": "Resident (owner)", "department": "A-1204", "unitId": 48, "unitCode": "A-1204" },
        { "id": 14, "name": "Rohan Mehta", "designation": "Resident (family member)", "department": "A-1204", "unitId": 48, "unitCode": "A-1204" } ]
```

## Administration

### Users

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/users?role&active&locationId&q` | `users.manage` | Page of `{ id, username, displayName, designation, department, role, allLocations, primaryLocationId, primaryLocationName, assignedGateId, assignedGateName, unitId, unitCode, isActive, isDemo, lastLoginAt, lockedUntil, locationIds, createdAt, updatedAt }`. |
| POST | `/admin/users` | `users.manage` | `{ username, displayName, designation?, department?, role, locationIds, primaryLocationId?, assignedGateId?, unitId?, password }`. `409 DUPLICATE_USERNAME`. |
| PATCH | `/admin/users/:id` | `users.manage` | Any of the fields above except `username` and `password`, plus `isActive`. Deactivating revokes the user's sessions. Nobody can deactivate themselves or change their own role (`403`). |
| POST | `/admin/users/:id/password` | `users.manage` | `{ password }`. Clears a lockout and revokes the user's sessions. |

- A System Administrator manages every account and may assign any role. A Site Manager manages only `HOST` and `GUARD` accounts whose sites are all within its own (`403` for another role).
- **The unit rule.** `unitId` is **required for `HOST`** (400 "Select the unit this host account acts for") and **refused for every other role** (400 "Only host accounts act for a unit"). The unit must be at one of the user's assigned sites and within the caller's sites (`400`, with one message either way). Changing a host to another role clears its unit.
- A user's `assignedGateId` must be at one of its sites; roles other than the all-sites ones need at least one site.

### Roles and permissions

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/roles` | `roles.manage` or `users.manage` | `{ roles, permissions, lockedAdminPermissions, hostPermissionCeiling, canEdit }`. Each role has `code`, `name`, `description`, `allLocations`, `permissions`, `activeUsers`, `assignable` and a numeric display-order field. |
| PUT | `/admin/roles/:role` | `roles.manage` | `{ permissions: [...] }` replaces the role's permissions. Applies on each user's next request. Audited (`role.permissions.update`). |

Rules enforced by `PUT`:

- The System Administrator always keeps `roles.manage`, `users.manage` and `settings.manage`.
- The Committee Member / Auditor role stays read-only (`.view` permissions and `reports.export`; anything else gives `400`).
- **Host permission ceiling.** `HOST` may hold only `visitors.view`, `visitors.create`, `visitors.approve` and `deliveries.acknowledge` (`hostPermissionCeiling`). Anything more gives `400` ("Hosts see only their own unit; these permissions cannot be granted to them: presence.view"). A grant outside the ceiling that is already in the database is ignored at runtime and never brings site-wide notifications.

Roles: `SYSTEM_ADMIN` (System Administrator), `HQ_ADMIN` (Management Office Admin), `LOCATION_ADMIN` (Site Manager), `HOST` (Resident / Employee (Host)), `GUARD` (Security Guard / Reception), `AUDITOR` (Committee Member / Auditor, read-only). The permission catalogue and default grants are in `shared/constants.ts`.

### Sites and gates

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/locations` | `locations.manage`, `users.manage` or `units.manage` | Sites with `{ id, code, name, kind, siteType, addressNote, isActive, personnelCount (people), unitCount, userCount, gates[] }`. System Administrators also see inactive sites. |
| POST | `/admin/locations` | `locations.manage`, System Administrator only | `{ code, name, kind?: LOCATION \| HQ, siteType?, addressNote?, isActive? }`. `409 DUPLICATE_LOCATION`. |
| PATCH | `/admin/locations/:id` | as above | `{ name?, kind?, siteType?, addressNote?, isActive? }` |
| POST | `/admin/gates` | `locations.manage` | `{ locationId, code, name, gateType, isActive? }` at a site in scope. `gateType`: `MAIN` (main gate or reception), `PEDESTRIAN`, `VEHICLE`, `SERVICE` (service or goods gate). `409 DUPLICATE_GATE`. |
| PATCH | `/admin/gates/:id` | `locations.manage` | `{ name?, gateType?, isActive? }` |

`siteType` is `RESIDENTIAL`, `COMMERCIAL` or `MIXED`. A new site defaults to `RESIDENTIAL`; the management office (`kind: HQ`) never has one. On update the site type changes only when it is sent; `null` is allowed for a site and means no unit rules (visits and deliveries are then not required to name a unit, as for sites created before units existed).

### Settings

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/settings` | `settings.manage` | `[{ key, value, description }]` for every key below. |
| PUT | `/admin/settings/:key` | `settings.manage` | `{ value }`, validated per key (`400` for an unknown key or invalid value). Audited (`settings.update`). |

| Key | Default | Meaning |
|---|---|---|
| `visit.autoApproveHostInvites` | `true` | A resident's or employee's invite for their own unit is approved at once and a pass is issued. |
| `visit.allowIntercomConfirmation` | `true` | Guards may record a walk-in as approved after confirming with the unit by intercom or phone (named and audited). |
| `visit.requireSecurityCheck` | `false` | Require a recorded ID check before a visitor pass is issued (useful for office complexes). |
| `visit.allowSelfApproval` | `false` | Allow whoever registers a visit to approve it too. |
| `visit.passSingleUse` | `true` | A visitor pass allows one entry and one exit. |
| `visit.passEarlyMinutes` · `visit.passGraceMinutes` | `60` · `60` | Pass validity before the expected arrival · after the expected departure. |
| `visit.overstayGraceMinutes` | `30` | Minutes after the expected departure before a visitor inside is overdue. |
| `visit.transitions` | see `shared/constants.ts` | Permitted visit status changes. |
| `delivery.requireAuthorization` | `true` | Deliveries arriving at the gate need a decision from the unit or the site office. |
| `delivery.allowHoldAtGate` | `true` | Residents and employees may ask for a parcel to be left at the gate. |
| `delivery.heldUncollectedHours` | `48` | Hours a parcel may stay held at the gate before an uncollected-parcel alert. |
| `delivery.ackOverdueHours` | `4` | Hours after a delivery is allowed in before a missing receipt confirmation raises an alert. |
| `delivery.categories` · `vehicle.categories` | see above | Categories offered in forms (`{ code, label }`). |
| `delivery.transitions` | see `shared/constants.ts` | Permitted delivery status changes. |
| `gate.verificationTtlSeconds` | `300` | How long a successful check can be used to record an entry or exit. |
| `gate.manualReviewEligible` | 7 result codes | Results a guard may refer for manual review. |
| `gate.manualReviewValidityMinutes` | `30` | How long an approved manual review can be used. |
| `gate.guardCanAuthorizeDelivery` | `false` | Guards and reception may allow or decline deliveries (and leave undecided parcels at the gate). |
| `staff.notifyUnitsOnMovement` | `true` | Notify the hosts of the units a daily help or vendor serves when they enter or leave. |
| `alerts.rules` | all on | Each alert type on or off, with its severity. |
| `alerts.repeatedFailureThreshold` · `alerts.repeatedFailureWindowMinutes` | `3` · `10` | Failed checks that raise a repeated-failure alert, and the window. |
| `exceptions.unresolvedHours` | `24` | Hours an exception may stay open before it raises an alert. |

`visit.autoApproveHostInvites`, `visit.allowIntercomConfirmation`, `delivery.allowHoldAtGate`, `delivery.heldUncollectedHours` and `staff.notifyUnitsOnMovement` came with the move to sites and units.

### System

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/admin/run-checks` | `settings.manage` or `alerts.resolve` | Runs the time-based checks now (they also run on a timer) and returns the counts: `{ expiredVisits, overdueVisits, unclosedVisitAlerts, deliveryAckAlerts, heldParcelAlerts, unresolvedExceptionAlerts, expiredCredentials, expiredReviews }`. Audited (`system.run_checks`). |
| GET | `/integrations/readers` | `gate.operate`, `locations.manage` or `credentials.manage` | Status of the (simulated) card readers of the caller's gates. |
| POST | `/admin/demo/reset` | `demo.reset`, demo mode only (`404` otherwise) | Rebuilds the synthetic dataset: `{ ok, reloginRequired: true, summary }`. |
