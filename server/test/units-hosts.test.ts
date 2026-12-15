import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { gateId, locationId, record, setup, unitId, userId, verify, type Client, type TestEnv } from './helpers.js';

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
const ids = (body: { items: { id: number }[] }) => body.items.map((r) => r.id);
const types = (body: { items: { type: string }[] }) => body.items.map((n) => n.type);
const notificationsFor = (username: string, relatedType: string, relatedId: number) =>
  (env.db.prepare('SELECT type FROM notifications WHERE user_id = ? AND related_type = ? AND related_id = ?').all(userId(env.db, username), relatedType, relatedId) as { type: string }[]).map(
    (r) => r.type,
  );

async function setSetting(key: string, value: unknown) {
  const admin = await env.as('admin');
  expect((await admin.put(`/admin/settings/${key}`, { value })).status).toBe(200);
}

// ---------------------------------------------------------------------------
// Units API
// ---------------------------------------------------------------------------

describe('units API', () => {
  it('lists units of the caller’s sites with counts, filters and blocks', async () => {
    const guard = await env.as('gm.guard');
    const all = await guard.get('/units', { pageSize: 200 });
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(192);
    expect(new Set(all.body.items.map((u: { locationName: string }) => u.locationName))).toEqual(new Set(['Green Meadows Residency (Demo)']));
    const a1204 = (await guard.get('/units', { q: 'A-1204' })).body.items[0];
    expect(a1204).toMatchObject({ code: 'A-1204', block: 'Tower A', floor: 12, unitType: 'FLAT', occupantName: 'Mehta family', status: 'OCCUPIED', hostCount: 2 });
    for (const k of ['id', 'number', 'locationId', 'locationName', 'peopleCount', 'vehicleCount', 'staffCount', 'parkingSlots']) expect(a1204).toHaveProperty(k);
    expect(a1204.staffCount).toBeGreaterThanOrEqual(2); // Sunita Devi and Kamala Bai
    // "1204" and "a1204" find it too; occupants are searchable.
    expect((await guard.get('/units', { q: 'a1204' })).body.items.map((u: { code: string }) => u.code)).toContain('A-1204');
    expect((await guard.get('/units', { q: 'Qureshi' })).body.items.map((u: { code: string }) => u.code)).toContain('B-0703');
    const towerB = await guard.get('/units', { block: 'Tower B', pageSize: 100 });
    expect(towerB.body.total).toBe(48);
    const vacant = await guard.get('/units', { status: 'VACANT', pageSize: 100 });
    expect(vacant.body.items.every((u: { status: string }) => u.status === 'VACANT')).toBe(true);
    expect((await guard.get('/units', { locationId: locationId(env.db, 'LVV') })).status).toBe(403);
    const blocks = await guard.get('/units/blocks');
    expect(blocks.body.map((b: { block: string; units: number }) => [b.block, b.units])).toEqual([
      ['Tower A', 48],
      ['Tower B', 48],
      ['Tower C', 48],
      ['Tower D', 48],
    ]);
    // The management office sees every site's units.
    expect((await (await env.as('mgmt.admin')).get('/units')).body.total).toBe((env.db.prepare('SELECT COUNT(*) AS n FROM units').get() as { n: number }).n);
  });

  it('unit detail shows people, hosts, vehicles, staff and recent visits and deliveries', async () => {
    const manager = await env.as('gm.manager');
    const d = await manager.get(`/units/${unitId(env.db, 'A-1204')}`);
    expect(d.status).toBe(200);
    expect(d.body.code).toBe('A-1204');
    expect(d.body.people.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['Ananya Mehta', 'Rohan Mehta']));
    expect(d.body.people[0]).toEqual(expect.objectContaining({ personType: 'RESIDENT', relationship: expect.any(String), memberCode: expect.any(String) }));
    expect(d.body.hosts.map((h: { userId: number }) => h.userId).sort()).toEqual([userId(env.db, 'gm.a1204'), userId(env.db, 'gm.a1204b')].sort());
    expect(d.body.staff.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['Sunita Devi', 'Kamala Bai']));
    expect(Array.isArray(d.body.vehicles)).toBe(true);
    expect(d.body.recentVisits.length).toBeGreaterThan(0);
    expect(d.body.recentVisits.length).toBeLessThanOrEqual(10);
    expect(d.body.recentDeliveries.length).toBeGreaterThan(0);
    expect(d.body.canManage).toBe(true);
    // Another site's manager is told it does not exist.
    expect((await (await env.as('lv.manager')).get(`/units/${unitId(env.db, 'A-1204')}`)).status).toBe(404);
  });

  it('site managers create and edit units at their site only (audited); guards cannot', async () => {
    const manager = await env.as('gm.manager');
    const body = { locationId: locationId(env.db, 'GMR'), block: 'Tower E', floor: 1, number: '01', code: 'e-0101', unitType: 'FLAT', occupantName: 'Test family (Demo)' };
    const created = await manager.post('/units', body);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ code: 'E-0101', block: 'Tower E', status: 'OCCUPIED', peopleCount: 0, hostCount: 0 });
    expect((await manager.post('/units', { ...body, code: 'E-0101' })).body.error.code).toBe('DUPLICATE_UNIT_CODE');
    expect((await manager.post('/units', { ...body, locationId: locationId(env.db, 'LVV'), code: 'X-1' })).status).toBe(404);
    expect((await manager.post('/units', { ...body, locationId: locationId(env.db, 'MGT'), code: 'X-2' })).status).toBe(404);
    const edited = await manager.patch(`/units/${created.body.id}`, { status: 'VACANT', occupantName: null, parkingSlots: 'P1-001' });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ status: 'VACANT', occupantName: null, parkingSlots: 'P1-001', block: 'Tower E' });
    expect((await manager.patch(`/units/${created.body.id}`, { code: 'A-1204' })).status).toBe(409);
    const audits = env.db.prepare("SELECT action FROM audit_events WHERE entity_type = 'unit' AND entity_id = ? ORDER BY id").all(String(created.body.id)) as { action: string }[];
    expect(audits.map((a) => a.action)).toEqual(['unit.create', 'unit.update']);
    const guard = await env.as('gm.guard');
    expect((await guard.post('/units', { ...body, code: 'E-0102' })).status).toBe(403);
    expect((await guard.patch(`/units/${created.body.id}`, { status: 'OCCUPIED' })).status).toBe(403);
    expect((await (await env.as('lv.manager')).patch(`/units/${created.body.id}`, { status: 'OCCUPIED' })).status).toBe(404);
    expect((await (await env.as('auditor')).post('/units', { ...body, code: 'E-0103' })).status).toBe(403);
  });

  it('unit lookup at the gate: by flat number or occupant, with host names, at the guard’s own site', async () => {
    const guard = await env.as('gm.guard');
    const byCode = await guard.get('/lookups/units', { q: '1204' });
    expect(byCode.status).toBe(200);
    expect(byCode.body.length).toBeLessThanOrEqual(15);
    const a1204 = byCode.body.find((u: { code: string }) => u.code === 'A-1204');
    expect(a1204).toMatchObject({ block: 'Tower A', unitType: 'FLAT', occupantName: 'Mehta family', hostCount: 2 });
    expect(a1204.hosts.map((h: { name: string }) => h.name)).toHaveLength(2);
    expect((await guard.get('/lookups/units', { q: 'A-1204' })).body[0].code).toBe('A-1204'); // exact code first
    expect((await guard.get('/lookups/units', { q: 'Nair' })).body.map((u: { code: string }) => u.code)).toContain('A-1203');
    // Units of another site are never listed for this guard.
    expect((await guard.get('/lookups/units', { q: 'V-12' })).body).toEqual([]);
    expect((await guard.get('/lookups/units', { q: 'V-12', locationId: locationId(env.db, 'LVV') })).status).toBe(403);
    expect((await (await env.as('lv.guard')).get('/lookups/units', { q: 'V-12' })).body[0].code).toBe('V-12');
  });
});

