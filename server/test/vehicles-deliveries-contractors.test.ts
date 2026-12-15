import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { freshPersonnel, gateId, locationId, record, setup, unitId, userId, verify, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(() => {
  env = setup();
});
afterEach(() => {
  env.db.close();
  clock.set(null);
});

describe('vehicles', () => {
  it('scenario 15: a vehicle can be registered and its entry and exit recorded', async () => {
    const admin = await env.as('gm.manager');
    const p = freshPersonnel(env.db, 'GMR');
    const reg = await admin.post('/vehicles', {
      registration: 'DM 01 ZZ 4242',
      category: 'CAR',
      makeModel: 'Test Sedan',
      ownerType: 'PERSONNEL',
      personnelId: p.personnelId,
      locationId: locationId(env.db, 'GMR'),
      authorizationStatus: 'AUTHORIZED',
    });
    expect(reg.status).toBe(200);
    expect(reg.body.registrationNumber).toBe('DM01ZZ4242');
    const dup = await admin.post('/vehicles', { registration: 'dm01zz-4242', category: 'CAR', ownerType: 'OTHER', locationId: locationId(env.db, 'GMR') });
    expect(dup.status).toBe(409);

    const guard = await env.as('gm.guard2');
    const v = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'dm 01 zz 4242');
    expect(v.result).toBe('VERIFIED');
    const e = await record(guard, v.attemptId, 'ENTRY', { driverReference: 'Owner', purpose: 'Returning home' });
    expect(e.status).toBe(200);
    const v2 = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'DM01ZZ4242');
    expect(v2.allowedActions).toEqual(['EXIT']);
    expect((await record(guard, v2.attemptId, 'EXIT')).status).toBe(200);
    const detail = await admin.get(`/vehicles/${reg.body.id}`);
    expect(detail.body.events).toHaveLength(2);
    expect(detail.body.presenceState).toBe('OUTSIDE');
  });

  it('a resident’s vehicle belongs to a unit at its registered site, with a parking slot', async () => {
    const admin = await env.as('gm.manager');
    const unit = (code: string) => (env.db.prepare('SELECT id FROM units WHERE code = ?').get(code) as { id: number }).id;
    const base = { category: 'CAR', ownerType: 'OTHER', ownerName: 'Guest of the unit', locationId: locationId(env.db, 'GMR') };
    const reg = await admin.post('/vehicles', { ...base, registration: 'DM 03 ZZ 3030', unitId: unit('A-1204'), parkingSlot: 'B1-999' });
    expect(reg.status).toBe(200);
    expect(reg.body).toMatchObject({ unitId: unit('A-1204'), unitCode: 'A-1204', parkingSlot: 'B1-999' });
    expect((await admin.post('/vehicles', { ...base, registration: 'DM 03 ZZ 3031', unitId: unit('V-12') })).status).toBe(400);
    expect((await admin.patch(`/vehicles/${reg.body.id}`, { unitId: unit('V-12') })).status).toBe(400);
    const moved = await admin.patch(`/vehicles/${reg.body.id}`, { unitId: unit('B-0703'), parkingSlot: 'B1-998' });
    expect(moved.body).toMatchObject({ unitCode: 'B-0703', parkingSlot: 'B1-998' });
    const byUnit = await admin.get('/vehicles', { unitId: unit('B-0703') });
    expect(byUnit.body.items.map((v: { registration: string }) => v.registration)).toContain('DM 03 ZZ 3030');
    expect(byUnit.body.items.every((v: { unitCode: string }) => v.unitCode === 'B-0703')).toBe(true);
    expect((await admin.get('/vehicles', { q: 'B1-998' })).body.items.map((v: { id: number }) => v.id)).toEqual([reg.body.id]);
    // The owner shown for a resident's car is the person's name alone.
    const resident = env.db.prepare("SELECT v.id, p.full_name AS name FROM vehicles v JOIN personnel p ON p.id = v.personnel_id WHERE v.owner_type = 'PERSONNEL' LIMIT 1").get() as { id: number; name: string };
    expect((await admin.get(`/vehicles/${resident.id}`)).body.ownerDisplay).toBe(resident.name);
  });

  it('scenario 16: vehicle movement remains separate from occupant movement', async () => {
    const admin = await env.as('gm.manager');
    const p = freshPersonnel(env.db, 'GMR');
    const reg = await admin.post('/vehicles', { registration: 'DM 02 ZZ 1111', category: 'CAR', ownerType: 'PERSONNEL', personnelId: p.personnelId, locationId: locationId(env.db, 'GMR'), authorizationStatus: 'AUTHORIZED' });
    const guard = await env.as('gm.guard2');
    const v = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'DM 02 ZZ 1111');
    await record(guard, v.attemptId, 'ENTRY', { linkedSubjectType: 'PERSONNEL', linkedSubjectId: p.personnelId, driverReference: 'Owner driving' });
    const vehiclePresence = env.db.prepare("SELECT state FROM presence WHERE subject_type = 'VEHICLE' AND subject_id = ?").get(reg.body.id) as { state: string };
    expect(vehiclePresence.state).toBe('INSIDE');
    const personPresence = env.db.prepare("SELECT state FROM presence WHERE subject_type = 'PERSONNEL' AND subject_id = ?").get(p.personnelId) as { state: string } | undefined;
    expect(personPresence?.state ?? 'NONE').not.toBe('INSIDE');
  });

  it('unregistered vehicles are registered at the gate as pending and require manual review', async () => {
    const guard = await env.as('gm.guard2');
    const v = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'DM 77 QQ 7777');
    expect(v.result).toBe('UNREGISTERED_VEHICLE');
    const reg = await guard.post('/gate/vehicles', { gateId: gateId(env.db, 'GMR-VEHICLE'), registration: 'DM 77 QQ 7777', category: 'GOODS_VEHICLE', ownerType: 'OTHER', ownerName: 'Unknown supplier' });
    expect(reg.status).toBe(200);
    expect(reg.body.authorizationStatus).toBe('PENDING');
    const v2 = await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'DM 77 QQ 7777');
    expect(v2.result).toBe('MANUAL_REVIEW_REQUIRED');
    expect(v2.allowedActions).toEqual([]);
  });

  it('partial updates do not reset authorization (regression)', async () => {
    const admin = await env.as('gm.manager');
    const reg = await admin.post('/vehicles', { registration: 'DM 03 ZZ 3333', category: 'CAR', ownerType: 'OTHER', ownerName: 'X', locationId: locationId(env.db, 'GMR'), authorizationStatus: 'AUTHORIZED' });
    const upd = await admin.patch(`/vehicles/${reg.body.id}`, { notes: 'New note' });
    expect(upd.status).toBe(200);
    expect(upd.body.authorizationStatus).toBe('AUTHORIZED');
    const blocked = await admin.patch(`/vehicles/${reg.body.id}`, { authorizationStatus: 'BLOCKED', reason: 'Test' });
    expect(blocked.body.authorizationStatus).toBe('BLOCKED');
    const guard = await env.as('gm.guard2');
    expect((await verify(guard, gateId(env.db, 'GMR-VEHICLE'), 'VEHICLE', 'DM 03 ZZ 3333')).result).toBe('BLOCKED_VEHICLE');
  });
});

