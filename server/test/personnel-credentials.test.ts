import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { freshPersonnel, gateId, id, locationId, setup, verify, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(() => {
  env = setup();
});
afterEach(() => {
  env.db.close();
  clock.set(null);
});

const unitId = (code: string, site = 'GMR') => id(env.db, 'SELECT u.id FROM units u JOIN locations l ON l.id = u.location_id WHERE u.code = ? AND l.code = ?', code, site);

async function createPerson(memberCode = 'GMR-R-90001') {
  const admin = await env.as('gm.manager');
  const res = await admin.post('/personnel', {
    memberCode,
    fullName: 'Test Resident',
    personType: 'RESIDENT',
    unitId: unitId('A-0303'),
    relationship: 'Tenant',
    locationId: locationId(env.db, 'GMR'),
    authorizedLocationIds: [],
  });
  return { admin, res };
}

describe('people (residents, employees, site staff)', () => {
  it('scenario 1: a site manager adds a synthetic resident (audited)', async () => {
    const { res } = await createPerson();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ memberCode: 'GMR-R-90001', personType: 'RESIDENT', unitCode: 'A-0303', relationship: 'Tenant' });
    expect(res.body).not.toHaveProperty('serviceNumber');
    expect(res.body).not.toHaveProperty('rank');
    expect(res.body.authorizedLocations.map((l: { code: string }) => l.code)).toEqual(['GMR']);
    const audit = env.db.prepare("SELECT * FROM audit_events WHERE action = 'personnel.create' AND entity_ref = 'GMR-R-90001'").get();
    expect(audit).toBeTruthy();
  });

  it('prevents duplicate member IDs', async () => {
    await createPerson();
    const { res } = await createPerson();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_MEMBER_CODE');
  });

  it('partial updates keep fields that were not sent', async () => {
    const { admin, res } = await createPerson();
    const upd = await admin.patch(`/personnel/${res.body.id}`, { notes: 'Updated note' });
    expect(upd.status).toBe(200);
    expect(upd.body.notes).toBe('Updated note');
    expect(upd.body.authorizedLocations).toHaveLength(1);
    expect(upd.body.unitCode).toBe('A-0303');
    expect(upd.body.relationship).toBe('Tenant');
  });

  it('search finds people by name, member ID, unit and card number', async () => {
    const admin = await env.as('admin');
    const p = freshPersonnel(env.db, 'GMR');
    const byCred = await admin.get('/personnel', { q: p.credential });
    expect(byCred.body.items.map((r: { id: number }) => r.id)).toContain(p.personnelId);
    const byUnit = await admin.get('/personnel', { q: 'A-1204' });
    expect(byUnit.body.items.map((r: { fullName: string }) => r.fullName)).toEqual(expect.arrayContaining(['Ananya Mehta', 'Rohan Mehta']));
    const code = (env.db.prepare('SELECT member_code AS c FROM personnel WHERE id = ?').get(p.personnelId) as { c: string }).c;
    expect((await admin.get('/personnel', { q: code })).body.items.map((r: { id: number }) => r.id)).toContain(p.personnelId);
  });
});

