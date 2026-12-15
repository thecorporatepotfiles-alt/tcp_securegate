/**
 * Regression tests for issues found in an independent authorization review.
 * Each test reproduces the original probe and asserts the corrected behaviour.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { hashPassword, verifyPassword } from '../src/lib/crypto.js';
import { freshPersonnel, gateId, locationId, record, setup, unitId, userId, verify, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(() => {
  env = setup();
});
afterEach(() => {
  env.db.close();
  clock.set(null);
});

describe('site scope is enforced on every write path', () => {
  it('a site manager cannot authorize people for another site', async () => {
    const manager = await env.as('gm.manager');
    const create = await manager.post('/personnel', { memberCode: 'GMR-S-SEC1', fullName: 'Scope Test', personType: 'SITE_STAFF', department: 'Maintenance', locationId: locationId(env.db, 'GMR'), authorizedLocationIds: [locationId(env.db, 'LVV')] });
    expect(create.status).toBe(403);
    const p = freshPersonnel(env.db, 'GMR');
    const upd = await manager.patch(`/personnel/${p.personnelId}`, { authorizedLocationIds: [locationId(env.db, 'LVV')] });
    expect(upd.status).toBe(403);
    const lvGuard = await env.as('lv.guard');
    expect((await verify(lvGuard, gateId(env.db, 'LVV-MAIN'), 'PERSONNEL', p.credential)).result).toBe('WRONG_LOCATION');
    // A System Administrator can grant it.
    const admin = await env.as('admin');
    expect((await admin.patch(`/personnel/${p.personnelId}`, { authorizedLocationIds: [locationId(env.db, 'LVV')] })).status).toBe(200);
  });

  it('editing keeps authorizations the editor cannot see or change', async () => {
    const admin = await env.as('admin');
    const p = freshPersonnel(env.db, 'GMR');
    await admin.patch(`/personnel/${p.personnelId}`, { authorizedLocationIds: [locationId(env.db, 'MGT')] });
    const manager = await env.as('gm.manager');
    const upd = await manager.patch(`/personnel/${p.personnelId}`, { authorizedLocationIds: [] });
    expect(upd.status).toBe(200);
    expect(upd.body.authorizedLocations.map((l: { code: string }) => l.code).sort()).toEqual(['GMR', 'MGT']);
  });

  it('missing-movement corrections cannot target records outside the corrector’s sites', async () => {
    const manager = await env.as('gm.manager');
    const lvvVisit = env.db.prepare("SELECT id FROM visits WHERE location_id = ? AND status = 'APPROVED' LIMIT 1").get(locationId(env.db, 'LVV')) as { id: number };
    const res = await manager.post('/corrections/missing-event', {
      subjectType: 'VISITOR',
      subjectId: lvvVisit.id,
      eventType: 'ENTRY',
      gateId: gateId(env.db, 'GMR-MAIN'),
      reportedOccurredAt: new Date(clock.nowMs() - 60_000).toISOString(),
      reason: 'Cross-location probe',
    });
    expect(res.status).toBe(404);
    const lvvInside = env.db
      .prepare("SELECT pr.subject_id AS id FROM presence pr JOIN personnel p ON p.id = pr.subject_id WHERE pr.subject_type = 'PERSONNEL' AND pr.state = 'INSIDE' AND pr.location_id = ? AND NOT EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?) LIMIT 1")
      .get(locationId(env.db, 'LVV'), locationId(env.db, 'GMR')) as { id: number };
    const exit = await manager.post('/corrections/missing-event', {
      subjectType: 'PERSONNEL',
      subjectId: lvvInside.id,
      eventType: 'EXIT',
      gateId: gateId(env.db, 'GMR-MAIN'),
      reportedOccurredAt: new Date(clock.nowMs() - 60_000).toISOString(),
      reason: 'Cross-location probe',
    });
    expect(exit.status).toBe(404);
  });

  it('a missing exit must be recorded at the site where the subject is inside', async () => {
    const hq = await env.as('mgmt.admin');
    const roles = await (await env.as('admin')).get('/admin/roles');
    const perms = roles.body.roles.find((r: { code: string }) => r.code === 'HQ_ADMIN').permissions;
    await (await env.as('admin')).put('/admin/roles/HQ_ADMIN', { permissions: [...perms, 'events.correct'] });
    const inside = env.db.prepare("SELECT subject_id AS id FROM presence WHERE subject_type = 'PERSONNEL' AND state = 'INSIDE' AND location_id = ? LIMIT 1").get(locationId(env.db, 'LVV')) as { id: number };
    const res = await hq.post('/corrections/missing-event', {
      subjectType: 'PERSONNEL',
      subjectId: inside.id,
      eventType: 'EXIT',
      gateId: gateId(env.db, 'GMR-MAIN'),
      reportedOccurredAt: new Date(clock.nowMs() - 60_000).toISOString(),
      reason: 'Wrong gate probe',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSIDE_ELSEWHERE');
  });

  it('organization-wide shared records cannot be changed by a site manager when used elsewhere', async () => {
    const manager = await env.as('gm.manager');
    const shared = env.db
      .prepare('SELECT company_id AS id FROM contractors WHERE location_id <> ? LIMIT 1')
      .get(locationId(env.db, 'GMR')) as { id: number };
    expect((await manager.patch(`/contractor-companies/${shared.id}`, { status: 'INACTIVE' })).status).toBe(403);
  });

  it('a temporary pass can only be issued to people within the issuer’s sites', async () => {
    const manager = await env.as('gm.manager');
    const lvvOnly = env.db
      .prepare('SELECT p.id FROM personnel p WHERE p.primary_location_id = ? AND p.status = \'ACTIVE\' AND NOT EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?) LIMIT 1')
      .get(locationId(env.db, 'LVV'), locationId(env.db, 'GMR')) as { id: number };
    const res = await manager.post('/temporary-access', {
      locationId: locationId(env.db, 'GMR'),
      holderType: 'PERSONNEL',
      personnelId: lvvOnly.id,
      reason: 'Probe',
      validFrom: new Date(clock.nowMs()).toISOString(),
      validUntil: new Date(clock.nowMs() + 3_600_000).toISOString(),
    });
    expect(res.status).toBe(404);
  });

  it('referenced users (delivery recipient, exception owner, handover recipient) must be at the site', async () => {
    const manager = await env.as('gm.manager');
    const lvHost = userId(env.db, 'lv.v12');
    const delivery = { locationId: locationId(env.db, 'GMR'), recipientUnitId: unitId(env.db, 'A-1204'), category: 'PARCEL', company: 'X (Demo)', courierName: 'Y', description: 'Box', itemCount: 1 };
    const d = await manager.post('/deliveries', { ...delivery, recipientUserId: lvHost });
    expect(d.status).toBe(400);
    // A host of another unit at the same site is never named on (or told of) this unit's delivery.
    const neighbour = await manager.post('/deliveries', { ...delivery, recipientUserId: userId(env.db, 'gm.b0703') });
    expect(neighbour.status).toBe(400);
    expect((await manager.post('/deliveries', { ...delivery, recipientUserId: userId(env.db, 'gm.a1204b') })).status).toBe(200);
    const x = await manager.post('/exceptions', { locationId: locationId(env.db, 'GMR'), category: 'OTHER', title: 'T', description: 'D', responsibleUserId: lvHost });
    expect(x.status).toBe(400);
    const h = await manager.post('/handovers', { locationId: locationId(env.db, 'GMR'), shiftLabel: 'Day', handedOverTo: lvHost });
    expect(h.status).toBe(400);
  });

  it('audit history of records without a site is limited to all-site users', async () => {
    const manager = await env.as('gm.manager');
    await env.as('lv.manager');
    const lvManager = userId(env.db, 'lv.manager');
    const rows = await manager.get('/audit/record', { entityType: 'user', entityId: String(lvManager) });
    expect(rows.status).toBe(200);
    expect(rows.body).toEqual([]);
    const hq = await env.as('mgmt.admin');
    expect((await hq.get('/audit/record', { entityType: 'user', entityId: String(lvManager) })).body.length).toBeGreaterThan(0);
  });
});

describe('workflow rules cannot be bypassed by clients', () => {
  it('a requester cannot waive an organization-wide security verification requirement', async () => {
    const admin = await env.as('admin');
    await admin.put('/admin/settings/visit.requireSecurityCheck', { value: true });
    const manager = await env.as('gm.manager');
    const v = await manager.post('/visits', {
      locationId: locationId(env.db, 'GMR'),
      visitor: { fullName: 'Waiver Probe' },
      hostUnitId: unitId(env.db, 'A-1204'),
      hostUserId: userId(env.db, 'gm.a1204'),
      approvingOfficerId: userId(env.db, 'gm.a1204'),
      purpose: 'Probe',
      destination: 'Flat A-1204, Tower A',
      visitDate: '2026-10-24',
      arrivalTime: '12:00',
      departureTime: '14:00',
      requiresSecurityCheck: false,
    });
    expect(v.status).toBe(200);
    expect(v.body.requiresSecurityCheck).toBe(1);
    const officer = await env.as('gm.a1204');
    const approved = await officer.post(`/visits/${v.body.id}/approve`, {});
    expect(approved.body.passes).toHaveLength(0);
  });

  it('a card blocked or a person deactivated after verification cannot be admitted', async () => {
    const guard = await env.as('gm.guard');
    const admin = await env.as('gm.manager');
    const p = freshPersonnel(env.db, 'GMR');
    const v = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', p.credential);
    expect(v.result).toBe('VERIFIED');
    const credId = (env.db.prepare('SELECT id FROM credentials WHERE credential_number = ?').get(p.credential) as { id: number }).id;
    await admin.post(`/credentials/${credId}/status`, { action: 'BLOCK', reason: 'Blocked during verification window' });
    const res = await record(guard, v.attemptId, 'ENTRY');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RECORD_CHANGED');

    const q = freshPersonnel(env.db, 'GMR');
    const v2 = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', q.credential);
    await admin.post(`/personnel/${q.personnelId}/status`, { status: 'INACTIVE', reason: 'Moved out' });
    expect((await record(guard, v2.attemptId, 'ENTRY')).status).toBe(409);
  });

  it('linked subjects on recorded movements must exist', async () => {
    const guard = await env.as('gm.guard2');
    const veh = env.db.prepare("SELECT display_registration AS r FROM vehicles WHERE registered_location_id = ? AND authorization_status = 'AUTHORIZED' AND NOT EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'VEHICLE' AND pr.subject_id = vehicles.id AND pr.state = 'INSIDE') LIMIT 1").get(locationId(env.db, 'GMR')) as { r: string };
    const v = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', veh.r);
    expect((await record(guard, v.attemptId, 'ENTRY', { linkedSubjectType: 'PERSONNEL', linkedSubjectId: 999999 })).status).toBe(404);
    expect((await record(guard, v.attemptId, 'ENTRY', { linkedSubjectType: 'PERSONNEL' })).status).toBe(400);
  });
});

describe('data minimization', () => {
  it('hosts can only look up visitors from visits they can open, and cannot overwrite contact details', async () => {
    const manager = await env.as('gm.manager');
    const created = await manager.post('/visits', {
      locationId: locationId(env.db, 'GMR'),
      visitor: { fullName: 'Zephyrine Lookupprobe', phone: '+91 90000 77777', email: 'z@example.test' },
      hostUnitId: unitId(env.db, 'A-1204'),
      hostUserId: userId(env.db, 'gm.a1204'),
      approvingOfficerId: userId(env.db, 'gm.a1204'),
      purpose: 'Probe',
      destination: 'Flat A-1204, Tower A',
      visitDate: '2026-10-24',
      arrivalTime: '12:00',
      departureTime: '14:00',
    });
    expect(created.status).toBe(200);
    // gm.a1204 is the host and approver of that visit, so they can see it; a host of another unit cannot.
    const admin = await env.as('admin');
    const otherUnit = (env.db.prepare("SELECT u.id FROM units u JOIN locations l ON l.id = u.location_id WHERE l.code = 'GMR' AND u.code = 'C-0101'").get() as { id: number }).id;
    const newHost = await admin.post('/admin/users', { username: 'gm.c0101', displayName: 'Second Host', role: 'HOST', locationIds: [locationId(env.db, 'GMR')], unitId: otherUnit, password: 'Password12345' });
    expect(newHost.status).toBe(200);
    expect(newHost.body.unitCode).toBe('C-0101');
    const agent = env.anon();
    await agent.post('/auth/login', { username: 'gm.c0101', password: 'Password12345' });
    const found = await agent.get('/lookups/visitors', { q: 'Lookupprobe' });
    expect(found.status).toBe(200);
    expect(found.body).toEqual([]);
    const neighbour = await (await env.as('gm.b0703')).get('/lookups/visitors', { q: 'Lookupprobe' });
    expect(neighbour.body).toEqual([]);
    const visible = await (await env.as('gm.a1204')).get('/lookups/visitors', { q: 'Lookupprobe' });
    expect(visible.body).toHaveLength(1);
  });

  it('QR tokens scanned in the wrong mode are never stored in readable form', async () => {
    const guard = await env.as('gm.guard2');
    const token = 'SGV1.AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB';
    const v = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', token);
    const row = env.db.prepare('SELECT input_display FROM verification_attempts WHERE id = ?').get(v.attemptId) as { input_display: string };
    expect(row.input_display).not.toContain('AAAAAAAA');
  });
});

describe('password hashes', () => {
  it('a stored hash with an empty key part never verifies', async () => {
    const salt = hashPassword('pw').split('$')[4];
    const tampered = ['scrypt', 16384, 8, 1, salt, ''].join('$');
    expect(verifyPassword('anything', tampered)).toBe(false);
    // Signing in against such a record fails too.
    env.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(tampered, 'gm.guard');
    const res = await env.anon().post('/auth/login', { username: 'gm.guard', password: 'anything' });
    expect(res.status).toBe(401);
  });
});
