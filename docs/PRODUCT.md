# TCP SecureGate: product design

TCP SecureGate is gate, visitor and entry–exit management for **residential apartment complexes, gated communities, and office or commercial complexes** (business parks, IT parks, mixed-use buildings). It replaces the paper gate register with one accountable digital record of who is inside a site. That covers residents, employees, visitors, daily help, vendors, deliveries and vehicles, across one site or many sites run by the same management company.

This document is the reference for the product's vocabulary, data model and main flows. [DEMO_GUIDE.md](DEMO_GUIDE.md) is a walkthrough, and [ARCHITECTURE.md](ARCHITECTURE.md) covers the code.

## Who uses it

| Role (code) | Shown as | Scope | Typical person |
|---|---|---|---|
| `SYSTEM_ADMIN` | System Administrator | All sites | The vendor's or management company's IT/admin |
| `HQ_ADMIN` | Management Office Admin | All sites | Facility management company or developer's central team |
| `LOCATION_ADMIN` | Site Manager | One site | Society/estate manager, facility manager of a business park |
| `HOST` | Resident / Employee (Host) | Own unit | A flat's residents; an employee of a tenant company |
| `GUARD` | Security Guard / Reception | Assigned gate | Gate guard, lobby reception |
| `AUDITOR` | Committee Member / Auditor (read-only) | All sites, read-only | Owners' association committee, compliance auditor |

Hosts see **only their own unit's** records: their visitors, deliveries, daily help and vehicles. They never see other flats' or offices' visitors, and they cannot see who is inside the site. Guards see what the gate needs. Site managers see their site. The management office sees all sites.

## Structure

- **Organization**: the operator, for example a facility management company, a developer's estate office or an owners' association.
- **Sites**: each complex is a site (`locations`), with a site type of *Residential* (apartment complex, gated community), *Commercial* (office complex, business park) or *Mixed*. The management office is a site of its own kind (`HQ`).
- **Gates**: main gate, pedestrian gate or reception, vehicle gate, service or goods gate.
- **Blocks and units**: a unit is a flat, villa, office or shop (`units`) inside a block, tower or building. Each unit has an occupant name (a household such as "Mehta family", or a tenant company such as "Acme Analytics Pvt Ltd (Demo)") and a status (occupied or vacant).
- **People** (`personnel`): residents (owners, tenants, family members), employees of tenant companies, and site staff (housekeeping, maintenance, security supervisors). Residents and employees belong to a unit. Each person has a member ID, and may have an access card or tag.
- **Host accounts**: resident or employee app accounts (`users.unit_id`). They invite and approve visitors, decide on deliveries and see their daily help.

## Main flows

### Visitors
1. **Invite (pre-registration).** A host invites a guest for their own unit. With *Auto-approve host invites* on (the default), the invite is approved at once and a QR pass is issued. The host shares the pass, for example as a saved QR image. Site managers or reception can also register a visitor for a unit; the unit's host then approves or declines.
2. **Walk-in at the gate.** The guard selects the unit by flat or office number or occupant name, and records the visitor. Every host account of the unit is notified and can **approve or decline with one tap** on *My home*. If the unit has no app account, or nobody answers, the guard can record a **confirmation by intercom or phone**. This needs the name of the person who confirmed. It is an explicit, audited approval, not a bypass.
3. **At the gate.** As before, a QR scan or a reference **only identifies** the pass. The guard verifies and then explicitly records entry and exit. Denied results cannot be recorded. Office complexes can require an ID check step before a pass is issued.

### Deliveries
- The guard registers a delivery for a unit (courier company, category, number of items).
- On *My home* the host chooses one of three actions:
  - **Allow to my door**: the courier is verified and enters.
  - **Leave at the gate**: the parcel is held at the gate and the courier leaves.
  - **Decline**.
- Held parcels are marked **collected** when the resident picks them up.
- A host can register an **expected delivery** in advance. It needs no further approval on arrival.

### Daily help, vendors and contractors
- *Daily help* (cooks, maids, drivers, nannies) are registered with the **units they serve**, permitted days and hours, and a QR pass or card.
- Their entries and exits notify the hosts of those units. *My home* shows today's **attendance** (in and out times).
- *Vendors* (plumber, electrician, pest control) and *contractors* (housekeeping or security agency, interior works) use the same module, sponsored by a unit or by the site office.

### Vehicles
- Resident and employee vehicles are registered to a unit with a parking slot. Visitor, staff and delivery vehicles are recorded separately.
- Vehicle movement is recorded separately from the people inside. There is **no automatic number-plate recognition**: plates are checked against the register by the guard.

### Oversight
- **Who is inside:** live presence by category for each site (site staff and above).
- **Unified register:** every recorded entry and exit, append-only. Corrections are added as separate, marked entries.
- **Alerts:** blocked cards, overstays, repeated failed checks and long-waiting deliveries.
- **Admin exceptions and shift handover**, for gate staff.
- **Reports with CSV export, and a hash-chained audit trail** (committee and auditor read-only access).

## Vocabulary

| Concept | Shown as | Internal name (code/API) |
|---|---|---|
| Site / complex | Site | `location` |
| Management office | Management office | location kind `HQ` |
| Flat, villa, office, shop | Unit | `unit` |
| Resident, employee, site staff | People: Resident, Employee or Site staff | `personnel`, `personType` |
| Member ID | Member ID | `memberCode` |
| Access card or tag | Access card / tag | `credential` |
| Daily help, vendor, contractor | Staff & vendors | `contractor` |
| Agency or vendor company | Agency / company | `contractor_company` |
| Temporary pass (movers, interiors, long-stay guest) | Temporary pass | `temporary_access` |
| Unit host account | Host | user with role `HOST` and `unit_id` |

Internal table and enum names are kept where they are neutral (for example `personnel` and `PERSONNEL`). The interface always uses the words in the *Shown as* column.

## Demo dataset (synthetic)

All names, companies, plates and identifiers are fictional and marked "(Demo)" where an organization is named. No phone numbers are generated.

| Site | Type | Layout | Gates |
|---|---|---|---|
| Management Office (Demo) | Management office | — | — |
| Green Meadows Residency (Demo) | Residential | Towers A–D, flats | Main Gate, Service Gate, Vehicle Gate |
| Lakeview Villas (Demo) | Residential (gated community) | Villas and one tower | Main Gate, Vehicle Gate |
| Orchid Business Park (Demo) | Commercial | Buildings 1–3, tenant offices | Main Reception, Vehicle Gate, Goods Entry |
| Palm Plaza (Demo) | Mixed | Shops, offices and flats | Main Gate, Service Gate |

## Out of scope for this prototype

The following are not part of this prototype:
- Maintenance billing and payments, amenity booking, helpdesk or complaints, community notices.
- Real SMS, WhatsApp or push notifications: notifications are in-app.
- Real intercom, boom-barrier or turnstile control, ANPR, CCTV and biometrics.

[INTEGRATIONS.md](INTEGRATIONS.md) describes where such integrations would connect. The prototype is not security-certified or approved for operational use.