// ---------------------------------------------------------------------------
// Host privacy: a host sees only its own unit's records
// ---------------------------------------------------------------------------

describe('host privacy (non-negotiable)', () => {
  /** Records of A-1203 (the Mehtas' neighbours, Nair family) created by site staff. */
  async function neighbourRecords() {
    const manager = await env.as('gm.manager');
    const unit = unitId(env.db, 'A-1203');
    const visit = await manager.post('/visits', {
      locationId: locationId(env.db, 'GMR'),
      hostUnitId: unit,
      visitor: { fullName: 'Neighbour Guest Probe' },
      purpose: 'Family visit',
      visitDate: TODAY,
      arrivalTime: '12:00',
      departureTime: '15:00',
    });
    expect(visit.status).toBe(200);
    const delivery = await manager.post('/deliveries', {
      locationId: locationId(env.db, 'GMR'),
      recipientUnitId: unit,
      category: 'PARCEL',
      company: 'ParcelGo (Demo)',
      courierName: 'Rider',
      description: 'Box',
      itemCount: 1,
    });
    expect(delivery.status).toBe(200);
    const vehicle = await manager.post('/vehicles', {
      registration: 'DM 07 NB 1203',
      category: 'CAR',
      ownerType: 'OTHER',
      ownerName: 'Rakesh Nair',
      locationId: locationId(env.db, 'GMR'),
      unitId: unit,
      parkingSlot: 'A-B1-1203',
    });
    expect(vehicle.status).toBe(200);
    const company = (env.db.prepare("SELECT id FROM contractor_companies WHERE name = 'Independent (Demo)'").get() as { id: number }).id;
    const staff = await manager.post('/contractors', {
      companyId: company,
      fullName: 'Leela Probe',
      category: 'SERVICE',
      sponsoringDepartment: 'A-1203',
      purpose: 'Cook',
      locationId: locationId(env.db, 'GMR'),
      validFrom: TODAY,
      validUntil: '2027-10-24',
      windowStart: '06:00',
      windowEnd: '20:00',
      allowedDays: '1111111',
      unitIds: [unit],
    });
    expect(staff.status).toBe(200);
    const person = (env.db.prepare('SELECT id FROM personnel WHERE unit_id = ? LIMIT 1').get(unit) as { id: number }).id;
    return { visit: visit.body.id as number, delivery: delivery.body.id as number, vehicle: vehicle.body.id as number, staff: staff.body.id as number, person, unit };
  }

  it('a host of A-1204 cannot read A-1203’s visits, deliveries, staff, vehicles or people (404/403)', async () => {
    const n = await neighbourRecords();
    const host = await env.as('gm.a1204');
    // Visits
    expect(ids((await host.get('/visits', { pageSize: 200 })).body)).not.toContain(n.visit);
    expect(ids((await host.get('/visits', { pageSize: 200, unitId: n.unit })).body)).toEqual([]);
    expect((await host.get(`/visits/${n.visit}`)).status).toBe(404);
    expect((await host.get(`/visits/${n.visit}/pass`)).status).toBe(404);
    expect((await host.post(`/visits/${n.visit}/approve`, {})).status).toBe(404);
    expect((await host.post(`/visits/${n.visit}/reject`, { reason: 'Probe' })).status).toBe(404);
    expect((await host.post(`/visits/${n.visit}/cancel`, { reason: 'Probe' })).status).toBe(404);
    expect((await host.post(`/visits/${n.visit}/acknowledge`)).status).toBe(404);
    const waiting = (await host.get('/visits/waiting-list')).body;
    expect(Object.values(waiting.groups).flat().map((v) => (v as { id: number }).id)).not.toContain(n.visit);
    expect((await host.get('/lookups/visitors', { q: 'Neighbour Guest' })).body).toEqual([]);
    // Deliveries
    expect(ids((await host.get('/deliveries', { pageSize: 200 })).body)).not.toContain(n.delivery);
    expect((await host.get(`/deliveries/${n.delivery}`)).status).toBe(404);
    for (const action of ['authorize', 'acknowledge', 'hold-at-gate', 'collected']) expect((await host.post(`/deliveries/${n.delivery}/${action}`, {})).status).toBe(404);
    expect((await host.post(`/deliveries/${n.delivery}/reject`, { reason: 'Probe' })).status).toBe(404);
    expect((await host.post(`/deliveries/${n.delivery}/cancel`, { reason: 'Probe' })).status).toBe(404);
    // Daily help, vehicles and people: no directory access at all.
    for (const path of ['/contractors', `/contractors/${n.staff}`, '/vehicles', `/vehicles/${n.vehicle}`, '/personnel', `/personnel/${n.person}`, '/personnel/departments']) {
      expect([403, 404]).toContain((await host.get(path)).status);
    }
    expect((await host.get('/lookups/personnel', { q: 'Nair' })).body).toEqual([]);
    expect((await host.get('/lookups/contractors', { q: 'Leela' })).status).toBe(403);
    // Units: its own unit only.
    expect((await host.get(`/units/${n.unit}`)).status).toBe(404);
    expect((await host.get(`/units/${unitId(env.db, 'V-12')}`)).status).toBe(404);
    expect((await host.get('/units')).status).toBe(403);
    expect((await host.get('/lookups/units', { q: 'A-12' })).status).toBe(403);
    // Nothing of A-1203 reaches the Mehtas' home page.
    const home = (await host.get('/me/home')).body;
    // (Names of the Nair household; a courier may share the surname by chance.)
    expect(JSON.stringify(home)).not.toMatch(/Neighbour Guest Probe|Leela Probe|DM 07 NB 1203|Nair family|Rakesh Nair|Smita Nair/);
    // The second host of A-1204 is equally kept out.
    expect((await (await env.as('gm.a1204b')).get(`/visits/${n.visit}`)).status).toBe(404);
    // …and so is a host at another site.
    expect((await (await env.as('lv.v12')).get(`/deliveries/${n.delivery}`)).status).toBe(404);
  });

  it('hosts get no site-wide presence, register, reports, dashboard, alerts or exceptions', async () => {
    const host = await env.as('gm.a1204');
    const alert = (env.db.prepare('SELECT id FROM alerts WHERE location_id = ? LIMIT 1').get(locationId(env.db, 'GMR')) as { id: number }).id;
    const event = (env.db.prepare('SELECT id FROM movement_events WHERE location_id = ? LIMIT 1').get(locationId(env.db, 'GMR')) as { id: number }).id;
    for (const path of [
      '/presence',
      '/events',
      `/events/${event}`,
      '/dashboard',
      '/reports',
      '/reports/visitor-register',
      '/reports/daily-movement/export',
      '/alerts',
      `/alerts/${alert}`,
      '/exceptions',
      '/handovers',
      '/temporary-access',
      '/contractor-companies',
      '/credentials',
      '/manual-reviews',
      '/admin/locations',
      '/admin/users',
      '/audit/verify',
      `/gate/${gateId(env.db, 'GMR-MAIN')}/home`,
      `/gate/${gateId(env.db, 'GMR-MAIN')}/visitors`,
      `/gate/${gateId(env.db, 'GMR-MAIN')}/deliveries`,
      `/gate/${gateId(env.db, 'GMR-MAIN')}/alerts`,
      `/handover/summary?locationId=${locationId(env.db, 'GMR')}`,
    ]) {
      const [p, qs] = path.split('?');
      const res = await host.get(p, qs ? Object.fromEntries(new URLSearchParams(qs)) : {});
      expect([403, 404], path).toContain(res.status);
    }
  });

  it('a site-wide permission granted to hosts is refused, and never effective if present', async () => {
    const admin = await env.as('admin');
    const listing = (await admin.get('/admin/roles')).body as { roles: { code: string; permissions: string[] }[]; hostPermissionCeiling: string[] };
    const hostPerms = listing.roles.find((r) => r.code === 'HOST')!.permissions;
    expect([...hostPerms].sort()).toEqual([...listing.hostPermissionCeiling].sort());
    const refused = await admin.put('/admin/roles/HOST', { permissions: [...hostPerms, 'presence.view'] });
    expect(refused.status).toBe(400);
    // A grant left in the table by an older version (or a direct edit) is ignored.
    env.db.prepare("INSERT INTO role_permissions (role_code, permission_code) VALUES ('HOST', 'presence.view'), ('HOST', 'events.view'), ('HOST', 'visitors.view_all')").run();
    const host = await env.as('gm.a1204');
    expect((await host.get('/presence')).status).toBe(403);
    expect((await host.get('/events')).status).toBe(403);
    const n = (await host.get('/visits', { pageSize: 200 })).body.items as { hostUnitCode: string | null }[];
    expect(n.length).toBeGreaterThan(0);
    expect(n.every((v) => v.hostUnitCode === 'A-1204')).toBe(true);
  });

  it('lookups of approvers, hosts and recipients show a host only its own unit’s accounts', async () => {
    const gmr = locationId(env.db, 'GMR');
    const host = await env.as('gm.a1204');
    const mine = [userId(env.db, 'gm.a1204'), userId(env.db, 'gm.a1204b')];
    for (const path of ['/lookups/approvers', '/lookups/hosts', '/lookups/recipients']) {
      const res = await host.get(path, { locationId: gmr });
      expect(res.status, path).toBe(200);
      const unitHosts = (res.body as { id: number; unitId: number | null }[]).filter((u) => u.unitId != null).map((u) => u.id);
      expect(unitHosts.sort(), path).toEqual([...mine].sort());
      // Asking for another unit changes nothing for a host.
      const other = await host.get(path, { locationId: gmr, unitId: unitId(env.db, 'B-0703') });
      expect((other.body as { unitId: number | null }[]).every((u) => u.unitId == null || u.unitId === unitId(env.db, 'A-1204'))).toBe(true);
    }
    // Site staff narrow the lookup to one unit's hosts.
    const guard = await env.as('gm.guard');
    const forUnit = await guard.get(`/gate/${gateId(env.db, 'GMR-MAIN')}/hosts`, { unitId: unitId(env.db, 'B-0703') });
    expect((forUnit.body as { id: number; unitId: number | null }[]).filter((u) => u.unitId != null).map((u) => u.id)).toEqual([userId(env.db, 'gm.b0703')]);
    expect((await guard.get(`/gate/${gateId(env.db, 'GMR-MAIN')}/hosts`, { unitId: unitId(env.db, 'V-12') })).status).toBe(400);
  });

  it('notifications about another unit never reach a host', async () => {
    const n = await neighbourRecords();
    const guard = await env.as('gm.guard');
    // A walk-in, a delivery arriving and the neighbours' cook coming in.
    const w = await guard.post('/gate/walk-in', {
      gateId: gateId(env.db, 'GMR-MAIN'),
      visitor: { fullName: 'Walk In For Nairs' },
      hostUnitId: n.unit,
      purpose: 'Friends visiting',
      departureTime: '16:00',
    });
    expect(w.status).toBe(200);
    expect((await guard.post(`/gate/deliveries/${n.delivery}/arrive`, { gateId: gateId(env.db, 'GMR-SERVICE') })).status).toBe(200);
    const token = (await (await env.as('gm.manager')).get(`/contractors/${n.staff}/pass`)).body.token as string;
    const v = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'CONTRACTOR', token);
    expect((await record(guard, v.attemptId, 'ENTRY')).status).toBe(200);
    for (const username of ['gm.a1204', 'gm.a1204b', 'gm.b0703', 'lv.v12']) {
      expect(notificationsFor(username, 'visit', n.visit)).toEqual([]);
      expect(notificationsFor(username, 'visit', w.body.id)).toEqual([]);
      expect(notificationsFor(username, 'delivery', n.delivery)).toEqual([]);
      expect(notificationsFor(username, 'contractor', n.staff)).toEqual([]);
    }
    const host = await env.as('gm.a1204');
    const all = (await host.get('/notifications', { limit: 200 })).body.items as { relatedType: string; relatedId: number }[];
    expect(all.some((x) => (x.relatedType === 'visit' && [n.visit, w.body.id].includes(x.relatedId)) || (x.relatedType === 'delivery' && x.relatedId === n.delivery))).toBe(false);
  });

  it('a host invites only for its own unit, and registers expected deliveries only for it', async () => {
    const host = await env.as('gm.a1204');
    const visit = { locationId: locationId(env.db, 'GMR'), visitor: { fullName: 'Probe Guest' }, purpose: 'Visit', visitDate: TODAY, arrivalTime: '12:00', departureTime: '13:00' };
    expect((await host.post('/visits', { ...visit, hostUnitId: unitId(env.db, 'A-1203') })).status).toBe(404);
    expect((await host.post('/visits', { ...visit, hostUserId: userId(env.db, 'gm.b0703') })).status).toBe(400);
    expect((await host.post('/visits', { ...visit, locationId: locationId(env.db, 'LVV') })).status).toBe(404);
    const delivery = { category: 'PARCEL', company: 'SwiftShip (Demo)', courierName: 'Courier', description: 'Books', itemCount: 1 };
    expect((await host.post('/deliveries', { ...delivery, recipientUnitId: unitId(env.db, 'B-0703') })).status).toBe(404);
    expect((await host.post('/deliveries', { ...delivery, gateId: gateId(env.db, 'GMR-MAIN'), arrivedNow: true })).status).toBe(403);
    // Another site's host cannot reach this site's units either.
    const lv = await env.as('lv.v12');
    expect((await lv.post('/visits', { ...visit, hostUnitId: unitId(env.db, 'A-1204') })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Visits by unit
// ---------------------------------------------------------------------------

describe('visits by unit', () => {
  const base = () => ({ locationId: locationId(env.db, 'GMR'), visitor: { fullName: 'Unit Visit Guest' }, purpose: 'Dinner', visitDate: TODAY, arrivalTime: '12:00', departureTime: '16:00' });

  it('a host invite for its own unit is approved at once with a pass (setting on)', async () => {
    const host = await env.as('gm.a1204');
    const res = await host.post('/visits', base());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'APPROVED',
      approvalMethod: 'AUTO_HOST_INVITE',
      hostUnitId: unitId(env.db, 'A-1204'),
      hostUnitCode: 'A-1204',
      hostUnitOccupant: 'Mehta family',
      destination: 'Flat A-1204, Tower A',
      intercomConfirmedBy: null,
    });
    expect(res.body.pass).toMatchObject({ status: 'ACTIVE', passNumber: expect.stringMatching(/^VP-/) });
    expect(res.body.pass).not.toHaveProperty('token');
    const audit = env.db.prepare("SELECT metadata FROM audit_events WHERE action = 'visit.approve' AND entity_id = ?").get(String(res.body.id)) as { metadata: string };
    expect(JSON.parse(audit.metadata).method).toBe('AUTO_HOST_INVITE');
    // The household shares it: the second host sees the visit and can display the pass.
    const second = await env.as('gm.a1204b');
    expect((await second.get(`/visits/${res.body.id}`)).status).toBe(200);
    expect((await second.get(`/visits/${res.body.id}/pass`)).status).toBe(200);
    const guard = await env.as('gm.guard');
    const token = (await host.get(`/visits/${res.body.id}/pass`)).body.token;
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'VISITOR', token)).result).toBe('VERIFIED');
  });

  it('with auto-approval off, another host of the unit decides (method HOST)', async () => {
    await setSetting('visit.autoApproveHostInvites', false);
    const host = await env.as('gm.a1204');
    const res = await host.post('/visits', base());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'EXPECTED', approvalMethod: null, approvingOfficerId: userId(env.db, 'gm.a1204b'), pass: null });
    expect(res.body.permissions.canApprove).toBe(false);
    expect(res.body.permissions.selfApprovalBlocked).toBe(true);
    expect((await host.post(`/visits/${res.body.id}/approve`, {})).status).toBe(403);
    const second = await env.as('gm.a1204b');
    expect(notificationsFor('gm.a1204b', 'visit', res.body.id)).toContain('VISIT_APPROVAL_REQUESTED');
    const ok = await second.post(`/visits/${res.body.id}/approve`, {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'HOST' });
    expect(res.body.decisionRoute).toBe('UNIT');
  });

  it('a visit registered by the site office needs the unit’s decision; any host of the unit may give it', async () => {
    const manager = await env.as('gm.manager');
    expect((await manager.post('/visits', base())).status).toBe(400); // a unit is required at this site
    expect((await manager.post('/visits', { ...base(), hostUnitId: unitId(env.db, 'V-12') })).status).toBe(400);
    // Never a host of another unit as approver or host.
    expect((await manager.post('/visits', { ...base(), hostUnitId: unitId(env.db, 'A-1204'), approvingOfficerId: userId(env.db, 'gm.b0703') })).status).toBe(400);
    expect((await manager.post('/visits', { ...base(), hostUnitId: unitId(env.db, 'A-1204'), hostUserId: userId(env.db, 'gm.b0703') })).status).toBe(400);
    const res = await manager.post('/visits', { ...base(), hostUnitId: unitId(env.db, 'A-1204') });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'EXPECTED', hostUserId: userId(env.db, 'gm.a1204'), approvingOfficerId: userId(env.db, 'gm.a1204'), hostUnitCode: 'A-1204' });
    expect(notificationsFor('gm.a1204', 'visit', res.body.id)).toContain('VISIT_APPROVAL_REQUESTED');
    expect(notificationsFor('gm.a1204b', 'visit', res.body.id)).toContain('VISIT_APPROVAL_REQUESTED');
    // The registering staff member cannot decide it.
    expect((await manager.post(`/visits/${res.body.id}/approve`, {})).status).toBe(403);
    const queue = await (await env.as('gm.a1204b')).get('/visits', { approvalQueue: true });
    expect(ids(queue.body)).toContain(res.body.id);
    const second = await env.as('gm.a1204b');
    const declined = await second.post(`/visits/${res.body.id}/reject`, { reason: 'Not expected' });
    expect(declined.status).toBe(200);
    expect(declined.body.status).toBe('REJECTED');
    expect((await (await env.as('gm.a1204')).post(`/visits/${res.body.id}/approve`, {})).status).toBe(409);
  });

  it('a member of the site staff chosen as approver approves for the site office (method STAFF)', async () => {
    const manager = await env.as('gm.manager');
    const res = await manager.post('/visits', { ...base(), hostUnitId: unitId(env.db, 'A-1203'), approvingOfficerId: userId(env.db, 'admin') });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'EXPECTED', hostUserId: userId(env.db, 'gm.manager'), hostUnitCode: 'A-1203' });
    const ok = await (await env.as('admin')).post(`/visits/${res.body.id}/approve`, {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'STAFF' });
    const rows = (await manager.get('/visits', { unitId: unitId(env.db, 'A-1203'), sort: 'unit', pageSize: 100 })).body.items as { hostUnitCode: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.hostUnitCode === 'A-1203')).toBe(true);
  });

  it('walk-in by unit notifies every host of the unit; any of them approves', async () => {
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-MAIN');
    const walk = (over: Record<string, unknown>) => guard.post('/gate/walk-in', { gateId: gate, visitor: { fullName: 'Walk In By Unit' }, purpose: 'Friends', departureTime: '16:00', ...over });
    expect((await walk({})).status).toBe(400);
    expect((await walk({ hostUnitId: unitId(env.db, 'A-1204'), hostUserId: userId(env.db, 'gm.b0703') })).status).toBe(400);
    const w = await walk({ hostUnitId: unitId(env.db, 'A-1204') });
    expect(w.status).toBe(200);
    expect(w.body).toMatchObject({ status: 'HOST_NOTIFIED', hostUnitCode: 'A-1204', hostUnitOccupant: 'Mehta family', unitHostCount: 2, destination: 'Flat A-1204, Tower A' });
    expect(notificationsFor('gm.a1204', 'visit', w.body.id)).toContain('VISITOR_ARRIVED');
    expect(notificationsFor('gm.a1204b', 'visit', w.body.id)).toContain('VISITOR_ARRIVED');
    expect(notificationsFor('gm.b0703', 'visit', w.body.id)).toEqual([]);
    const second = await env.as('gm.a1204b');
    const home = (await second.get('/me/home')).body;
    expect(home.pendingApprovals.find((v: { id: number }) => v.id === w.body.id)).toMatchObject({ canDecide: true, canAcknowledge: true, status: 'HOST_NOTIFIED' });
    const ok = await second.post(`/visits/${w.body.id}/approve`, {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'HOST' });
    expect(notificationsFor('gm.a1204', 'visit', w.body.id)).toContain('VISIT_APPROVED');
    expect((await (await env.as('gm.a1204')).post(`/visits/${w.body.id}/reject`, { reason: 'Too late' })).status).toBe(409);
    const v = await verify(guard, gate, 'VISITOR', w.body.reference, 'REFERENCE');
    expect(v.result).toBe('VERIFIED');
  });

  it('intercom confirmation: explicit, audited, names who confirmed, issues the pass, only once', async () => {
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-MAIN');
    // A-1203 has no app account: nobody is notified in the app.
    const w = await guard.post('/gate/walk-in', { gateId: gate, visitor: { fullName: 'Intercom Guest' }, hostUnitId: unitId(env.db, 'A-1203'), purpose: 'Delivery of sweets', departureTime: '16:00' });
    expect(w.status).toBe(200);
    expect(w.body).toMatchObject({ status: 'HOST_NOTIFIED', unitHostCount: 0 });
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE related_type = 'visit' AND related_id = ? AND type = 'VISITOR_ARRIVED'").get(w.body.id) as { n: number }).n).toBe(0);
    expect((await verify(guard, gate, 'VISITOR', w.body.reference)).result).toBe('NOT_APPROVED');
    const url = `/gate/visits/${w.body.id}/confirm-intercom`;
    expect((await guard.post(url, { confirmedBy: 'R' })).status).toBe(400);
    // Not for hosts, nor for a guard of another site.
    expect((await (await env.as('gm.a1204')).post(url, { confirmedBy: 'Rakesh Nair' })).status).toBe(403);
    expect((await (await env.as('lv.guard')).post(url, { confirmedBy: 'Rakesh Nair' })).status).toBe(404);
    const ok = await guard.post(url, { confirmedBy: 'Rakesh Nair (A-1203)', note: 'Called the flat', gateId: gate });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvalMethod: 'INTERCOM', intercomConfirmedBy: 'Rakesh Nair (A-1203)', passNumber: expect.stringMatching(/^VP-/) });
    expect((await guard.post(url, { confirmedBy: 'Rakesh Nair' })).body.error.code).toBe('ALREADY_DECIDED');
    const audit = env.db.prepare("SELECT actor_username, metadata FROM audit_events WHERE action = 'visit.intercom_confirm' AND entity_id = ?").get(String(w.body.id)) as { actor_username: string; metadata: string };
    expect(audit.actor_username).toBe('gm.guard');
    expect(JSON.parse(audit.metadata)).toMatchObject({ confirmedBy: 'Rakesh Nair (A-1203)', note: 'Called the flat', gate: 'GMR-MAIN' });
    const visit = await (await env.as('gm.manager')).get(`/visits/${w.body.id}`);
    expect(visit.body).toMatchObject({ approvalMethod: 'INTERCOM', intercomConfirmedBy: 'Rakesh Nair (A-1203)' });
    expect(visit.body.approval.decision).toBe('APPROVED');
    // A QR scan still only identifies; entry is recorded explicitly.
    const v = await verify(guard, gate, 'VISITOR', w.body.reference, 'REFERENCE');
    expect(v.result).toBe('VERIFIED');
    expect((await record(guard, v.attemptId, 'ENTRY')).status).toBe(200);
  });

  it('intercom confirmation tells the unit’s hosts, is refused when off and only for visitors waiting at the gate', async () => {
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-MAIN');
    const w = await guard.post('/gate/walk-in', { gateId: gate, visitor: { fullName: 'Intercom For Mehtas' }, hostUnitId: unitId(env.db, 'A-1204'), purpose: 'Friends', departureTime: '16:00' });
    const ok = await guard.post(`/gate/visits/${w.body.id}/confirm-intercom`, { confirmedBy: 'Ananya Mehta' });
    expect(ok.status).toBe(200);
    expect(notificationsFor('gm.a1204', 'visit', w.body.id)).toContain('VISIT_APPROVED');
    expect(notificationsFor('gm.a1204b', 'visit', w.body.id)).toContain('VISIT_APPROVED');
    // An expected visitor who has not arrived cannot be confirmed by intercom.
    const expected = (env.db.prepare("SELECT id FROM visits WHERE status = 'EXPECTED' AND location_id = ? LIMIT 1").get(locationId(env.db, 'GMR')) as { id: number }).id;
    expect((await guard.post(`/gate/visits/${expected}/confirm-intercom`, { confirmedBy: 'Someone' })).status).toBe(422);
    await setSetting('visit.allowIntercomConfirmation', false);
    const w2 = await guard.post('/gate/walk-in', { gateId: gate, visitor: { fullName: 'Intercom Off Guest' }, hostUnitId: unitId(env.db, 'A-1203'), purpose: 'Friends', departureTime: '16:00' });
    const off = await guard.post(`/gate/visits/${w2.body.id}/confirm-intercom`, { confirmedBy: 'Rakesh Nair' });
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('INTERCOM_DISABLED');
    expect((await guard.get(`/gate/${gate}/home`)).body.options).toEqual({ allowIntercomConfirmation: false, allowHoldAtGate: true });
  });
});