describe('deliveries', () => {
  it('scenarios 13 & 14: arrival registered, authorized, receipt acknowledged (audited), departure recorded', async () => {
    const guard = await env.as('gm.guard');
    const arrive = await guard.post('/gate/deliveries', {
      gateId: gateId(env.db, 'GMR-SERVICE'),
      category: 'PARCEL',
      company: 'Test Couriers (Demo)',
      courierName: 'Courier Person',
      recipientUnitId: unitId(env.db, 'A-1204'),
      recipientUserId: userId(env.db, 'gm.a1204'),
      description: 'Two boxes',
      itemCount: 2,
    });
    expect(arrive.status).toBe(200);
    expect(arrive.body.status).toBe('AWAITING_AUTHORIZATION');
    expect(arrive.body).toMatchObject({ recipientUnitCode: 'A-1204', recipientDepartment: 'A-1204', recipientName: 'Mehta family', heldAtGate: 0, collectedAt: null });
    const id = arrive.body.id;
    const host = await env.as('gm.a1204');
    const mine = await host.get('/deliveries', { mine: true });
    expect(mine.body.items.map((d: { id: number }) => d.id)).toContain(id);
    // Receipt cannot be acknowledged before authorization.
    expect((await host.post(`/deliveries/${id}/acknowledge`, {})).status).toBe(422);
    const auth = await host.post(`/deliveries/${id}/authorize`, { note: 'Expected parcel' });
    expect(auth.status).toBe(200);
    expect(auth.body.status).toBe('AUTHORIZED');

    // Courier entry through the shared verification pipeline.
    const v = await verify(guard, gateId(env.db, 'GMR-SERVICE'), 'DELIVERY', arrive.body.reference);
    expect(v.result).toBe('VERIFIED');
    expect((await record(guard, v.attemptId, 'ENTRY')).status).toBe(200);

    const ack = await host.post(`/deliveries/${id}/acknowledge`, { receivedByName: 'Ananya Mehta', note: 'Received in good order' });
    expect(ack.status).toBe(200);
    expect(ack.body.status).toBe('RECEIVED');
    expect(ack.body.receivedByUser).toBe('Ananya Mehta');
    expect(ack.body.receivedAt).toBeTruthy();
    const audit = env.db.prepare("SELECT actor_username FROM audit_events WHERE action = 'delivery.receipt.acknowledge' AND entity_id = ?").get(String(id)) as { actor_username: string };
    expect(audit.actor_username).toBe('gm.a1204');

    const depart = await guard.post(`/gate/deliveries/${id}/depart`, { gateId: gateId(env.db, 'GMR-SERVICE') });
    expect(depart.status).toBe(200);
    expect(depart.body.status).toBe('DEPARTED');
    expect(depart.body.events.map((e: { eventType: string }) => e.eventType).sort()).toEqual(['ENTRY', 'EXIT']);
    expect((await guard.post(`/gate/deliveries/${id}/depart`, { gateId: gateId(env.db, 'GMR-SERVICE') })).status).toBe(409);
  });

  it('a courier leaving without receipt requires a reason and marks the delivery returned', async () => {
    const guard = await env.as('gm.guard');
    const arrive = await guard.post('/gate/deliveries', { gateId: gateId(env.db, 'GMR-SERVICE'), category: 'FOOD', company: 'Food Co (Demo)', courierName: 'Rider', recipientUnitId: unitId(env.db, 'B-0703'), description: 'Lunch', itemCount: 1 });
    expect((await guard.post(`/gate/deliveries/${arrive.body.id}/depart`, { gateId: gateId(env.db, 'GMR-SERVICE') })).status).toBe(400);
    const d = await guard.post(`/gate/deliveries/${arrive.body.id}/depart`, { gateId: gateId(env.db, 'GMR-SERVICE'), reason: 'Recipient unavailable' });
    expect(d.body.status).toBe('RETURNED');
  });

  it('guards cannot authorize deliveries unless configured', async () => {
    const guard = await env.as('gm.guard');
    const arrive = await guard.post('/gate/deliveries', { gateId: gateId(env.db, 'GMR-SERVICE'), category: 'DOCUMENTS', company: 'X (Demo)', courierName: 'Y', recipientUnitId: unitId(env.db, 'C-0101'), description: 'Envelope', itemCount: 1 });
    expect((await guard.post(`/deliveries/${arrive.body.id}/authorize`, {})).status).toBe(403);
  });

  it('unconfirmed receipts raise an alert after the configured time', async () => {
    clock.advance(5 * 3_600_000);
    const admin = await env.as('admin');
    const res = await admin.post('/admin/run-checks');
    expect(res.status).toBe(200);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE alert_type = 'INCOMPLETE_DELIVERY_ACK'").get() as { n: number }).n).toBeGreaterThan(0);
  });
});

