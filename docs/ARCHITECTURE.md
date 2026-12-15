# Architecture

## Overview

```
┌──────────────────────────── Browser (React SPA) ────────────────────────────┐
│  Management workspace + My home (desktop/phone)   Gate screen (touch, /gate) │
│  TanStack Query · React Router · Tailwind     Camera QR (jsQR) · mock reader │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ HTTPS · JSON · httpOnly SameSite=Strict cookie
┌───────────────────────────────▼──────────────────────────────────────────────┐
│  Express 5 API  ── helmet/CSP · rate limits · CSRF header · session resolver   │
│   routes/ (thin)  →  services/ (business rules, authorization, transactions)  │
│   ├─ verification  (resolvers per record type → result code, allowed action)   │
│   ├─ movement      (append-only events → derived presence, corrections)        │
│   ├─ units · my home (host view) · people/access cards                         │
│   ├─ visits · deliveries · vehicles · staff & vendors (contractors)            │
│   ├─ alerts · exceptions/handover · notifications · dashboard · reports        │
│   ├─ audit (hash-chained) · settings (configurable rules) · scheduler          │
│   └─ integrations/credentialReader (mock adapter boundary)                     │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ better-sqlite3 (synchronous, transactional)
                         SQLite (WAL) — SQL migrations in server/src/db/migrations
```

A single Node.js process serves both the API (`/api/*`) and the built client. All business rules and authorization run on the server; the client only reflects what the server permits. The browser edition runs the same server code inside the page (see [BROWSER_EDITION.md](BROWSER_EDITION.md)).

## Repository layout

| Path | Contents |
|---|---|
| `shared/constants.ts` | Roles, permissions and default grants, site and unit types, person types, approval methods, statuses, transitions, result codes, alert types, and the labels shown for internal codes. Shared by server and client. |
| `server/src/db/` | Connection, migration runner, `migrations/0001_initial_schema.sql`, `0002_lookup_indexes.sql`, `0003_sites_units.sql` |
| `server/src/auth/` | Actor/context model, sessions, permission cache, scope helpers |
| `server/src/services/` | Domain services (one per module) |
| `server/src/routes/` | `auth.ts` (sign-in, config), `api.ts` (all endpoints), `middleware.ts` |
| `server/src/seed/demo.ts` | Idempotent synthetic dataset, demo reset, baseline roles and permissions |
| `server/src/integrations/` | Credential-reader integration boundary (mock only) |
| `server/test/` | Acceptance and business-rule tests |
| `client/src/` | React app: `pages/`, `gate/`, `components/`, `lib/` |
| `browser/` | Single-file browser edition: shims, platform substitutions, build |
| `docs/` | This documentation |

## Domain model

[PRODUCT.md](PRODUCT.md) is the reference for roles, flows and vocabulary. In short:

- An **organization** (a facility management company, a developer's estate office or an owners' association) runs one or more **sites**. A site is an apartment complex, gated community, office complex or mixed-use building, with a site type of Residential, Commercial or Mixed. The **management office** is a location of its own kind.
- Each site has **gates**: main gate, pedestrian gate or reception, vehicle gate, service or goods gate.
- A site is divided into **blocks** (towers, buildings) and **units**: flats, villas, offices and shops. A unit has an occupant name (a household or a tenant company), an occupied or vacant status and its parking slots.
- **People** are residents (owner, tenant, family member) and employees, who belong to a unit, and site staff, who do not. Each person has a member ID and may hold an access card or tag.
- A **host** is a resident's or employee's app account linked to one unit. Hosts invite and approve visitors, decide on deliveries and see their daily help, for their own unit only.
- **Staff and vendors** are daily help, vendors and contractors, sponsored by a unit or the site office, with the units they serve and their permitted days and hours.

Internal names that are neutral are kept in code and the API, and the interface maps them to the labels in PRODUCT.md. For example, sites are `locations`, the management office is location kind `HQ`, people are the `personnel` table and the `PERSONNEL` subject type, staff and vendors are `contractors`, access cards are `credentials`, and vehicles of the site or management company have the internal owner type `ESTABLISHMENT`.

## Data model

Normalized schema with foreign keys, CHECK constraints, partial unique indexes and triggers (`0001_initial_schema.sql`, extended by `0002_lookup_indexes.sql` and `0003_sites_units.sql`):