describe('people with units and person types', () => {
  const gmr = () => locationId(env.db, 'GMR');
  const person = (over: Record<string, unknown>) => ({ memberCode: 'GMR-T-00001', fullName: 'Test Person', locationId: gmr(), ...over });

  it('residents and employees need a unit at their own site', async () => {
    const admin = await env.as('gm.manager');
    const noUnit = await admin.post('/personnel', person({ personType: 'RESIDENT', relationship: 'Owner' }));
    expect(noUnit.status).toBe(400);
    expect(noUnit.body.error.message).toMatch(/unit/i);
    // A unit at another site and a unit that does not exist are refused alike, so other sites' units are not disclosed.
    const elsewhere = await admin.post('/personnel', person({ personType: 'RESIDENT', unitId: unitId('V-12', 'LVV') }));
    const missing = await admin.post('/personnel', person({ personType: 'RESIDENT', unitId: 999_999 }));
    expect(elsewhere.status).toBe(400);
    expect(missing.status).toBe(400);
    expect(elsewhere.body.error.message).toBe(missing.body.error.message);
    expect(env.db.prepare("SELECT 1 FROM personnel WHERE member_code = 'GMR-T-00001'").get()).toBeUndefined();

    const obp = await env.as('obp.manager');
    const employee = await obp.post('/personnel', {
      memberCode: 'OBP-T-00001',
      fullName: 'Test Employee',
      personType: 'EMPLOYEE',
      unitId: unitId('B2-305', 'OBP'),
      relationship: 'Employee',
      designation: 'Analyst',
      department: 'Research',
      locationId: locationId(env.db, 'OBP'),
    });
    expect(employee.status).toBe(200);
    expect(employee.body).toMatchObject({ personType: 'EMPLOYEE', unitCode: 'B2-305', unitOccupant: 'Acme Analytics Pvt Ltd (Demo)', relationship: 'Employee' });
  });

  it('site staff have no unit and belong to a team', async () => {
    const admin = await env.as('gm.manager');
    const withUnit = await admin.post('/personnel', person({ personType: 'SITE_STAFF', unitId: unitId('A-0303') }));
    expect(withUnit.status).toBe(400);
    const ok = await admin.post('/personnel', person({ personType: 'SITE_STAFF', relationship: 'Gardener', designation: 'Gardener', department: 'Landscaping' }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ personType: 'SITE_STAFF', unitId: null, unitCode: null, department: 'Landscaping', relationship: 'Gardener' });
    const teams = await admin.get('/personnel/departments');
    expect(teams.status).toBe(200);
    expect(teams.body).toEqual(expect.arrayContaining(['Housekeeping', 'Landscaping', 'Maintenance']));
    expect(teams.body).not.toContain('Engineering'); // a tenant company's team, not site staff
    // The former free-text "units" lookup is gone; the path now only matches a person id.
    expect((await admin.get('/personnel/units')).body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'Invalid id' });
  });

  it('updates move a person between units and person types', async () => {
    const { admin, res } = await createPerson();
    const id = res.body.id;
    const moved = await admin.patch(`/personnel/${id}`, { unitId: unitId('B-0703') });
    expect(moved.status).toBe(200);
    expect(moved.body.unitCode).toBe('B-0703');
    const audit = env.db.prepare("SELECT metadata FROM audit_events WHERE action = 'personnel.update' AND entity_id = ? ORDER BY id DESC").get(String(id)) as { metadata: string };
    expect(JSON.parse(audit.metadata).changedFields).toEqual(['unit_id']);
    expect((await admin.patch(`/personnel/${id}`, { unitId: unitId('V-12', 'LVV') })).status).toBe(400);
    expect((await admin.patch(`/personnel/${id}`, { unitId: null })).status).toBe(400);

    // Becoming site staff drops the unit; becoming a resident again needs one.
    const staff = await admin.patch(`/personnel/${id}`, { personType: 'SITE_STAFF', department: 'Housekeeping', relationship: 'Housekeeping staff' });
    expect(staff.status).toBe(200);
    expect(staff.body).toMatchObject({ personType: 'SITE_STAFF', unitId: null, unitCode: null });
    expect((await admin.patch(`/personnel/${id}`, { personType: 'RESIDENT' })).status).toBe(400);
    const back = await admin.patch(`/personnel/${id}`, { personType: 'RESIDENT', unitId: unitId('A-0303'), relationship: 'Family member' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ personType: 'RESIDENT', unitCode: 'A-0303', relationship: 'Family member' });
  });

  it('lists filter by person type and unit, and lookups show the unit', async () => {
    const admin = await env.as('gm.manager');
    const staff = await admin.get('/personnel', { personType: 'SITE_STAFF', pageSize: 200 });
    expect(staff.body.total).toBeGreaterThan(0);
    expect(staff.body.items.every((p: { personType: string; unitId: number | null }) => p.personType === 'SITE_STAFF' && p.unitId === null)).toBe(true);
    const household = await admin.get('/personnel', { unitId: unitId('A-1204') });
    expect(household.body.items.map((p: { fullName: string }) => p.fullName)).toEqual(expect.arrayContaining(['Ananya Mehta', 'Rohan Mehta', 'Diya Mehta', 'Vivaan Mehta']));
    expect(household.body.items.every((p: { unitCode: string; personType: string }) => p.unitCode === 'A-1204' && p.personType === 'RESIDENT')).toBe(true);
    const found = await admin.get('/lookups/personnel', { q: 'Ananya' });
    expect(found.body[0]).toMatchObject({ name: 'Ananya Mehta', personType: 'RESIDENT', unitCode: 'A-1204' });
    expect(found.body[0]).not.toHaveProperty('rank');
    expect(found.body[0]).not.toHaveProperty('unit');
  });

  it('the gate and the register show the unit of a resident', async () => {
    const guard = await env.as('gm.guard');
    const card = env.db
      .prepare(
        `SELECT c.credential_number AS n FROM credentials c JOIN personnel p ON p.id = c.personnel_id JOIN units un ON un.id = p.unit_id
         WHERE un.code = 'A-1204' AND p.full_name = 'Ananya Mehta' AND c.status = 'ACTIVE' AND c.is_temporary = 0`,
      )
      .get() as { n: string };
    const res = await guard.post('/gate/verify', { gateId: gateId(env.db, 'GMR-MAIN'), mode: 'PERSONNEL', input: card.n });
    expect(res.body.subject.lines).toEqual(expect.arrayContaining([{ label: 'Unit', value: 'A-1204 · Mehta family' }]));
    expect(res.body.subject).toMatchObject({ name: 'Ananya Mehta', subtitle: 'Resident' });
    expect(res.body.subject.reference).toMatch(/^GMR-R-/);
    const admin = await env.as('gm.manager');
    const register = await admin.get('/reports/personnel-movement', { q: 'Ananya Mehta', pageSize: 5 });
    expect(register.body.items.length).toBeGreaterThan(0);
    expect(register.body.items.every((r: { subjectOrganization: string }) => r.subjectOrganization === 'A-1204')).toBe(true);
    expect(register.body.columns.map((c: { label: string }) => c.label)).toEqual(expect.arrayContaining(['Member ID / reference', 'Unit / company / team']));
  });
});

