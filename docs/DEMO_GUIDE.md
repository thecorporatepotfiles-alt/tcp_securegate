# Demonstration walkthrough (about 15–20 minutes)

This script has two tracks:

- **Track A: apartment complex** (about 13 minutes), for an owners' association committee or a society or estate manager. It uses *Green Meadows Residency (Demo)*.
- **Track B: office complex** (about 6 minutes), for a facility manager of a business park. It uses *Orchid Business Park (Demo)* and the management office.

Each track stands on its own after step 0. Running both takes about 20 minutes if the optional steps are kept short. Steps describe actions in plain words; screen names may differ slightly from the wording here.

**Say at the start:** all data is synthetic and every verification is simulated. The banner shows this on every screen. Every demo account uses the synthetic password `SecureGate-Demo-2026`, and the sign-in page also offers one-click demo roles. Times are shown in the configured time zone (default IST).

Tip: use two browser windows. Use a desktop window for residents and management, and a narrow or tablet window (or a real tablet on the LAN) for the guard's gate screen.

## 0. Before you start (1 min)

1. Start from a clean dataset: sign in as `admin` and reset the demo data from the system and demo page, or run `npm run db:reset`.
2. Open the sign-in page and point out the demo roles. Each role sees a different menu. Permissions, site limits and the host privacy rule are enforced by the server, not just hidden in the interface.

---

## Track A: apartment complex (Green Meadows Residency)

### A1. A resident invites a guest and shares the pass (2 min): `gm.a1204`

1. Sign in as **`gm.a1204`** (Ananya Mehta, flat A-1204) and open **My home**. Point out that everything on it belongs to A-1204: visitors waiting for a decision, deliveries at the gate, upcoming visitors, today's daily help, the household and the flat's vehicles.
2. Invite a guest: enter the guest's name, today's date and a time window, and optionally a vehicle. The visit is for A-1204; a host can only invite visitors for their own unit.
3. With the default setting *Auto-approve host invites*, the invite is approved at once and a pass with a QR code is issued. The QR holds only an opaque signed token, with no name or flat number in it.
4. Save the QR image. In real use the resident would send it to the guest themselves. The prototype sends no messages.

### A2. The guest arrives with the pass (2 min): `gm.guard`

1. In the second window, sign in as **`gm.guard`**. The gate screen opens for Green Meadows Main Gate, with large tiles and little typing.
2. Scan the visitor's QR: pick the pass in the simulated scanner, use *Scan from photo* with the saved image, or scan it with the device camera over HTTPS. The result is **Verified**. Then record the entry. Stress that the scan only identified the pass: nothing is recorded until the guard confirms.
3. Scan the same pass again. Only an exit is offered now. Record the exit, then scan once more: the pass is **Already used**.
4. Verify an access card with the mock reader and pick the *blocked card* sample. The result is a blocked card, and the guard is told not to admit. There is no button to override it.

### A3. A walk-in waits for the resident, then is confirmed by intercom (3 min): `gm.guard`, `gm.b0703`

1. As **`gm.guard`**, register a walk-in visitor. Find the unit by typing `B-0703` or part of the occupant's name, then enter the visitor's name and purpose. Every host account of B-0703 is notified. The visitor waits, and no entry can be recorded yet.
2. Optional: sign in as **`gm.b0703`** and open My home. The waiting visitor is shown with *approve* and *decline*, one tap each. Leave it unanswered to continue the script. Approving here instead is the normal path, and the visit is then recorded as approved by the host.
3. Back as `gm.guard`, open the waiting visitor and record a **confirmation by intercom or phone**. Enter the name of the person in the flat who confirmed, and optionally a note. The visit is approved, a pass is issued, and B-0703's hosts are notified that it was approved by intercom.
4. Verify the visitor and record the entry.
5. Point out that the intercom confirmation is an explicit approval with a name on it. It records who confirmed, which guard recorded it and when, and it appears in the audit trail. It is not a bypass, and the System Administrator can switch it off. The prototype places no call; the guard uses the site's existing intercom or phone.

### A4. A delivery left at the gate, collected later (2 min): `gm.guard`, `gm.a1204`

1. As **`gm.guard`**, register a delivery for flat **A-1204**: a courier company such as *ParcelGo (Demo)*, a category and the number of items. The delivery waits for a decision, and A-1204's hosts are notified.
2. As **`gm.a1204`**, open My home and choose **Leave at the gate** for that delivery. The parcel is held at the gate. Back at the gate, the guard records the courier leaving as usual.
3. Later the resident picks up the parcel. Mark it **collected** as the guard (or as the resident on My home). Who collected it, and when, is recorded.
4. Mention the other two choices: **Allow to my door** (the courier is verified and enters) and **Decline**. A resident can also register an **expected delivery** in advance, which needs no further approval when it arrives.

### A5. Daily help and resident privacy (1 min): `gm.a1204`

1. On My home for A-1204, show **today's daily help**: name, role, whether they are inside, and first entry and last exit times. Entries and exits of daily help notify the hosts of every flat they serve.
2. Privacy: show that `gm.a1204` has no Who is inside, register or reports in the menu, and sees only A-1204's visitors, deliveries, daily help and vehicles.
3. To prove it, open the B-0703 walk-in from A3 as `gm.manager` (or as `gm.b0703`), copy the page address, and open it as `gm.a1204`. The result is *not found*: the server does not even confirm that the record exists.
4. Optional: sign in as **`gm.a1204b`** (the second host of A-1204). This account sees the same flat's items, and either host can answer a request.