- **Organization structure:** `organizations`, `locations` (the management office and sites; `site_type` RESIDENTIAL, COMMERCIAL or MIXED, NULL for the management office), `gates`, `units` (block, floor, number, display `code` unique per site such as `A-1204` or `B2-305`, `unit_type` FLAT, VILLA, OFFICE or SHOP, occupant name, status, parking slots).
- **Identity & access:** `users` (with `unit_id` for host accounts), `user_locations`, `roles`, `permissions`, `role_permissions`, `sessions`, `settings`.
- **People:** `personnel` (`person_type` RESIDENT, EMPLOYEE or SITE_STAFF, `unit_id`, `relationship`, `member_code`), `personnel_locations` (authorized sites), `visitors` (reusable identities), `contractor_companies` (agencies and vendor companies), `contractors` (daily help, vendors, contractors), `contractor_units` (the units each one serves, all at the same site), `temporary_access` (temporary passes).
- **Access cards:** `credentials` (held by a person or by staff and vendors; one active permanent + one active temporary per holder via partial unique indexes), `credential_history`.
- **Visits:** `visits` (with `host_unit_id`, `approval_method` HOST, AUTO_HOST_INVITE, INTERCOM or STAFF, and `intercom_confirmed_by`), `visit_status_history`, `visit_approvals` (one decision per visit, which prevents duplicate approvals), `visit_passes` (one active pass per visit).
- **Vehicles & deliveries:** `vehicles` (with `unit_id` and `parking_slot` for resident and employee vehicles), `vehicle_locations`, `deliveries` (with `recipient_unit_id`, `held_at_gate`, `collected_at`, `collected_by_user_id`, `collected_by_name`), `delivery_status_history`.
- **Gate operations:** `verification_attempts`, `manual_reviews`, `movement_events`, `event_corrections`, `presence`.
- **Oversight:** `alerts`, `alert_history`, `admin_exceptions`, `admin_exception_history`, `handovers`, `notifications`, `audit_events`.
- **Housekeeping:** `ref_sequences` (human-readable references such as `VR-2026-00042`), `app_meta`, `schema_migrations`.

Migrations are append-only: `0003_sites_units.sql` adds the site and unit model without editing earlier migrations. It renames `personnel.service_number` to `member_code`. The old free-text `rank` and `unit` columns of `personnel` stay in the table but are no longer read or written, and their index is dropped.

Shared entities are reused rather than duplicated: a visitor identity spans visits; a vehicle is registered once per organization and linked to visits and deliveries; movement events reference the subject (`subject_type`, `subject_id`) plus any related card, pass, temporary pass, delivery or vehicle. Units link visits, deliveries, vehicles, people, host accounts and staff, which is what *My home* and the unit and block filters of the register and reports are built on.

## Key design decisions

### Verification is separate from movement
`POST /api/gate/verify` resolves the presented card, QR code or reference, applies every rule, logs a `verification_attempts` row and returns a result code plus the **allowed next action** (entry or exit) based on current presence. Nothing about a person's status changes. `POST /api/gate/events` then records the movement **only** if that attempt permits it, is recent (configurable TTL), belongs to the same operator, and the state is still consistent (re-checked inside the transaction). A QR scan alone never admits anyone.

### Append-only events, derived presence
`movement_events`, `event_corrections` and `audit_events` reject `UPDATE`/`DELETE` via SQLite triggers. The `presence` table is a cache recomputed from the latest **valid** (non-voided) event for a subject; no API edits it. Corrections either void an event (a separate `event_corrections` row; the original remains) or add a clearly marked `CORRECTION_ENTRY` with the operator-reported time, while the server timestamp stays authoritative.

### Duplicate and inconsistent events
Client-generated idempotency keys (unique index) make retries return the original event. Each verification attempt can produce at most one event (unique `verification_attempt_id`). An entry while already inside, or an exit with no entry, is refused and raises an *inconsistent event* alert. The documented manual-review path is the only way to proceed, and it creates an exception for follow-up.

### Visitor workflow and configurable transitions
Statuses: Expected → (Arrived → Host Notified → Waiting) → Approved → Inside → Exited, plus Overdue, Declined (`REJECTED`), Cancelled and Expired. Permitted transitions live in settings (`visit.transitions`, `delivery.transitions`) and are enforced by the server for every change; INSIDE and EXITED are reachable only through recorded events. Every decision records who made it, when, the decision and any reason, and an approved visit also records its **approval method**:

- **AUTO_HOST_INVITE**: a host's invite for their own unit, approved at once while `visit.autoApproveHostInvites` is on.
- **HOST**: a host of the unit approved, for example a walk-in or a visit registered by site staff or reception. A walk-in (`POST /api/gate/walk-in`) notifies **every** host account of the unit, and any of them may decide; only one decision is recorded per visit.
- **INTERCOM**: the guard recorded a confirmation by intercom or phone with the confirming person's name (`intercom_confirmed_by`). It is allowed only for a visit awaiting the unit's decision, at the guard's own site, while `visit.allowIntercomConfirmation` is on, and it is audited and notified to the unit's hosts.
- **STAFF**: approved by site staff.

People cannot approve visits they registered themselves unless configured (`visit.allowSelfApproval`). An optional ID check step (`visit.requireSecurityCheck`, or per visit) must be recorded before the pass is issued.

### Deliveries
A delivery is registered for a unit (`recipient_unit_id`). A host of the unit chooses to allow it to the door (`AUTHORIZED`), have it left at the gate (`held_at_gate = 1`, after which the courier departs as usual) or decline it. A held parcel is closed by recording who collected it and when (`collected_at`, `collected_by_*`). A host can register an **expected** delivery in advance that needs no further decision on arrival.

### Staff and vendors serving units
`contractor_units` links daily help, vendors and contractors to the units they serve. When one of them enters or leaves, notifications go to the host accounts of those units (`staff.notifyUnitsOnMovement`), and *My home* derives today's attendance (inside now, first entry, last exit) from the movement events.

### Opaque, signed QR tokens
A pass QR contains `SGV1.<nonce>.<mac>`: a random 128-bit nonce stored in the database and an HMAC-SHA256 (truncated) over it using a server secret. No personal data or unit number is encoded. A forged or altered code fails the MAC check before any lookup, and a leaked database alone cannot mint valid codes. Staff and vendor (`SGC1`) and temporary-pass (`SGT1`) codes use the same scheme.

### Authorization model
Every request resolves an `Actor` (role, permission set from `role_permissions`, authorized site ids). Services call `requirePerm()` and filter every query by `location_id IN (actor scope)`; records outside scope return **404**, so their existence is not confirmed. The System Administrator, Management Office Admin and Committee Member / Auditor roles have all-site scope; the others are limited to `user_locations`. Permission and role changes apply on the next request (cached per role, invalidated on change); deactivating a user revokes their sessions.

### Host privacy scoping
On top of site scope, a host (role `HOST`, linked to a unit by `users.unit_id`) is limited to that unit everywhere: lists, details, lookups and search, notifications, alerts and *My home* (`GET /api/me/home`). Queries are filtered through the unit links: `visits.host_unit_id`, `deliveries.recipient_unit_id`, `contractor_units`, `vehicles.unit_id` and `personnel.unit_id`. Hosts hold no site-wide permissions (presence, register, reports, dashboard) and do not receive `units.view`; they see their own unit through *My home* and the unit detail. Records of other units return 404. Guards hold `units.view` for the unit lookup at their own site (`GET /api/lookups/units`), which returns the unit code, occupant and host names that walk-ins and deliveries need. See [SECURITY.md](SECURITY.md#host-privacy-rule).

### Time
All instants are stored as UTC ISO strings generated by the server. Calendar dates (visit dates, validity dates) and permitted hours are evaluated in the configured time zone (`APP_TIMEZONE`, default `Asia/Kolkata`), which is one setting for all sites.

### Scheduler
A periodic job (default every 60 s, also runnable from the system and demo page) expires lapsed visits, passes and access cards, marks overdue visitors, and raises unclosed-visit, overstay, incomplete-delivery and unresolved-exception alerts.

## Scaling and production path

The prototype targets one node with SQLite, which comfortably handles the demo and about 12,000 people records. For an approved deployment:

- **Database:** the SQL is deliberately portable. Move to PostgreSQL (row-level security can add a second layer of site and unit scoping), replace the SQLite triggers with equivalent PostgreSQL triggers, and use proper sequences.
- **Sessions & rate limiting:** move from the in-process store and limiter to a shared store (for example Redis) for multiple nodes.
- **Real-time:** the interface polls (15–30 s); Server-Sent Events can replace polling without API changes.
- **Devices and notifications:** connect approved readers, intercom or calling, and notification providers through integration adapters (see [INTEGRATIONS.md](INTEGRATIONS.md)).
