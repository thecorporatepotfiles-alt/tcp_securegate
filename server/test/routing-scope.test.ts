import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { invalidatePermissionCache } from '../src/auth/permissions.js';
import { RESULT_INFO } from '../../shared/constants.js';
import { gateId, locationId, setup, unitId, userId, verify, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(() => {
  env = setup();
});
afterEach(() => {
  env.db.close();
  clock.set(null);
});

/** Today in the site's time zone is 2026-10-24 (T0 = 11:30 IST). */
const TODAY = '2026-10-24';
const visit = (over: Record<string, unknown> = {}) => ({
  locationId: locationId(env.db, 'GMR'),
  visitor: { fullName: 'Routing Probe Guest' },
  purpose: 'Dinner',
  visitDate: TODAY,
  arrivalTime: '12:00',
  departureTime: '16:00',
  ...over,
});
const notified = (type: string, relatedType: string, relatedId: number) =>
  (env.db.prepare('SELECT u.username FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.type = ? AND n.related_type = ? AND n.related_id = ? ORDER BY u.username').all(type, relatedType, relatedId) as {
    username: string;
  }[]).map((r) => r.username);

async function setSetting(key: string, value: unknown) {
  expect((await (await env.as('admin')).put(`/admin/settings/${key}`, { value })).status).toBe(200);
}

/** Give site managers visitors.approve, as an organization may choose to. */
async function siteManagersApprove() {
  const admin = await env.as('admin');
  const roles = (await admin.get('/admin/roles')).body.roles as { code: string; permissions: string[] }[];
  const current = roles.find((r) => r.code === 'LOCATION_ADMIN')!.permissions;
  expect((await admin.put('/admin/roles/LOCATION_ADMIN', { permissions: [...current, 'visitors.approve'] })).status).toBe(200);
}

// ---------------------------------------------------------------------------
// Default approver routing: never an account that cannot approve
// ---------------------------------------------------------------------------

describe('default approver routing', () => {
  it('a lone host’s invite with auto-approval off is confirmed at the gate; nobody is asked who cannot approve', async () => {
    await setSetting('visit.autoApproveHostInvites', false);
    const host = await env.as('gm.b0703');
    const res = await host.post('/visits', visit());
    expect(res.status).toBe(200);
    // The invite stays with its host; there is no other host and no site staff member approves visitors.
    expect(res.body).toMatchObject({ status: 'EXPECTED', approvingOfficerId: userId(env.db, 'gm.b0703'), decisionRoute: 'GATE', pass: null });
    expect(res.body.permissions).toMatchObject({ canApprove: false, selfApprovalBlocked: true });
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', res.body.id)).toEqual([]);
    expect((await (await env.as('gm.manager')).post(`/visits/${res.body.id}/approve`, {})).status).toBe(403);
    // Not in anyone's approval queue: nobody can decide it in the app.
    const queue = (await host.get('/visits', { approvalQueue: true, pageSize: 100 })).body as { items: { id: number }[]; total: number };
    expect(queue.items.map((v) => v.id)).not.toContain(res.body.id);
    expect(queue.total).toBe(queue.items.length);
    // At the gate: arrival, then the unit confirms by intercom.
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-MAIN');
    const queued = ((await guard.get(`/gate/${gate}/visitors`)).body as { id: number; decisionRoute: string }[]).find((v) => v.id === res.body.id);
    expect(queued?.decisionRoute).toBe('GATE');
    expect((await guard.post(`/gate/visits/${res.body.id}/arrive`, { gateId: gate })).body.decisionRoute).toBe('GATE');
    const ok = await guard.post(`/gate/visits/${res.body.id}/confirm-intercom`, { confirmedBy: 'Farhan Qureshi (B-0703)' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'INTERCOM', decisionRoute: null });
  });

  it('staff registering a visit for a unit without an app account: decided at the gate, the site office is told so', async () => {
    const admin = await env.as('admin');
    const res = await admin.post('/visits', visit({ hostUnitId: unitId(env.db, 'A-1203') }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ hostUserId: userId(env.db, 'gm.manager'), approvingOfficerId: userId(env.db, 'gm.manager'), decisionRoute: 'GATE' });
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', res.body.id)).toEqual([]);
    const told = env.db.prepare("SELECT body FROM notifications WHERE type = 'VISIT_CREATED_FOR_HOST' AND related_id = ? AND user_id = ?").get(res.body.id, userId(env.db, 'gm.manager')) as { body: string };
    expect(told.body).toMatch(/intercom/);
    const manager = await env.as('gm.manager');
    expect((await manager.get(`/visits/${res.body.id}`)).body.permissions.canApprove).toBe(false);
    expect((await manager.get('/visits', { approvalQueue: true, pageSize: 100 })).body.items.map((v: { id: number }) => v.id)).not.toContain(res.body.id);
    expect((await manager.post(`/visits/${res.body.id}/approve`, {})).status).toBe(403);
    // With intercom confirmation off, a visit nobody could approve is refused up front.
    await setSetting('visit.allowIntercomConfirmation', false);
    const refused = await admin.post('/visits', visit({ hostUnitId: unitId(env.db, 'A-1203') }));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/approvingOfficerId/);
    // A unit with a host account is unaffected: the unit decides.
    const hosted = await admin.post('/visits', visit({ hostUnitId: unitId(env.db, 'B-0703') }));
    expect(hosted.body).toMatchObject({ approvingOfficerId: userId(env.db, 'gm.b0703'), decisionRoute: 'UNIT' });
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', hosted.body.id)).toEqual(['gm.b0703']);
  });

  it('site staff who approve visitors are the default when the unit cannot decide (method STAFF)', async () => {
    await siteManagersApprove();
    const admin = await env.as('admin');
    const res = await admin.post('/visits', visit({ hostUnitId: unitId(env.db, 'A-1203') }));
    expect(res.body).toMatchObject({ approvingOfficerId: userId(env.db, 'gm.manager'), decisionRoute: 'APPROVER' });
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', res.body.id)).toEqual(['gm.manager']);
    expect((await (await env.as('gm.manager')).get('/visits', { approvalQueue: true, pageSize: 100 })).body.items.map((v: { id: number }) => v.id)).toContain(res.body.id);
    const ok = await (await env.as('gm.manager')).post(`/visits/${res.body.id}/approve`, {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'STAFF', decisionRoute: null });
    // A lone host's invite without auto-approval goes to them too.
    await setSetting('visit.autoApproveHostInvites', false);
    const lone = await (await env.as('gm.b0703')).post('/visits', visit());
    expect(lone.body).toMatchObject({ approvingOfficerId: userId(env.db, 'gm.manager'), decisionRoute: 'APPROVER' });
    // Walk-ins: the unit's hosts first; for a unit without an app account, the site staff approver is asked.
    const guard = await env.as('gm.guard');
    const walk = (unit: string) =>
      guard.post('/gate/walk-in', { gateId: gateId(env.db, 'GMR-MAIN'), visitor: { fullName: `Walk In ${unit}` }, hostUnitId: unitId(env.db, unit), purpose: 'Friends', departureTime: '16:00' });
    const hostless = await walk('A-1203');
    expect(hostless.body).toMatchObject({ status: 'HOST_NOTIFIED', unitHostCount: 0, decisionRoute: 'APPROVER' });
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', hostless.body.id)).toEqual(['gm.manager']);
    const hosted = await walk('A-1204');
    expect(hosted.body.decisionRoute).toBe('UNIT');
    expect(notified('VISIT_APPROVAL_REQUESTED', 'visit', hosted.body.id)).toEqual([]);
  });

  it('My home tells the unit which visits it decides', async () => {
    await setSetting('visit.autoApproveHostInvites', false);
    const lone = await (await env.as('gm.b0703')).post('/visits', visit());
    const home = (await (await env.as('gm.b0703')).get('/me/home')).body;
    expect(home.pendingApprovals.find((v: { id: number }) => v.id === lone.body.id)).toMatchObject({ decisionRoute: 'GATE', canDecide: false });
    const mehta = (await (await env.as('gm.a1204b')).get('/me/home')).body;
    expect(mehta.pendingApprovals.length).toBeGreaterThan(0);
    expect(mehta.pendingApprovals.every((v: { decisionRoute: string }) => ['UNIT', 'APPROVER', 'GATE'].includes(v.decisionRoute))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Host privacy: notifications, visitor records
// ---------------------------------------------------------------------------

describe('host privacy, beyond the API surface', () => {
  it('a HOST role_permissions row outside the ceiling never brings site-wide notifications to hosts', async () => {
    env.db.prepare("INSERT INTO role_permissions (role_code, permission_code) VALUES ('HOST', 'deliveries.authorize'), ('HOST', 'alerts.resolve'), ('HOST', 'gate.manual_review')").run();
    invalidatePermissionCache(env.db);
    const hosts = ['gm.a1204', 'gm.a1204b'];
    const alertsBefore = env.db.prepare("SELECT COUNT(*) AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.role_code = 'HOST' AND n.type = 'ALERT'").get() as { n: number };
    const guard = await env.as('gm.guard');
    const d = await guard.post('/gate/deliveries', {
      gateId: gateId(env.db, 'GMR-SERVICE'),
      category: 'PARCEL',
      company: 'QuickBasket (Demo)',
      courierName: 'Latent Probe Rider',
      recipientUnitId: unitId(env.db, 'B-0703'),
      description: 'Box',
      itemCount: 1,
    });
    expect(d.body.status).toBe('AWAITING_AUTHORIZATION');
    const told = notified('DELIVERY_ARRIVED', 'delivery', d.body.id);
    expect(told).toContain('gm.b0703'); // the unit
    expect(told).toContain('gm.manager'); // site staff who decide deliveries
    for (const h of hosts) expect(told).not.toContain(h);
    // An alert at the site (a blocked card at the gate) reaches site staff, not hosts.
    const blocked = env.db
      .prepare(
        `SELECT c.credential_number AS n FROM credentials c JOIN personnel_locations pl ON pl.personnel_id = c.personnel_id AND pl.location_id = ? WHERE c.status = 'BLOCKED' LIMIT 1`,
      )
      .get(locationId(env.db, 'GMR')) as { n: string };
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', blocked.n)).result).toBe('BLOCKED_CREDENTIAL');
    const alertsAfter = env.db.prepare("SELECT COUNT(*) AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.role_code = 'HOST' AND n.type = 'ALERT'").get() as { n: number };
    expect(alertsAfter.n).toBe(alertsBefore.n);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE type = 'ALERT'").get() as { n: number }).n).toBeGreaterThan(0);
  });

  it('a visitor record entered for another unit or site is not reused (nor disclosed) for a host', async () => {
    const villa = await env.as('lv.v12');
    const shared = { fullName: 'Shared Probe Visitor', phone: '+00 0000 0001', company: 'Villa Probe Co (Demo)', email: 'shared@example.invalid' };
    const lv = await villa.post('/visits', visit({ locationId: locationId(env.db, 'LVV'), visitor: shared }));
    expect(lv.status).toBe(200);
    const host = await env.as('gm.a1204');
    const mine = await host.post('/visits', visit({ visitor: { fullName: 'Shared Probe Visitor', phone: '+00 0000 0001' } }));
    expect(mine.status).toBe(200);
    expect(mine.body.visitorId).not.toBe(lv.body.visitorId);
    expect(mine.body).toMatchObject({ visitorCompany: null, visitorEmail: null });
    const found = (await host.get('/lookups/visitors', { q: 'Shared Probe' })).body as { id: number; company: string | null }[];
    expect(found.map((v) => v.id)).toEqual([mine.body.visitorId]);
    // The household itself reuses its own record; so does the gate of the same site.
    const again = await (await env.as('gm.a1204b')).post('/visits', visit({ visitor: { fullName: 'shared probe visitor', phone: '+00 0000 0001' } }));
    expect(again.body.visitorId).toBe(mine.body.visitorId);
    const guard = await env.as('gm.guard');
    const w = await guard.post('/gate/walk-in', {
      gateId: gateId(env.db, 'GMR-MAIN'),
      visitor: { fullName: 'Shared Probe Visitor', phone: '+00 0000 0001' },
      hostUnitId: unitId(env.db, 'A-1204'),
      purpose: 'Friends',
      departureTime: '16:00',
    });
    expect(w.body.visitorCompany).toBeNull();
    expect((env.db.prepare('SELECT visitor_id AS v FROM visits WHERE id = ?').get(w.body.id) as { v: number }).v).toBe(mine.body.visitorId);
  });
});

// ---------------------------------------------------------------------------
// Guards: what the gate needs, nothing more
// ---------------------------------------------------------------------------

describe('guard scope', () => {
  it('unit detail for a guard: the unit, its hosts and counts — not who lives there, who is inside or its history', async () => {
    const unit = unitId(env.db, 'A-1204');
    const guard = await env.as('gm.guard');
    const g = await guard.get(`/units/${unit}`);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ code: 'A-1204', occupantName: 'Mehta family', people: null, vehicles: null, staff: null, recentVisits: null, recentDeliveries: null });
    expect(g.body.hosts).toHaveLength(2);
    expect(g.body.peopleCount).toBeGreaterThan(0);
    expect(JSON.stringify(g.body)).not.toMatch(/presenceState|GMR-R-|INSIDE/);
    // Site managers see everything, including presence; the unit's own host sees its own unit.
    const m = (await (await env.as('gm.manager')).get(`/units/${unit}`)).body;
    expect(m.people.some((p: { presenceState: string | null }) => p.presenceState === 'INSIDE')).toBe(true);
    expect(m.vehicles.length).toBeGreaterThan(0);
    const own = (await (await env.as('gm.a1204')).get(`/units/${unit}`)).body;
    expect(own.people.map((p: { name: string }) => p.name)).toContain('Ananya Mehta');
    expect(own.people.some((p: { presenceState: string | null }) => p.presenceState != null)).toBe(true);
    expect(Array.isArray(own.recentVisits)).toBe(true);
  });

  it('a pass or card of another site shows only which site it is for', async () => {
    const villa = await env.as('lv.v12');
    const lv = await villa.post('/visits', visit({ locationId: locationId(env.db, 'LVV'), visitor: { fullName: 'Wrong Site Probe' }, purpose: 'Birthday party guest' }));
    const token = (await villa.get(`/visits/${lv.body.id}/pass`)).body.token as string;
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-MAIN');
    const v = (await verify(guard, gate, 'VISITOR', token)) as unknown as { result: string; subject: { lines: { label: string; value: string }[] } };
    expect(v.result).toBe('WRONG_LOCATION');
    expect(v.subject.lines.map((l) => l.label)).toEqual(['Site']);
    expect(JSON.stringify(v.subject)).not.toMatch(/V-12|Pillai|Birthday/);
    // Demo samples drawn from another site name no one there.
    const samples = (await guard.get(`/gate/${gate}/demo-samples`)).body as { label: string; expected: string; input: string; mode: string; method: string }[];
    const wrongSite = samples.filter((s) => s.expected === RESULT_INFO.WRONG_LOCATION.label);
    expect(wrongSite.length).toBeGreaterThanOrEqual(2);
    for (const s of wrongSite) expect(['Card from another site', 'Vendor registered at another site'].includes(s.label) || s.label.startsWith('Pass issued for ')).toBe(true);
    for (const s of wrongSite) {
      const r = (await verify(guard, gate, s.mode, s.input, s.method)) as unknown as { result: string; subject: { lines: { label: string }[] } };
      expect(r.result).toBe('WRONG_LOCATION');
      expect(r.subject.lines.every((l) => ['Site', 'Registered at', 'Card / tag'].includes(l.label))).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Deliveries: leaving a parcel at the gate is the unit's decision
// ---------------------------------------------------------------------------

describe('hold at the gate', () => {
  const arrival = () => ({
    gateId: gateId(env.db, 'GMR-SERVICE'),
    category: 'PARCEL',
    company: 'ParcelGo (Demo)',
    courierName: 'Hold Probe Rider',
    recipientUnitId: unitId(env.db, 'B-0703'),
    description: 'Box',
    itemCount: 1,
  });

  it('a guard cannot decide “leave at the gate” for the unit unless guards may decide deliveries', async () => {
    const guard = await env.as('gm.guard');
    const d = (await guard.post('/gate/deliveries', arrival())).body;
    expect(d.status).toBe('AWAITING_AUTHORIZATION');
    expect(d.permissions.canHoldAtGate).toBe(false);
    const refused = await guard.post(`/deliveries/${d.id}/hold-at-gate`, {});
    expect(refused.status).toBe(403);
    expect((env.db.prepare('SELECT status, held_at_gate AS h FROM deliveries WHERE id = ?').get(d.id) as { status: string; h: number })).toEqual({ status: 'AWAITING_AUTHORIZATION', h: 0 });
    // Site staff who decide deliveries may; so may guards when the organization allows it.
    const manager = await env.as('gm.manager');
    const d2 = (await guard.post('/gate/deliveries', arrival())).body;
    expect((await manager.post(`/deliveries/${d2.id}/hold-at-gate`, {})).status).toBe(200);
    await setSetting('gate.guardCanAuthorizeDelivery', true);
    expect((await guard.get(`/deliveries/${d.id}`)).body.permissions.canHoldAtGate).toBe(true);
    expect((await guard.post(`/deliveries/${d.id}/hold-at-gate`, {})).status).toBe(200);
  });

  it('once the unit allowed it in, the gate may take the parcel instead', async () => {
    const guard = await env.as('gm.guard');
    const d = (await guard.post('/gate/deliveries', arrival())).body;
    expect((await (await env.as('gm.b0703')).post(`/deliveries/${d.id}/authorize`, {})).body.status).toBe('AUTHORIZED');
    const held = await guard.post(`/deliveries/${d.id}/hold-at-gate`, {});
    expect(held.status).toBe(200);
    expect(held.body).toMatchObject({ status: 'RECEIVED', heldAtGate: 1 });
  });
});

// ---------------------------------------------------------------------------
// Register and reports: unit and block filters
// ---------------------------------------------------------------------------

describe('unit and block filters', () => {
  it('contractor movement can be narrowed to the unit a crew works for', async () => {
    const manager = await env.as('gm.manager');
    const defs = (await manager.get('/reports')).body as { key: string; filters: { unit?: string } }[];
    expect(defs.find((d) => d.key === 'contractor-movement')!.filters.unit).toBe('subject');
    const crew = env.db
      .prepare(
        `SELECT cu.unit_id AS unit, c.id FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id
         WHERE c.category = 'CONTRACTOR' AND c.location_id = ? AND EXISTS (SELECT 1 FROM movement_events e WHERE e.subject_type = 'CONTRACTOR' AND e.subject_id = c.id) LIMIT 1`,
      )
      .get(locationId(env.db, 'GMR')) as { unit: number; id: number };
    const all = await manager.get('/reports/contractor-movement', { pageSize: 500 });
    const forUnit = await manager.get('/reports/contractor-movement', { unitId: crew.unit, pageSize: 500 });
    expect(forUnit.status).toBe(200);
    expect(forUnit.body.total).toBeGreaterThan(0);
    expect(forUnit.body.total).toBeLessThan(all.body.total);
    const serving = (id: number) => !!env.db.prepare('SELECT 1 FROM contractor_units WHERE contractor_id = ? AND unit_id = ?').get(id, crew.unit);
    expect(forUnit.body.items.every((r: { subjectId: number }) => serving(r.subjectId))).toBe(true);
  });

  it('a block name used at two sites needs the site; one site’s block never merges with another’s', async () => {
    const lv = await env.as('lv.manager');
    const created = await lv.post('/units', { locationId: locationId(env.db, 'LVV'), block: 'Tower A', number: '101', code: 'TA-101', unitType: 'FLAT', occupantName: 'Probe family (Demo)' });
    expect(created.status).toBe(200);
    const mgmt = await env.as('mgmt.admin');
    const ambiguous = await mgmt.get('/events', { block: 'Tower A' });
    expect(ambiguous.status).toBe(400);
    expect(ambiguous.body.error.message).toMatch(/locationId/);
    expect((await mgmt.get('/reports/delivery-activity', { block: 'Tower A' })).status).toBe(400);
    const gmr = locationId(env.db, 'GMR');
    const atGmr = await mgmt.get('/events', { block: 'Tower A', locationId: gmr, pageSize: 1 });
    expect(atGmr.status).toBe(200);
    // A site manager has one site, so the block is unambiguous for them.
    const manager = await env.as('gm.manager');
    const own = await manager.get('/events', { block: 'Tower A', pageSize: 1 });
    expect(own.body.total).toBe(atGmr.body.total);
    expect(own.body.total).toBeGreaterThan(0);
    const deliveries = await mgmt.get('/reports/delivery-activity', { block: 'Tower A', locationId: gmr, pageSize: 500 });
    expect(deliveries.body.total).toBeGreaterThan(0);
    expect(deliveries.body.items.every((r: { locationId: number }) => r.locationId === gmr)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Seed: the walkthrough's records exist
// ---------------------------------------------------------------------------

describe('seed', () => {
  it('has walk-ins approved by a host and by intercom, and a car for the featured flat', async () => {
    const walkIns = (method: string) =>
      (env.db.prepare("SELECT COUNT(*) AS n FROM visits WHERE source = 'WALK_IN' AND approval_method = ? AND status IN ('APPROVED','INSIDE','OVERDUE','EXITED')").get(method) as { n: number }).n;
    expect(walkIns('HOST')).toBeGreaterThan(0);
    expect(walkIns('INTERCOM')).toBeGreaterThan(0);
    const home = (await (await env.as('gm.a1204')).get('/me/home')).body;
    expect(home.vehicles.some((v: { category: string; parkingSlot: string | null }) => v.category === 'CAR' && v.parkingSlot)).toBe(true);
    expect((await (await env.as('lv.v12')).get('/me/home')).body.vehicles.length).toBeGreaterThan(0);
  });
});
