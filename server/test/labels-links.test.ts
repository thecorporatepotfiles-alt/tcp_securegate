import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/clock.js';
import { subjectLink } from '../src/services/subjects.js';
import { setup, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeEach(() => {
  env = setup();
});
afterEach(() => {
  env.db.close();
  clock.set(null);
});

describe('readable subject labels and links', () => {
  it('a vehicle without an owner name or model shows labels, not internal codes, in the register and CSV export', async () => {
    const row = env.db
      .prepare("SELECT subject_id AS id FROM movement_events WHERE subject_type = 'VEHICLE' ORDER BY id DESC LIMIT 1")
      .get() as { id: number };
    env.db.prepare("UPDATE vehicles SET owner_name = NULL, make_model = NULL, owner_type = 'PERSONNEL', category = 'CAR' WHERE id = ?").run(row.id);
    const admin = await env.as('admin');
    const reg = await admin.get('/events', { category: 'VEHICLE', pageSize: 200 });
    expect(reg.status).toBe(200);
    const mine = (reg.body.items as { subjectId: number; subjectOrganization: string; subjectReference: string }[]).filter((e) => e.subjectId === row.id);
    expect(mine.length).toBeGreaterThan(0);
    for (const e of mine) {
      expect(e.subjectOrganization).toBe('Resident / employee');
      expect(e.subjectReference).toBe('Car');
    }
    const csv = await admin.get('/reports/vehicle-movement/export', { from: '2026-10-01', to: '2026-10-31' });
    expect(csv.status).toBe(200);
    expect(csv.text).not.toMatch(/\bPERSONNEL\b/);
  });

  it('server-generated links point at the current client routes', () => {
    expect(subjectLink('PERSONNEL', 7)).toBe('/people/7');
    expect(subjectLink('CONTRACTOR', 7)).toBe('/staff/7');
    expect(subjectLink('TEMPORARY', 7)).toBe('/temporary-passes/7');
  });
});
