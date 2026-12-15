# TCP SecureGate

**Gate, visitor and entry–exit management for residential and office complexes — functional prototype by The Corporate Pot.**

TCP SecureGate replaces the paper gate register with one accountable digital record of who is inside a site. It is built for **residential apartment complexes, gated communities, and office or commercial complexes** (business parks, IT parks, mixed-use buildings). It covers residents, employees, visitors, daily help, vendors, deliveries and vehicles, at one site or across many sites run by the same management company.

Residents and employees act as **hosts** for their own flat or office: they invite guests, approve walk-ins with one tap, decide what happens to deliveries and see their daily help's attendance, and they see nothing about other units. Guards and reception staff run a touch-friendly gate screen. Site managers, the management office and the owners' committee get the register, live presence, alerts, reports and a tamper-evident audit trail.

> **Prototype status.** This is a demonstration build that runs on **synthetic data with simulated verification**. It is not connected to any intercom, boom barrier, turnstile, ANPR camera, CCTV, SMS or WhatsApp gateway, access-control hardware, or society-management system. Notifications are in-app only. It has not been penetration-tested or security-certified, and it is **not approved for operational use**. Before real data is used, the operator (for example the management company or owners' association) must approve hosting, networking, integrations, backups, security controls and data protection, including retention and India's Digital Personal Data Protection Act, 2023. See [docs/SECURITY.md](docs/SECURITY.md).

---

## Quick start (demo)

Requirements: **Node.js 20.11+** (tested on 22.x). No database server is needed, because SQLite is embedded.

```bash
npm install
npm run build          # builds the web client and the API server bundle
npm start              # http://127.0.0.1:3000  (demo data is created on first start)
```

Open <http://127.0.0.1:3000> and pick a role on the sign-in screen. Every demo account uses the synthetic password `SecureGate-Demo-2026`.

For development with hot reload:

```bash
npm run dev            # API on :3000, web client on http://127.0.0.1:5173
```

To use the gate screen from a phone or tablet on the same network, start with `HOST=0.0.0.0 npm start` and open `http://<your-ip>:3000/gate`. Camera QR scanning in browsers requires HTTPS or `localhost`. Over plain LAN HTTP, use *Scan from photo*, the simulated scanner or manual reference entry.

### Browser edition (no install)

`npm run build:browser` produces `dist/browser/securegate.html`, a single file that runs the same client **and server code** entirely inside the browser. SQLite runs as WebAssembly, and the synthetic data is kept on that device only. It is meant for trying the prototype from a link. See [docs/BROWSER_EDITION.md](docs/BROWSER_EDITION.md) for how it works and how it differs from the server edition.

## Demo dataset

The organization is *Skyline Community Management (Demo)*, with a management office and four sites. All names, companies, plates and identifiers are fictional, and no phone numbers are generated.

| Site | Type | Layout |
|---|---|---|
| Green Meadows Residency (Demo) | Residential | Towers A–D, flats (A-0101 … D-1204) |
| Lakeview Villas (Demo) | Residential (gated community) | Villas V-01 … V-40 and one tower |
| Orchid Business Park (Demo) | Commercial | Buildings B1–B3 with tenant offices |
| Palm Plaza (Demo) | Mixed | Shops, offices and flats |

## Demo accounts

| Username | Role | Scope | Use it to show |
|---|---|---|---|
| `admin` | System Administrator | All sites | Users, roles and permissions, sites, gates and units, workflow settings, demo reset |
| `mgmt.admin` | Management Office Admin | All sites | Consolidated dashboard, site-wise reports, alerts and exceptions across sites |
| `auditor` | Committee Member / Auditor (read-only) | All sites | Reports, CSV export, audit-trail verification; every change is refused |
| `gm.manager` | Site Manager | Green Meadows Residency | Units and people, Who is inside, the register filtered by unit, manual reviews, corrections, alerts, handover |
| `gm.guard` | Security Guard | Green Meadows Main Gate | Gate screen: QR passes, walk-ins with host approval or intercom confirmation, deliveries, daily help |
| `gm.guard2` | Security Guard | Green Meadows Vehicle Gate | Vehicle movement: residents' cars with parking slots, visitor and delivery vehicles |
| `gm.a1204` | Resident host, flat A-1204 | Own flat only | *My home*: invite a guest and share the QR pass, approve walk-ins, decide on deliveries, daily-help attendance |
| `gm.a1204b` | Second resident host, A-1204 | Own flat only | Same household: both host accounts receive the flat's requests, and either can answer |
| `gm.b0703` | Resident host, flat B-0703 | Own flat only | Walk-in approval; privacy between flats |
| `lv.manager`, `lv.guard`, `lv.v12` | Site Manager, guard, villa host | Lakeview Villas | A gated community; isolation between sites |
| `obp.manager`, `obp.reception`, `obp.host` | Site Manager, reception, employee host (office B2-305) | Orchid Business Park | Client visits with an ID check, goods entry, vendors with permitted hours |
| `pp.manager`, `pp.guard` | Site Manager, guard | Palm Plaza | A mixed-use site with shops, offices and flats |

See **[docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md)** for a scripted 15–20 minute walkthrough, and **[docs/PRODUCT.md](docs/PRODUCT.md)** for roles, flows and vocabulary.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | API (tsx watch) + Vite dev server |
| `npm run build` | Production build: `dist/client` + `dist/server` |
| `npm start` | Run the built server (serves the client too) |
| `npm test` | Automated API and business-logic tests (Vitest + Supertest) |
| `npm run typecheck` | TypeScript checks for server and client |
| `npm run e2e` | Browser smoke test + responsive screenshots (requires Playwright/Chromium) |
| `npm run build:browser` | Single-file browser edition: `dist/browser/securegate.html` |
| `npm run serve:browser` | Serve the browser edition locally on :4310 |
| `npm run e2e:browser` | Browser-edition smoke test (normal and strict content security policy) |
| `npx vitest run -c vitest.browser.config.ts` | The server test suite through the browser edition's SQLite/Express/crypto substitutions |
| `npm run db:migrate` | Apply SQL migrations |
| `npm run db:seed` | Create the synthetic dataset (idempotent; demo mode only) |
| `npm run db:reset` | Drop and rebuild the demo dataset (demo mode only) |
| `npm run db:bootstrap -- <user> <password> [org]` | Production onboarding: first organization, management office and System Administrator |
| `npm run db:backup [file]` | Online SQLite backup |

Configuration is via environment variables. See [`.env.example`](.env.example).

## What is implemented

- **Sites, blocks and units**: residential, commercial and mixed sites with their gates; units (flats, villas, offices, shops) with occupant, occupied or vacant status and parking slots; residents, employees and site staff with member IDs and access cards or tags (issue, block, report lost, replace, deactivate, with history).
- **My home** for resident and employee hosts: visitors waiting for a decision, deliveries at the gate, upcoming and current visitors, today's daily help, household and vehicles, and recent activity, for their own unit only.
- **Visitors**: host invites for their own unit, approved at once by default, with a signed QR pass the host can save and share. Site staff or reception can register a visitor for a unit, which the unit's host then approves. An optional ID check step at reception comes before the pass. Also: waiting list and overdue detection.
- **Walk-ins by unit**: the guard finds the unit by flat or office number or occupant name. Every host account of the unit is notified and can **approve or decline with one tap**. If nobody answers, the guard can record a **confirmation by intercom or phone**, with the name of the person who confirmed. It is an explicit, audited approval, never a bypass, and can be switched off.
- **Gate screen**: verify access cards and tags (mock reader or manual entry), scan visitor QR passes (camera, photo or simulated scanner), staff and vendors, temporary passes, vehicles and deliveries. Explicit *verify → confirm → record* steps, duplicate-safe recording, manual-review referral, recent events and alerts.
- **Deliveries**: registered at the gate for a unit. The host chooses **allow to my door**, **leave at the gate** or **decline**. Parcels held at the gate are marked **collected** when picked up. Hosts can register **expected deliveries** that need no further approval on arrival.
- **Daily help, vendors and contractors**: registered with the **units they serve**, permitted days and hours, and a QR pass or card. Their entries and exits notify the hosts of those units, and *My home* shows today's **attendance** (in and out times).
- **Vehicles**: resident and employee vehicles registered to a unit with a **parking slot**. Visitor, staff and delivery vehicles are recorded separately, and vehicle movement is kept separate from the people inside. No automatic number-plate recognition.
- **Temporary passes** for movers, interior works and long-stay guests.
- **Who is inside** and the **unified register**, derived from append-only movement events, filterable by unit and block, with auditable corrections.
- **Alerts** with configurable rules, **exceptions** and **shift handover**.
- **Dashboard**, **reports** with CSV export and print, and a **hash-chained audit trail**.
- **Multiple sites** with role-based access enforced on the server, the **host privacy rule** (hosts see only their own unit), and a demo mode with role selector and reset.

Details: [Product](docs/PRODUCT.md) · [Demo guide](docs/DEMO_GUIDE.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Security and privacy](docs/SECURITY.md) · [Integrations](docs/INTEGRATIONS.md) · [Testing](docs/TESTING.md) · [Browser edition](docs/BROWSER_EDITION.md) · [Simulated features and limitations](docs/LIMITATIONS.md)
