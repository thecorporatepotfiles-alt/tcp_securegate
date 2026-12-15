# Security, privacy and reliability

This prototype applies secure-by-default engineering, but it **has not been penetration-tested, accredited or certified**, and it is **not approved for operational use**. Before any real deployment, the operator (for example the facility management company, the developer's estate office or the owners' association) must approve the deployment architecture, hosting, networking, data retention, integrations, backups and security controls, and must address the data-protection items in [Before using real personal data](#before-using-real-personal-data).

## Controls implemented

| Area | Implementation |
|---|---|
| Authentication | Username + password; passwords hashed with scrypt (N=16384, per-user salt, constant-time compare; dummy hash for unknown users). Account lockout after 8 failures for 15 minutes. Login rate limited per IP. |
| Sessions | 256-bit random tokens; only SHA-256 hashes stored. `httpOnly`, `SameSite=Strict`, `Secure` in production. Idle timeout (60 min demo / 15 min production) and 12 h absolute limit. Revoked on logout, password change, password reset and user deactivation. |
| CSRF | SameSite=Strict cookie plus a mandatory `X-SG-Request` header on state-changing requests (cannot be sent cross-site without a CORS preflight, which the API never grants). |
| Authorization | Role permissions stored in the database and checked server-side on every endpoint. Site scope applied to every query; out-of-scope records return 404. Role assignment limited by the actor's role (for example, Site Managers can create only host and guard accounts at their own site). The Committee Member / Auditor role is enforced read-only. Permission changes take effect on the next request. |
| Host privacy | Resident and employee hosts see only records of their own unit (see [Host privacy rule](#host-privacy-rule)). Other units' records return 404. |
| Gate rules | Verification is separate from recording: a QR scan or reference only identifies a record, and the guard records entry or exit as a separate, confirmed step. Denied results cannot be recorded; only listed results can be referred for manual review, and a reviewer cannot decide their own referral. |
| Input validation | Zod schemas on every request (types, lengths, formats, enumerations); JSON body limit 100 KB; parameterized SQL only; sort keys whitelisted. Partial updates apply only the fields actually sent. |
| Output safety | React escapes rendered data; CSV exports neutralize spreadsheet formulas (`= + - @`); strict Content-Security-Policy (`default-src 'self'`, no inline scripts, `frame-ancestors 'none'`), `nosniff`, `no-referrer`, HSTS when secure cookies are on. |
| QR / access tokens | Opaque `prefix.nonce.mac` tokens; HMAC-SHA256 with a server secret; no personal data, names or unit numbers in codes; tokens are never written to logs or audit metadata. A visitor pass is shown only to the visit's host, the person who registered it, its approver and visitor administrators at the site. |
| Access cards and tags | Card and tag numbers only identify a record; personal data stays in the database. Numbers are masked in lists, logs and reports. |
| Audit | Append-only, hash-chained audit trail (tamper detection via *Verify integrity*). Covers sign-in and sign-out (including failures), units, people, access cards, visits, approvals (including intercom confirmations), passes, ID checks, verification, movement, corrections, vehicles, deliveries (decisions, hold at gate, collection), alerts, exceptions, handovers, settings, roles, users, exports and denied access. Metadata is scrubbed of passwords, tokens, nonces and session data. |
| Data integrity | Foreign keys, CHECK constraints, partial unique indexes, transactions for multi-step operations, append-only triggers on movement events, corrections and audit records. Server timestamps are authoritative. |
| Rate limiting | Global API limit per IP, sign-in limit per IP, gate verification and recording limit per operator. |
| Secrets | No secrets in source control. `TOKEN_SECRET` is required in production; in demo mode a random secret is generated into the (git-ignored) data directory. |
| Demo safeguards | Demo login, demo seeding and demo reset are disabled when `APP_MODE=production`; demo reset additionally requires the `demo.reset` permission and typed confirmation in the interface. A persistent banner marks demo mode and simulated verification. |

## Host privacy rule

A user with the host role (a resident or an employee of a tenant company) is linked to exactly one unit through `users.unit_id`. The server limits everything a host can read or act on to that unit:

- lists, details, lookups and search for visitors, deliveries, daily help and vendors, vehicles and people
- notifications and alerts
- *My home*, which is the host's view of their unit

Hosts have **no site-wide views**: no Who is inside, no gate register, no reports and no site dashboard. A request for another unit's record returns **404**, the same answer as for a record that does not exist, so a host cannot even confirm that another flat has a visitor. Automated tests check that a host of one flat cannot read the visits, deliveries, daily help, vehicles or people of a neighbouring flat.

The other roles see what their work needs. Guards see what gate operations need at their own site, including the unit lookup (unit code, occupant name and host names) used to register walk-ins and deliveries. Site managers see their own site. The management office and the committee or auditor role see all sites, and the auditor role is read-only.

## Intercom confirmation

When a walk-in visitor arrives, every host account of the unit is notified and can approve or decline in the app. If the unit has no app account, or nobody answers, the guard may record a **confirmation by intercom or phone**:

- It is an **explicit approval**, not a bypass. The guard must enter the name of the person who confirmed (2–80 characters), and may add a note.
- It is only available for a visit that is waiting for the unit's decision, at the guard's own site, and only while the `visit.allowIntercomConfirmation` setting is on (the default).
- The visit records the approval method (*Confirmed by intercom / phone*) and the name given. The action is in the audit trail with the guard's identity and the server time, and the unit's hosts are notified that the visit was approved by intercom.
- A pass is issued as for any other approval, and the visitor still goes through verification and a recorded entry.
- The prototype places no call and cannot check that the call happened. The record is the guard's attestation (see [LIMITATIONS.md](LIMITATIONS.md)). Sites that do not accept this should switch the setting off.

## Privacy in the prototype

- Only fictional data is used. Never load real residents, employees, visitors, access cards or gate records into the prototype or the browser edition.
- **Data minimisation:**
  - No identity-document numbers or images are collected. The optional ID check step records only who performed it, when, and a note.
  - Residents', employees' and site staff records hold no phone number or email address. Phone fields for visitors, staff and vendors, and couriers are optional and marked *only where required*. The synthetic dataset generates no phone numbers.
  - No photographs, biometrics or video are stored.
- Hosts see only their own unit, and the QR pass carries no personal data.
- The handover form warns against recording sensitive operational instructions or security procedures.
- Data retention and deletion periods are **not** implemented. The operator must define them before any real use.

## Before using real personal data

A real deployment processes personal data of residents and their families, employees of tenant companies, site staff, daily help, vendors, couriers and visitors. In India, this falls under the **Digital Personal Data Protection Act, 2023** and the rules made under it. The points below are guidance on what an operator needs to address before real data is used. They are **not legal advice**; the operator should take qualified legal advice for its own situation.

- **Roles and accountability.** Decide which organization decides why and how the data is processed (for example the owners' association or the facility management company) and which organizations only process it on its behalf (for example a hosting provider or the software vendor). Put the obligations in written agreements.
- **Notice and consent.** Give a clear notice, before or at the time data is collected, of what is collected, why, how long it is kept and how to exercise rights. Do this for residents and employees when accounts are created, and for visitors, daily help and couriers at the gate or reception. Where consent is the basis, make it specific and as easy to withdraw as to give. The Act has specific requirements for children's personal data, and residential households include children.
- **Purpose limitation.** Use gate and visitor data only for security and entry management. Do not reuse it for marketing, profiling residents or sharing visitor logs with third parties. Limit who holds committee and auditor accounts, because that role can read the records of every unit.
- **Data minimisation.** Keep the prototype's approach: collect no ID-document numbers, and keep phone numbers optional unless an integration (for example intercom calling or SMS) needs them and the person has been told.
- **Retention and deletion.** Set retention periods for visitor records, movement events, deliveries, notifications and audit records, and implement deletion or anonymisation when they end. The register and audit trail are append-only by design, so erasure needs a designed archival process that reconciles deletion duties with any legal obligation to keep records.
- **Data-principal rights.** Provide a way for people to access a summary of their data, correct it, have it erased and raise grievances, with a named contact and response times.
- **Security safeguards.** Close the gaps listed below, restrict administrator access, and keep the audit trail.
- **Breach handling.** Prepare an incident-response procedure that covers containment, investigation, and notifying the Data Protection Board of India and affected people as the Act and rules require.

## Backup and recovery

- `npm run db:backup [file]` takes an online, consistent SQLite backup (better-sqlite3 backup API).
- SQLite runs in WAL mode with foreign keys enforced.
- A production deployment should schedule encrypted, off-host backups and test restores; with PostgreSQL, use point-in-time recovery. Backups hold personal data and need the same retention and access rules as the live database.

## Dependency hygiene

- `npm audit` reported 0 known vulnerabilities at the time of the last review (zod and vitest were upgraded to patched versions).
- Run `npm audit` and update dependencies before any deployment.

## Review

The server code was independently reviewed for authorization and data-exposure issues. All confirmed findings were fixed and covered by regression tests (see [TESTING.md](TESTING.md#independent-security-review)). That review predates units and unit host accounts. Unit scoping and the host privacy rule are covered by automated tests, and a fresh review should include them before any deployment. None of this is a substitute for a professional penetration test.

## Known gaps before operational use

- TLS termination and certificate management (deploy behind an approved reverse proxy).
- Multi-factor authentication for staff and administrator accounts, and integration with the operator's identity provider.
- Centralized logging or SIEM export, log retention and monitoring.
- Shared session and rate-limit stores for multi-node deployments.
- Formal threat model, penetration test and certification.
- Manual reference entry (typing a visit, staff or temporary-pass reference instead of scanning the signed QR) is enabled for demonstrations. References are sequential and should be disabled or restricted by policy for operational use.
- Data retention, archival and deletion, and the other data-protection work described above.
- Secure delivery of real notifications (SMS, WhatsApp, push), if added: verified recipients, no pass tokens or unnecessary personal data in message text.