// ---------------------------------------------------------------------------
// Deliveries by unit
// ---------------------------------------------------------------------------

describe('deliveries by unit', () => {
  const arrival = (over: Record<string, unknown> = {}) => ({
    gateId: gateId(env.db, 'GMR-SERVICE'),
    category: 'PARCEL',
    company: 'ParcelGo (Demo)',
    courierName: 'Rider',
    recipientUnitId: unitId(env.db, 'A-1204'),
    description: 'Shoe box',
    itemCount: 1,
    ...over,
  });

  it('a delivery for a unit: occupant by default, every host told, the unit decides', async () => {
    const guard = await env.as('gm.guard');
    expect((await guard.post('/gate/deliveries', arrival({ recipientUnitId: undefined, recipientDepartment: 'A-1204' }))).status).toBe(400);
    const d = await guard.post('/gate/deliveries', arrival());
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ status: 'AWAITING_AUTHORIZATION', recipientUnitId: unitId(env.db, 'A-1204'), recipientUnitCode: 'A-1204', recipientName: 'Mehta family', heldAtGate: 0 });
    expect(notificationsFor('gm.a1204', 'delivery', d.body.id)).toContain('DELIVERY_ARRIVED');
    expect(notificationsFor('gm.a1204b', 'delivery', d.body.id)).toContain('DELIVERY_ARRIVED');
    const second = await env.as('gm.a1204b');
    expect(ids((await second.get('/deliveries', { mine: true })).body)).toContain(d.body.id);
    const home = (await second.get('/me/home')).body;
    expect(home.deliveriesAtGate.find((x: { id: number }) => x.id === d.body.id)).toMatchObject({ canDecide: true, canHold: true, canCollect: false });
    const allowed = await second.post(`/deliveries/${d.body.id}/authorize`, {});
    expect(allowed.body.status).toBe('AUTHORIZED');
    // Site staff narrow the list to one unit.
    const manager = await env.as('gm.manager');
    const forUnit = (await manager.get('/deliveries', { unitId: unitId(env.db, 'A-1204'), pageSize: 100 })).body.items as { recipientUnitCode: string }[];
    expect(forUnit.length).toBeGreaterThan(1);
    expect(forUnit.every((x) => x.recipientUnitCode === 'A-1204')).toBe(true);
  });

  it('leave at the gate: held, courier departs as usual, collected later (audited); alert if never collected', async () => {
    const guard = await env.as('gm.guard');
    const d = (await guard.post('/gate/deliveries', arrival())).body;
    const host = await env.as('gm.a1204');
    const held = await host.post(`/deliveries/${d.id}/hold-at-gate`, { note: 'Not at home' });
    expect(held.status).toBe(200);
    expect(held.body).toMatchObject({ status: 'RECEIVED', heldAtGate: 1, receivedByName: 'Held at the gate', collectedAt: null });
    expect(held.body.permissions).toMatchObject({ canHoldAtGate: false, canCollect: true });
    expect((await host.post(`/deliveries/${d.id}/hold-at-gate`, {})).status).toBe(409);
    // The courier leaves without a reason being needed: the gate has the parcel.
    const gone = await guard.post(`/gate/deliveries/${d.id}/depart`, { gateId: gateId(env.db, 'GMR-SERVICE') });
    expect(gone.body.status).toBe('DEPARTED');
    // Still on the gate's list and on My home until collected.
    expect((await guard.get(`/gate/${gateId(env.db, 'GMR-MAIN')}/deliveries`)).body.map((x: { id: number }) => x.id)).toContain(d.id);
    expect((await host.get('/me/home')).body.deliveriesAtGate.find((x: { id: number }) => x.id === d.id)).toMatchObject({ heldAtGate: 1, canCollect: true });
    // Another unit's host cannot touch it.
    expect((await (await env.as('gm.b0703')).post(`/deliveries/${d.id}/collected`, {})).status).toBe(404);
    const collected = await guard.post(`/deliveries/${d.id}/collected`, { collectedByName: 'Rohan Mehta' });
    expect(collected.status).toBe(200);
    expect(collected.body).toMatchObject({ collectedByName: 'Rohan Mehta', collectedByUser: expect.any(String) });
    expect(collected.body.collectedAt).toBeTruthy();
    expect(ids((await (await env.as('gm.manager')).get('/deliveries', { heldAtGate: 'true', pageSize: 200 })).body)).not.toContain(d.id);
    expect((await guard.post(`/deliveries/${d.id}/collected`, {})).body.error.code).toBe('ALREADY_COLLECTED');
    expect((await host.get('/me/home')).body.deliveriesAtGate.map((x: { id: number }) => x.id)).not.toContain(d.id);
    expect(env.db.prepare("SELECT 1 FROM audit_events WHERE action = 'delivery.collected' AND entity_id = ?").get(String(d.id))).toBeTruthy();
    expect(notificationsFor('gm.a1204', 'delivery', d.id)).toContain('DELIVERY_COLLECTED');

    // A parcel left uncollected raises an alert after the configured time.
    const d2 = (await guard.post('/gate/deliveries', arrival())).body;
    expect((await host.post(`/deliveries/${d2.id}/hold-at-gate`, {})).status).toBe(200);
    clock.advance(49 * 3_600_000);
    const checks = await (await env.as('admin')).post('/admin/run-checks');
    expect(checks.body.heldParcelAlerts).toBeGreaterThan(0);
    expect(env.db.prepare("SELECT 1 FROM alerts WHERE alert_type = 'HELD_PARCEL_UNCOLLECTED' AND related_id = ?").get(d2.id)).toBeTruthy();
    expect(env.db.prepare("SELECT 1 FROM alerts WHERE alert_type = 'HELD_PARCEL_UNCOLLECTED' AND related_id = ?").get(d.id)).toBeFalsy();
  });

  it('holding at the gate can be turned off', async () => {
    await setSetting('delivery.allowHoldAtGate', false);
    const guard = await env.as('gm.guard');
    const d = (await guard.post('/gate/deliveries', arrival())).body;
    expect(d.permissions.canHoldAtGate).toBe(false);
    const res = await (await env.as('gm.a1204')).post(`/deliveries/${d.id}/hold-at-gate`, {});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('HOLD_DISABLED');
  });

  it('the guard can record the courier on arrival when it was not known in advance', async () => {
    const host = await env.as('gm.a1204');
    const res = await host.post('/deliveries', { category: 'PARCEL', company: 'SwiftShip (Demo)', courierName: 'Not known yet', description: 'Box', itemCount: 1 });
    expect(res.status).toBe(200);
    const guard = await env.as('gm.guard');
    const arrived = await guard.post(`/gate/deliveries/${res.body.id}/arrive`, { gateId: gateId(env.db, 'GMR-SERVICE'), courierName: 'Ravi (courier)' });
    expect(arrived.status).toBe(200);
    expect(arrived.body.courierName).toBe('Ravi (courier)');
    // Leaving it out keeps what was stored.
    const other = await host.post('/deliveries', { category: 'PARCEL', company: 'SwiftShip (Demo)', courierName: 'Known rider', description: 'Box', itemCount: 1 });
    const again = await guard.post(`/gate/deliveries/${other.body.id}/arrive`, { gateId: gateId(env.db, 'GMR-SERVICE') });
    expect(again.body.courierName).toBe('Known rider');
  });

  it('a host registers an expected delivery for its unit; on arrival it needs no further decision', async () => {
    const host = await env.as('gm.a1204');
    const res = await host.post('/deliveries', { category: 'GROCERY', company: 'QuickBasket (Demo)', courierName: 'QuickBasket rider', description: 'Weekly groceries', itemCount: 3 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'EXPECTED', requiresAuthorization: 0, recipientUnitCode: 'A-1204', recipientUserId: userId(env.db, 'gm.a1204'), recipientName: 'Mehta family' });
    const guard = await env.as('gm.guard');
    const arrived = await guard.post(`/gate/deliveries/${res.body.id}/arrive`, { gateId: gateId(env.db, 'GMR-SERVICE') });
    expect(arrived.status).toBe(200);
    expect(arrived.body.status).toBe('AUTHORIZED');
    expect(arrived.body.authorizationNote).toBe('Expected by the unit; no further decision needed');
    const v = await verify(guard, gateId(env.db, 'GMR-SERVICE'), 'DELIVERY', res.body.reference);
    expect(v.result).toBe('VERIFIED');
    // The unit may cancel an expected delivery it registered; a neighbour cannot even see it.
    const second = await host.post('/deliveries', { category: 'FOOD', company: 'FoodDash (Demo)', courierName: 'Rider', description: 'Dinner', itemCount: 1 });
    expect((await (await env.as('gm.b0703')).post(`/deliveries/${second.body.id}/cancel`, { reason: 'Probe' })).status).toBe(404);
    const cancelled = await (await env.as('gm.a1204b')).post(`/deliveries/${second.body.id}/cancel`, { reason: 'Ordered by mistake' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    // Site staff cannot waive the organization's decision step.
    const manager = await env.as('gm.manager');
    const staff = await manager.post('/deliveries', { locationId: locationId(env.db, 'GMR'), recipientUnitId: unitId(env.db, 'B-0703'), category: 'PARCEL', company: 'SwiftShip (Demo)', courierName: 'C', description: 'Box', itemCount: 1, requiresAuthorization: false });
    expect(staff.body.requiresAuthorization).toBe(1);
    expect(staff.body.recipientDepartment).toBe('B-0703');
  });
});