describe('credential management', () => {
  it('scenario 2: a credential can be assigned and blocked; blocked credentials are rejected and alerted', async () => {
    const { admin, res } = await createPerson();
    const personId = res.body.id;
    const assign = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: personId, credentialNumber: 'RF-TEST0001', credentialType: 'RFID_CARD' });
    expect(assign.status).toBe(200);
    const guard = await env.as('gm.guard');
    const ok = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'RF-TEST0001');
    expect(ok.result).toBe('VERIFIED');
    expect(ok.allowedActions).toEqual(['ENTRY']);

    const block = await admin.post(`/credentials/${assign.body.id}/status`, { action: 'BLOCK', reason: 'Reported by holder' });
    expect(block.status).toBe(200);
    expect(block.body.status).toBe('BLOCKED');
    expect(block.body.history.map((h: { action: string }) => h.action)).toEqual(['ISSUED', 'BLOCKED']);

    const denied = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'RF-TEST0001');
    expect(denied.result).toBe('BLOCKED_CREDENTIAL');
    expect(denied.allowedActions).toEqual([]);
    const alert = env.db.prepare("SELECT * FROM alerts WHERE alert_type = 'BLOCKED_CREDENTIAL' AND verification_attempt_id = ?").get(denied.attemptId);
    expect(alert).toBeTruthy();
    expect(env.db.prepare("SELECT 1 FROM audit_events WHERE action = 'credential.block'").get()).toBeTruthy();
  });

  it('prevents duplicate and invalid credential assignments', async () => {
    const { admin, res } = await createPerson();
    const existing = freshPersonnel(env.db, 'GMR');
    const dup = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: existing.credential, credentialType: 'RFID_CARD' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_CREDENTIAL');
    await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: 'RF-TEST0002', credentialType: 'RFID_CARD' });
    const second = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: 'RF-TEST0003', credentialType: 'RFID_CARD' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ACTIVE_CREDENTIAL_EXISTS');
  });

  it('replacement retires the old credential and links the new one', async () => {
    const { admin, res } = await createPerson();
    const a = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: 'RF-OLD00001', credentialType: 'RFID_CARD' });
    const r = await admin.post(`/credentials/${a.body.id}/replace`, { newCredentialNumber: 'RF-NEW00001', credentialType: 'NFC_CARD', reason: 'Card damaged', markOldAs: 'REPLACED' });
    expect(r.status).toBe(200);
    expect(r.body.replacesId).toBe(a.body.id);
    const guard = await env.as('gm.guard');
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'RF-OLD00001')).result).toBe('INACTIVE_CREDENTIAL');
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'RF-NEW00001')).result).toBe('VERIFIED');
  });

  it('scenario 3: inactive cards and inactive people are rejected', async () => {
    const admin = await env.as('gm.manager');
    const guard = await env.as('gm.guard');
    const p = freshPersonnel(env.db, 'GMR');
    const credId = (env.db.prepare('SELECT id FROM credentials WHERE credential_number = ?').get(p.credential) as { id: number }).id;
    await admin.post(`/credentials/${credId}/status`, { action: 'DEACTIVATE', reason: 'Long leave' });
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', p.credential)).result).toBe('INACTIVE_CREDENTIAL');
    await admin.post(`/credentials/${credId}/status`, { action: 'REACTIVATE', reason: 'Returned' });
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', p.credential)).result).toBe('VERIFIED');
    const deact = await admin.post(`/personnel/${p.personnelId}/status`, { status: 'INACTIVE', reason: 'Moved out' });
    expect(deact.status).toBe(200);
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', p.credential)).result).toBe('INACTIVE_PERSONNEL');
  });

  it('scenario 11: a temporary credential expires correctly', async () => {
    const { admin, res } = await createPerson();
    const until = new Date(clock.nowMs() + 2 * 3_600_000).toISOString();
    const t = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: 'TC-TEMP0001', credentialType: 'RFID_CARD', temporary: true, validUntil: until });
    expect(t.status).toBe(200);
    expect(t.body.isTemporary).toBe(1);
    const guard = await env.as('gm.guard');
    expect((await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'TC-TEMP0001')).result).toBe('VERIFIED');
    clock.advance(3 * 3_600_000);
    const guard2 = await env.as('gm.guard');
    expect((await verify(guard2, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', 'TC-TEMP0001')).result).toBe('EXPIRED_CREDENTIAL');
    // The scheduled check records the expiry in the credential history.
    const admin2 = await env.as('admin');
    await admin2.post('/admin/run-checks');
    const cred = await admin2.get(`/credentials/${t.body.id}`);
    expect(cred.body.status).toBe('EXPIRED');
    expect(cred.body.history.at(-1).action).toBe('EXPIRED');
  });

  it('temporary credentials require an expiry', async () => {
    const { admin, res } = await createPerson();
    const t = await admin.post('/credentials', { holderType: 'PERSONNEL', holderId: res.body.id, credentialNumber: 'TC-TEMP0002', credentialType: 'RFID_CARD', temporary: true });
    expect(t.status).toBe(400);
  });

  it('identifying by member ID without a card requires manual review', async () => {
    const guard = await env.as('gm.guard');
    const p = freshPersonnel(env.db, 'GMR');
    const sn = (env.db.prepare('SELECT member_code AS s FROM personnel WHERE id = ?').get(p.personnelId) as { s: string }).s;
    const v = await verify(guard, gateId(env.db, 'GMR-MAIN'), 'PERSONNEL', sn);
    expect(v.result).toBe('MANUAL_REVIEW_REQUIRED');
    expect(v.manualReviewEligible).toBe(true);
    expect(v.allowedActions).toEqual([]);
    expect(v.message).toMatch(/member ID/);
  });
});