### A6. The site manager's view (2 min): `gm.manager`

1. Sign in as **`gm.manager`** and open **Who is inside**: live presence at Green Meadows by category (residents and staff, visitors, daily help, vendors and contractors, deliveries, vehicles).
2. Open the **register** and filter it by unit **B-0703** (or by block B). The walk-in's entry from A3 appears. Open an event and **void** it with a reason. The original stays visible, struck through, the correction is audited, and Who is inside updates.
3. Open unit **A-1204**: people and their relationship (owner, tenant, family member), host accounts, vehicles with parking slots, daily help serving the flat, and recent visits and deliveries.
4. Open **Alerts**. The blocked-card attempt from A2 raised an alert. Acknowledge it, then resolve it with a note. Optionally record a **shift handover**.

### A7. Committee and auditor (1 min): `auditor`

1. Sign in as **`auditor`** (committee member or auditor, read-only). Open **Reports**, pick a report such as visitor register or delivery activity for Green Meadows over the last 7 days, and **export the CSV**.
2. Open the **audit trail**, filter by action (for example the intercom confirmation from A3), and **verify integrity**. The hash chain is intact.
3. Try any change. It is refused, because this role is read-only.

---

## Track B: office complex (Orchid Business Park)

### B1. An employee invites a client with an ID check (2 min): `obp.host`, `obp.manager`, `obp.reception`

1. Sign in as **`obp.host`** (employee host, office B2-305). Invite a client for today and tick the option that an ID check is required before the pass. A site can also require the ID check for every visit through a workflow setting.
2. The invite is approved, but **no pass exists until the ID check is recorded**. As **`obp.reception`** at Main Reception, enter the visit's reference (shown on the host's visit page): the reception screen shows that the ID check is pending and no pass has been issued.
3. Record the ID check with a short note. In the default role setup this permission belongs to the Site Manager, so sign in as **`obp.manager`** to record it. The System Administrator can grant it to other roles under roles and permissions. The prototype stores no ID-document number or image, only who recorded the check, when, and the note.
4. As `obp.reception`, verify the client's pass and record the entry. Later, record the exit.

### B2. Goods entry delivery (1 min): `obp.reception`, `obp.host`

1. As **`obp.reception`**, switch the gate to **Goods Entry** (guards can use any gate of their own site).
2. Register a delivery for office **B2-305**, for example a large item, and enter the goods vehicle's registration. The vehicle's movement is recorded separately from the people inside.
3. As `obp.host`, allow it to proceed from My home. At Goods Entry, verify the delivery and record entry and, later, departure.

### B3. A vendor with permitted hours (1 min): `obp.manager`, `obp.reception`

1. As **`obp.manager`**, open **Staff & vendors** and show a vendor (for example pest control or plumbing): the agency, the sponsoring unit or site office, the permitted days and hours, and the QR pass.
2. As **`obp.reception`**, use the simulated scanner's sample for someone **outside permitted hours** (the samples are drawn from the guard's own site; if this gate has none, show it at Green Meadows as `gm.guard`). The result is *Outside permitted hours*. Refer it for manual review with a note.
3. As `obp.manager` (or `gm.manager` for Green Meadows), approve the manual review with a note. Back at reception, the single approved movement can now be recorded, and it is marked as recorded after review.
4. Also try the *wrong site* sample: a vendor registered at another site is shown as *Wrong site*.

### B4. The management office view (2 min): `mgmt.admin`

1. Sign in as **`mgmt.admin`**. The **dashboard** covers all sites, and every tile is computed from stored records. Click a tile to open the filtered list behind it.
2. Change the date filter to the last 7 days, then switch the site selector to one site to drill down. Use the table view on a chart to show the accessible version.
3. Open **Reports**, choose the site-wise activity report and **export the CSV**. Show alerts and exceptions across sites.
4. Show **site isolation**: sign in as **`lv.manager`**. Green Meadows records do not appear, and opening a Green Meadows record address returns *not found*.

---

## Governance (optional, 2 min): `admin`

- **Roles and permissions**: the permission matrix for each role.
- **Workflow settings**: auto-approve host invites, intercom confirmation, leave at the gate, notifying units when daily help or vendors enter and leave, the ID check requirement, visitor and delivery status rules, alert rules and thresholds.
- **Sites, gates and units**, and the **system and demo** page: run the time-based checks, see the simulated reader status, reset the demo data.

## Talking points

- It replaces the paper register with one accountable record, and needs no hardware. A documented integration boundary exists for intercoms, readers, barriers and notification channels later.
- Every movement is an append-only event. Status is derived from events, never edited, and corrections are auditable.
- A QR scan only identifies a pass. The guard verifies and then records, and denied results cannot be recorded.
- Residents and employees see only their own unit. Other flats' visitors, and who is inside the site, stay hidden from them.
- An intercom confirmation is an approval with a name on it, not a bypass.
- It supports the site's existing procedures. It does not admit anyone automatically or replace the guard's judgement.
- This is a prototype with synthetic data. It is not certified or approved for operational use, and a real deployment needs data-protection work first (see [SECURITY.md](SECURITY.md)).