// ---------------------------------------------------------------------------
// Staff & vendors serving units
// ---------------------------------------------------------------------------

describe('staff & vendors serving units', () => {
  const company = () => (env.db.prepare("SELECT id FROM contractor_companies WHERE name = 'Independent (Demo)'").get() as { id: number }).id;
  const record_ = (over: Record<string, unknown> = {}) => ({
    companyId: company(),
    fullName: 'Meena Probe',
    category: 'SERVICE',
    sponsoringDepartment: 'Residents',
    purpose: 'Maid',
    locationId: locationId(env.db, 'GMR'),
    validFrom: TODAY,
    validUntil: '2027-04-30',
    windowStart: '07:00',
    windowEnd: '19:00',
    allowedDays: '1111111',
    ...over,
  });

  it('units served are set on create and update (same site), shown on rows and filterable', async () => {
    const manager = await env.as('gm.manager');
    expect((await manager.post('/contractors', record_({ unitIds: [unitId(env.db, 'V-12')] }))).status).toBe(400);
    const c = await manager.post('/contractors', record_({ unitIds: [unitId(env.db, 'A-1204'), unitId(env.db, 'B-0703')] }));
    expect(c.status).toBe(200);
    expect(c.body.units.map((u: { code: string }) => u.code)).toEqual(['A-1204', 'B-0703']);
    expect(c.body.units[0]).toEqual({ id: unitId(env.db, 'A-1204'), code: 'A-1204', occupantName: 'Mehta family' });
    expect(c.body.attendanceToday).toEqual({ firstEntryAt: null, lastExitAt: null, inside: false });
    const list = await manager.get('/contractors', { unitId: unitId(env.db, 'B-0703'), pageSize: 100 });
    expect(list.body.items.map((r: { id: number }) => r.id)).toContain(c.body.id);
    expect(list.body.items.every((r: { units: { code: string }[] }) => r.units.some((u) => u.code === 'B-0703'))).toBe(true);
    expect((await manager.get('/contractors', { q: 'B-0703', pageSize: 100 })).body.items.map((r: { id: number }) => r.id)).toContain(c.body.id);
    const upd = await manager.patch(`/contractors/${c.body.id}`, { unitIds: [unitId(env.db, 'A-1203')] });
    expect(upd.body.units.map((u: { code: string }) => u.code)).toEqual(['A-1203']);
    expect((await manager.patch(`/contractors/${c.body.id}`, { unitIds: [unitId(env.db, 'V-12')] })).status).toBe(400);
    // Moving the record to another site needs that site's units (or none).
    const admin = await env.as('admin');
    expect((await admin.patch(`/contractors/${c.body.id}`, { locationId: locationId(env.db, 'LVV') })).status).toBe(400);
    const moved = await admin.patch(`/contractors/${c.body.id}`, { locationId: locationId(env.db, 'LVV'), unitIds: [unitId(env.db, 'V-12')] });
    expect(moved.status).toBe(200);
    expect(moved.body.units.map((u: { code: string }) => u.code)).toEqual(['V-12']);
  });

  it('entries and exits of daily help notify the hosts of the units served; attendance shows on My home', async () => {
    const kamala = (env.db.prepare("SELECT id FROM contractors WHERE full_name = 'Kamala Bai'").get() as { id: number }).id; // serves A-1204, A-1203, B-0703
    const token = (await (await env.as('gm.manager')).get(`/contractors/${kamala}/pass`)).body.token as string;
    const guard = await env.as('gm.guard');
    const gate = gateId(env.db, 'GMR-SERVICE');
    const v = await verify(guard, gate, 'CONTRACTOR', token);
    expect(v.result).toBe('VERIFIED');
    expect((await record(guard, v.attemptId, 'ENTRY')).status).toBe(200);
    for (const u of ['gm.a1204', 'gm.a1204b', 'gm.b0703']) expect(notificationsFor(u, 'contractor', kamala)).toEqual(['STAFF_ENTERED']);
    expect(notificationsFor('lv.v12', 'contractor', kamala)).toEqual([]);
    const note = env.db.prepare("SELECT title, link FROM notifications WHERE type = 'STAFF_ENTERED' AND user_id = ? ORDER BY id DESC").get(userId(env.db, 'gm.a1204')) as { title: string; link: string };
    expect(note).toEqual({ title: 'Kamala Bai (Maid) entered at Service Gate', link: '/home' });
    clock.advance(20 * 60_000); // still within her hours (08:00–12:00)
    const out = await verify(guard, gate, 'CONTRACTOR', token);
    expect((await record(guard, out.attemptId, 'EXIT')).status).toBe(200);
    expect(notificationsFor('gm.b0703', 'contractor', kamala)).toEqual(['STAFF_ENTERED', 'STAFF_EXITED']);
    const home = (await (await env.as('gm.a1204')).get('/me/home')).body;
    const att = home.staffToday.find((s: { contractorId: number }) => s.contractorId === kamala);
    expect(att).toMatchObject({ name: 'Kamala Bai', role: 'Maid', inside: false });
    expect(att.firstEntryAt).toBeTruthy();
    expect(att.lastExitAt > att.firstEntryAt).toBe(true);
    // Turned off: no notices.
    await setSetting('staff.notifyUnitsOnMovement', false);
    const again = await verify(guard, gate, 'CONTRACTOR', token);
    expect((await record(guard, again.attemptId, 'ENTRY')).status).toBe(200);
    expect(notificationsFor('gm.b0703', 'contractor', kamala)).toEqual(['STAFF_ENTERED', 'STAFF_EXITED']);
  });
});