describe('staff & vendors and temporary passes', () => {
  it('scenario 12: a contractor record can be searched and its history viewed', async () => {
    const admin = await env.as('gm.manager');
    const company = await admin.get('/contractor-companies');
    const companyId = company.body.find((c: { status: string; category: string }) => c.status === 'ACTIVE' && c.category === 'CONTRACTOR').id;
    const c = await admin.post('/contractors', {
      companyId,
      fullName: 'Searchable Contractor',
      sponsoringDepartment: 'Site office',
      purpose: 'Lift inspection',
      locationId: locationId(env.db, 'GMR'),
      validFrom: '2026-10-01',
      validUntil: '2026-12-31',
      windowStart: '08:00',
      windowEnd: '18:00',
      allowedDays: '1111110',
    });
    expect(c.status).toBe(200);
    const found = await admin.get('/contractors', { q: 'Searchable' });
    expect(found.body.items.map((r: { id: number }) => r.id)).toContain(c.body.id);
    const byRef = await admin.get('/contractors', { q: c.body.reference });
    expect(byRef.body.total).toBe(1);

    const guard = await env.as('gm.guard');
    const v = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'CONTRACTOR', c.body.reference);
    expect(v.result).toBe('VERIFIED');
    await record(guard, v.attemptId, 'ENTRY');
    const detail = await admin.get(`/contractors/${c.body.id}`);
    expect(detail.body.events).toHaveLength(1);
    expect(detail.body.presenceState).toBe('INSIDE');

    // Partial update keeps the permitted-hours configuration (regression).
    const upd = await admin.patch(`/contractors/${c.body.id}`, { notes: 'Updated' });
    expect(upd.body.windowStart).toBe('08:00');
    expect(upd.body.allowedDays).toBe('1111110');
  });

  it('expired, cancelled, inactive and out-of-hours staff & vendor access is rejected', async () => {
    const admin = await env.as('gm.manager');
    const company = (await admin.get('/contractor-companies')).body.find((c: { status: string }) => c.status === 'ACTIVE').id;
    const base = { companyId: company, fullName: 'Hours Test', sponsoringDepartment: 'A-1204', purpose: 'Cook', locationId: locationId(env.db, 'GMR') };
    const late = await admin.post('/contractors', { ...base, validFrom: '2026-10-01', validUntil: '2026-12-31', windowStart: '06:00', windowEnd: '09:00', allowedDays: '1111111' });
    const expired = await admin.post('/contractors', { ...base, fullName: 'Expired Test', validFrom: '2026-09-01', validUntil: '2026-10-01' });
    const guard = await env.as('gm.guard');
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'CONTRACTOR', late.body.reference)).result).toBe('OUTSIDE_PERMITTED_HOURS');
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'CONTRACTOR', expired.body.reference)).result).toBe('EXPIRED_ACCESS');
    await admin.patch(`/contractors/${late.body.id}`, { status: 'CANCELLED', statusReason: 'Contract ended' });
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'CONTRACTOR', late.body.reference)).result).toBe('INACTIVE_RECORD');
  });

  it('a temporary pass works until it expires or is revoked', async () => {
    const admin = await env.as('gm.manager');
    const t = await admin.post('/temporary-access', {
      locationId: locationId(env.db, 'GMR'),
      holderType: 'INDIVIDUAL',
      holderName: 'Packers Crew Lead',
      reason: 'Packers and movers — moving in to B-1103',
      validFrom: new Date(clock.nowMs() - 60_000).toISOString(),
      validUntil: new Date(clock.nowMs() + 2 * 3_600_000).toISOString(),
    });
    expect(t.status).toBe(200);
    const pass = await admin.get(`/temporary-access/${t.body.id}/pass`);
    expect(pass.body.token).toMatch(/^SGT1\./);
    const guard = await env.as('gm.guard');
    const v = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'TEMPORARY', pass.body.token);
    expect(v.result).toBe('VERIFIED');
    await record(guard, v.attemptId, 'ENTRY');
    const reg = await admin.get('/events', { category: 'TEMPORARY' });
    expect(reg.body.items.some((e: { subjectId: number }) => e.subjectId === t.body.id)).toBe(true);
    clock.advance(3 * 3_600_000);
    const guard2 = await env.as('gm.guard');
    const late = await verify(guard2, gateId(env.db, 'GMR-MAIN'), 'TEMPORARY', pass.body.token);
    expect(late.result).toBe('EXPIRED_ACCESS');
    expect(late.allowedActions).toEqual(['EXIT']); // still allowed to leave
    const admin2 = await env.as('gm.manager');
    await admin2.post(`/temporary-access/${t.body.id}/revoke`, { reason: 'Move completed' });
    expect((await verify(guard2, gateId(env.db, 'GMR-MAIN'), 'TEMPORARY', t.body.reference)).result).toBe('REVOKED_ACCESS');
  });
});