// ---------------------------------------------------------------------------
// My home
// ---------------------------------------------------------------------------

describe('My home', () => {
  it('summarizes the host’s own unit only', async () => {
    const host = await env.as('gm.a1204');
    const res = await host.get('/me/home');
    expect(res.status).toBe(200);
    const home = res.body;
    expect(home.unit).toMatchObject({ id: unitId(env.db, 'A-1204'), code: 'A-1204', block: 'Tower A', unitType: 'FLAT', occupantName: 'Mehta family', locationId: locationId(env.db, 'GMR'), locationName: 'Green Meadows Residency (Demo)', siteType: 'RESIDENTIAL' });
    for (const k of ['pendingApprovals', 'deliveriesAtGate', 'upcomingVisits', 'visitorsInside', 'staffToday', 'household', 'vehicles', 'recentActivity']) expect(Array.isArray(home[k]), k).toBe(true);
    const unit = unitId(env.db, 'A-1204');
    const unitOfVisit = (id: number) => (env.db.prepare('SELECT host_unit_id AS u FROM visits WHERE id = ?').get(id) as { u: number }).u;
    for (const v of [...home.pendingApprovals, ...home.upcomingVisits, ...home.visitorsInside]) expect(unitOfVisit(v.id)).toBe(unit);
    expect(home.pendingApprovals.length).toBeGreaterThanOrEqual(3); // expected today and tomorrow, and a walk-in
    expect(home.pendingApprovals.every((v: { status: string }) => ['EXPECTED', 'ARRIVED', 'HOST_NOTIFIED', 'WAITING'].includes(v.status))).toBe(true);
    expect(home.upcomingVisits.every((v: { status: string; visitDate: string }) => v.status === 'APPROVED' && v.visitDate >= TODAY)).toBe(true);
    expect(home.visitorsInside.every((v: { status: string }) => ['INSIDE', 'OVERDUE'].includes(v.status))).toBe(true);
    for (const d of home.deliveriesAtGate) {
      const row = env.db.prepare('SELECT recipient_unit_id AS u FROM deliveries WHERE id = ?').get(d.id) as { u: number };
      expect(row.u).toBe(unit);
    }
    expect(home.deliveriesAtGate.some((d: { heldAtGate: number }) => d.heldAtGate === 1)).toBe(true);
    expect(home.household.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['Ananya Mehta', 'Rohan Mehta', 'Diya Mehta', 'Vivaan Mehta']));
    expect(home.staffToday.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['Sunita Devi', 'Kamala Bai']));
    for (const s of home.staffToday) for (const k of ['contractorId', 'name', 'role', 'inside', 'firstEntryAt', 'lastExitAt']) expect(s).toHaveProperty(k);
    expect(home.hosts).toHaveLength(2);
    expect(home.options).toEqual({ autoApproveHostInvites: true, allowHoldAtGate: true });
    // Recent activity: at most 20 movements, every one linked to the unit.
    expect(home.recentActivity.length).toBeGreaterThan(0);
    expect(home.recentActivity.length).toBeLessThanOrEqual(20);
    const linked = (e: { subjectType: string; subjectId: number }) => {
      const q = (sql: string) => !!env.db.prepare(sql).get(e.subjectId, unit);
      switch (e.subjectType) {
        case 'PERSONNEL':
          return q('SELECT 1 FROM personnel WHERE id = ? AND unit_id = ?');
        case 'VISITOR':
          return q('SELECT 1 FROM visits WHERE id = ? AND host_unit_id = ?');
        case 'CONTRACTOR':
          return q('SELECT 1 FROM contractor_units WHERE contractor_id = ? AND unit_id = ?');
        case 'VEHICLE':
          return q('SELECT 1 FROM vehicles WHERE id = ? AND unit_id = ?');
        case 'DELIVERY':
          return q('SELECT 1 FROM deliveries WHERE id = ? AND recipient_unit_id = ?');
        default:
          return false;
      }
    };
    expect(home.recentActivity.every(linked)).toBe(true);
    const sorted = [...home.recentActivity].sort((a: { id: number }, b: { id: number }) => b.id - a.id);
    expect(home.recentActivity).toEqual(sorted);
    // Accounts without a unit have no home.
    expect((await (await env.as('gm.manager')).get('/me/home')).status).toBe(404);
    expect((await (await env.as('obp.host')).get('/me/home')).body.unit).toMatchObject({ code: 'B2-305', unitType: 'OFFICE', siteType: 'COMMERCIAL' });
  });
});

// ---------------------------------------------------------------------------
// Register and reports by unit or block
// ---------------------------------------------------------------------------

describe('register and reports by unit', () => {
  it('site staff see the activity of one unit or block', async () => {
    const manager = await env.as('gm.manager');
    const unit = unitId(env.db, 'A-1204');
    const reg = await manager.get('/events', { unitId: unit, pageSize: 200 });
    expect(reg.status).toBe(200);
    expect(reg.body.total).toBeGreaterThan(0);
    const homeIds = (await (await env.as('gm.a1204')).get('/me/home')).body.recentActivity.map((e: { id: number }) => e.id);
    expect(reg.body.items.slice(0, homeIds.length).map((e: { id: number }) => e.id)).toEqual(homeIds);
    const block = await manager.get('/events', { block: 'Tower A', pageSize: 1 });
    const all = await manager.get('/events', { pageSize: 1 });
    expect(block.body.total).toBeGreaterThanOrEqual(reg.body.total);
    expect(block.body.total).toBeLessThan(all.body.total);

    const defs = (await manager.get('/reports')).body as { key: string; filters: { unit?: string } }[];
    expect(defs.find((d) => d.key === 'visitor-register')!.filters.unit).toBe('column');
    expect(defs.find((d) => d.key === 'daily-movement')!.filters.unit).toBe('subject');
    const visits = await manager.get('/reports/visitor-register', { unitId: unit, pageSize: 500 });
    expect(visits.body.total).toBeGreaterThan(0);
    expect(visits.body.items.every((r: { hostUnitCode: string }) => r.hostUnitCode === 'A-1204')).toBe(true);
    const deliveries = await manager.get('/reports/delivery-activity', { block: 'Tower A', pageSize: 500 });
    expect(deliveries.body.total).toBeGreaterThan(0);
    expect(deliveries.body.items.every((r: { recipientDepartment: string }) => r.recipientDepartment.startsWith('A-'))).toBe(true);
    const movement = await manager.get('/reports/daily-movement', { unitId: unit, pageSize: 1 });
    expect(movement.body.total).toBe(reg.body.total);
    const csv = await manager.get('/reports/visitor-register/export', { unitId: unit });
    expect(csv.status).toBe(200);
    expect(Number(csv.headers['x-row-count'])).toBe(visits.body.total);
  });
});

// ---------------------------------------------------------------------------
// Accounts that act for a unit
// ---------------------------------------------------------------------------

describe('host accounts and units', () => {
  it('only host accounts act for a unit, and every host account has one', async () => {
    const manager = await env.as('gm.manager');
    const gmr = locationId(env.db, 'GMR');
    const base = { displayName: 'Unit Rule Probe', locationIds: [gmr], password: 'Password12345' };
    expect((await manager.post('/admin/users', { ...base, username: 'probe.guard', role: 'GUARD', unitId: unitId(env.db, 'A-0101') })).status).toBe(400);
    expect((await manager.post('/admin/users', { ...base, username: 'probe.host0', role: 'HOST' })).status).toBe(400);
    const host = await manager.post('/admin/users', { ...base, username: 'probe.host', role: 'HOST', unitId: unitId(env.db, 'A-0101') });
    expect(host.status).toBe(200);
    expect(host.body.unitCode).toBe('A-0101');
    // Becoming site staff ends acting for the unit.
    const guard = await manager.patch(`/admin/users/${host.body.id}`, { role: 'GUARD' });
    expect(guard.status).toBe(200);
    expect(guard.body.unitId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Demo scanner samples
// ---------------------------------------------------------------------------

describe('demo scanner samples', () => {
  it('cover the everyday cases at each guard’s own site and verify to what they advertise', async () => {
    const wanted: [string, RegExp][] = [
      ['valid visitor pass', /^Visitor pass — /],
      ['expired pass', /^Expired visitor pass/],
      ['cancelled pass', /^Cancelled visitor pass/],
      ['resident or employee card', /^Resident or employee card/],
      ['blocked card', /^Blocked card/],
      ['outside permitted hours', /outside permitted hours/],
      ['vendor at the wrong site', /^Vendor registered at another site/],
      ['delivery', /^Delivery allowed in/],
      ['vehicle', /^Resident or employee vehicle/],
      ['visit awaiting approval', /^Visit awaiting the unit’s approval/],
    ];
    const resultLabel = await import('../../shared/constants.js').then((m) => m.RESULT_INFO);
    for (const [username, gateCode] of [
      ['gm.guard', 'GMR-MAIN'],
      ['lv.guard', 'LVV-MAIN'],
      ['obp.reception', 'OBP-RECEPTION'],
      ['pp.guard', 'PPZ-MAIN'],
    ] as const) {
      const guard: Client = await env.as(username);
      const gate = gateId(env.db, gateCode);
      const samples = (await guard.get(`/gate/${gate}/demo-samples`)).body as { mode: string; method: string; label: string; expected: string; input: string }[];
      for (const [what, re] of wanted) expect(samples.some((s) => re.test(s.label)), `${username}: ${what}`).toBe(true);
      for (const s of samples) {
        const v = await verify(guard, gate, s.mode, s.input, s.method);
        expect(s.expected.startsWith(resultLabel[v.result as keyof typeof resultLabel].label), `${username}: ${s.label}`).toBe(true);
      }
    }
  });
});
