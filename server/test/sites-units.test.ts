import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { clock } from '../src/clock.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase, type DB } from '../src/db/connection.js';
import { migrate } from '../src/db/migrate.js';
import { loadMigrations } from '../src/db/migrationSource.js';
import { sha256 } from '../src/lib/crypto.js';
import { createApp } from '../src/app.js';
import { ensureBaseline, seedDemo } from '../src/seed/demo.js';
import { DEFAULT_ROLE_PERMISSIONS } from '../../shared/constants.js';
import { T0 } from './helpers.js';

const config = (over: Partial<AppConfig> = {}) =>
  loadConfig({
    mode: 'demo',
    databaseFile: ':memory:',
    tokenSecret: 'test-token-secret-0123456789-abcdefghijklmnop',
    serveClient: false,
    autoSeed: false,
    timezone: 'Asia/Kolkata',
    ...over,
  });

const columns = (db: DB, table: string) => (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);
const indexes = (db: DB, table: string) => (db.prepare(`SELECT name FROM pragma_index_list('${table}')`).all() as { name: string }[]).map((i) => i.name);
const all = <T>(db: DB, sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as T[];
const one = <T>(db: DB, sql: string, ...p: unknown[]) => db.prepare(sql).get(...p) as T;

/** Apply the migrations before `version` exactly as migrate() records them, to stand in for an existing installation. */
function migrateBefore(db: DB, version: string) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)');
  for (const m of loadMigrations().filter((x) => x.name < version)) {
    db.exec(m.sql);
    db.prepare('INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, ?, ?)').run(m.name, sha256(m.sql), new Date().toISOString());
  }
}

describe('migration 0003: sites and units', () => {
  afterEach(() => clock.set(null));

  it('adds the site, unit and host columns and tables on a new database', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    expect(columns(db, 'locations')).toContain('site_type');
    expect(columns(db, 'units')).toEqual(
      expect.arrayContaining(['organization_id', 'location_id', 'block', 'floor', 'number', 'code', 'unit_type', 'occupant_name', 'status', 'parking_slots', 'notes', 'created_by']),
    );
    expect(columns(db, 'contractor_units')).toEqual(['contractor_id', 'unit_id']);
    expect(columns(db, 'users')).toContain('unit_id');
    expect(columns(db, 'personnel')).toEqual(expect.arrayContaining(['member_code', 'person_type', 'unit_id', 'relationship']));
    expect(columns(db, 'personnel')).not.toContain('service_number');
    expect(columns(db, 'visits')).toEqual(expect.arrayContaining(['host_unit_id', 'approval_method', 'intercom_confirmed_by']));
    expect(columns(db, 'deliveries')).toEqual(expect.arrayContaining(['recipient_unit_id', 'held_at_gate', 'collected_at', 'collected_by_user_id', 'collected_by_name']));
    expect(columns(db, 'vehicles')).toEqual(expect.arrayContaining(['unit_id', 'parking_slot']));
    expect(indexes(db, 'units')).toEqual(expect.arrayContaining(['units_location_block', 'units_location_occupant']));
    expect(indexes(db, 'personnel')).not.toContain('personnel_unit');
    db.close();
  });

  it('enforces the new value lists and one code per unit at a site', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const now = '2026-10-24T00:00:00.000Z';
    db.prepare("INSERT INTO organizations (code, name, created_at) VALUES ('O', 'Test Org (Demo)', ?)").run(now);
    db.prepare("INSERT INTO locations (organization_id, code, name, kind, site_type, created_at, updated_at) VALUES (1, 'S1', 'Site (Demo)', 'LOCATION', 'RESIDENTIAL', ?, ?)").run(now, now);
    const unit = db.prepare("INSERT INTO units (organization_id, location_id, block, number, code, unit_type, created_at, updated_at) VALUES (1, 1, 'Tower A', '0101', ?, ?, ?, ?)");
    unit.run('A-0101', 'FLAT', now, now);
    expect(one<{ status: string }>(db, "SELECT status FROM units WHERE code = 'A-0101'").status).toBe('OCCUPIED');
    expect(() => unit.run('a-0101', 'FLAT', now, now)).toThrow(); // codes are unique per site, case-insensitively
    expect(() => unit.run('A-0102', 'BARRACK', now, now)).toThrow();
    expect(() => db.prepare("UPDATE locations SET site_type = 'CAMP' WHERE id = 1").run()).toThrow();
    expect(() =>
      db
        .prepare("INSERT INTO personnel (organization_id, member_code, full_name, person_type, primary_location_id, created_at, updated_at) VALUES (1, 'M-1', 'X', 'SOLDIER', 1, ?, ?)")
        .run(now, now),
    ).toThrow();
    db.close();
  });

  it('upgrades a database at 0002 that already holds data', async () => {
    clock.freeze(T0);
    const db = openDatabase(':memory:');
    migrateBefore(db, '0003');
    expect(columns(db, 'personnel')).toContain('service_number');
    // An existing installation: catalogue and default grants of the time, one grant revoked by an administrator.
    ensureBaseline(db);
    db.prepare("DELETE FROM role_permissions WHERE permission_code IN ('units.view', 'units.manage')").run();
    db.prepare("DELETE FROM permissions WHERE code IN ('units.view', 'units.manage')").run();
    db.prepare("DELETE FROM role_permissions WHERE role_code = 'HQ_ADMIN' AND permission_code = 'reports.export'").run();
    const now = '2026-01-10T00:00:00.000Z';
    db.prepare("INSERT INTO organizations (code, name, created_at) VALUES ('ORG', 'Existing Org (Demo)', ?)").run(now);
    db.prepare("INSERT INTO locations (organization_id, code, name, kind, created_at, updated_at) VALUES (1, 'S1', 'Existing Site (Demo)', 'LOCATION', ?, ?)").run(now, now);
    db.prepare(
      `INSERT INTO users (organization_id, username, display_name, role_code, password_hash, all_locations, primary_location_id, is_demo, created_at, updated_at)
       VALUES (1, 'legacy.admin', 'Legacy Admin', 'SYSTEM_ADMIN', 'x', 1, 1, 1, ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO personnel (organization_id, service_number, full_name, rank, unit, department, primary_location_id, created_at, updated_at)
       VALUES (1, 'LEG-0001', 'Legacy Person', 'Grade 2', 'Old team', 'Facility office', 1, ?, ?)`,
    ).run(now, now);
    db.prepare(
      "INSERT INTO credentials (organization_id, credential_number, credential_type, holder_type, personnel_id, status, valid_from, issued_at, updated_at) VALUES (1, 'RF-LEGACY01', 'RFID_CARD', 'PERSONNEL', 1, 'ACTIVE', ?, ?, ?)",
    ).run(now, now, now);
    db.prepare(
      "INSERT INTO vehicles (organization_id, registration_number, display_registration, category, owner_type, personnel_id, registered_location_id, created_at, updated_at) VALUES (1, 'DM01AB1234', 'DM 01 AB 1234', 'CAR', 'PERSONNEL', 1, 1, ?, ?)",
    ).run(now, now);
    // Records using category codes of the former default lists.
    const legacyVehicle = db.prepare(
      "INSERT INTO vehicles (organization_id, registration_number, display_registration, category, owner_type, registered_location_id, created_at, updated_at) VALUES (1, ?, ?, ?, 'OTHER', 1, ?, ?)",
    );
    legacyVehicle.run('DM02CD2345', 'DM 02 CD 2345', 'MOTORCYCLE', now, now);
    legacyVehicle.run('DM03EF3456', 'DM 03 EF 3456', 'TRUCK', now, now);
    legacyVehicle.run('DM04GH4567', 'DM 04 GH 4567', 'OTHER', now, now);
    db.prepare(
      `INSERT INTO deliveries (organization_id, reference, location_id, category, company, courier_name, recipient_department, description, status, created_by, created_at, updated_at)
       VALUES (1, 'DL-LEGACY-1', 1, 'COURIER', 'Old Courier (Demo)', 'Rider', 'Facility office', 'Envelope', 'DEPARTED', 1, ?, ?)`,
    ).run(now, now);

    const result = migrate(db);
    expect(result.applied).toEqual(['0003_sites_units.sql', '0004_legacy_categories.sql']);
    // Former default category codes map to the site defaults; an unmapped code stays as it was.
    expect(all<{ c: string }>(db, 'SELECT category AS c FROM vehicles ORDER BY id').map((r) => r.c)).toEqual(['CAR', 'TWO_WHEELER', 'GOODS_VEHICLE', 'OTHER']);
    expect(one(db, 'SELECT category FROM deliveries')).toEqual({ category: 'PARCEL' });
    expect(columns(db, 'personnel')).not.toContain('service_number');
    // The rename keeps the data and the uniqueness rule; legacy records without a unit become site staff.
    expect(one(db, 'SELECT member_code, person_type, unit_id, relationship FROM personnel')).toEqual({
      member_code: 'LEG-0001',
      person_type: 'SITE_STAFF',
      unit_id: null,
      relationship: null,
    });
    expect(() =>
      db
        .prepare("INSERT INTO personnel (organization_id, member_code, full_name, primary_location_id, created_at, updated_at) VALUES (1, 'leg-0001', 'Duplicate', 1, ?, ?)")
        .run(now, now),
    ).toThrow();
    expect(one(db, 'SELECT site_type FROM locations')).toEqual({ site_type: null });
    expect(one(db, 'SELECT unit_id, parking_slot FROM vehicles WHERE id = 1')).toEqual({ unit_id: null, parking_slot: null });
    expect(indexes(db, 'personnel')).not.toContain('personnel_unit');
    expect(migrate(db).applied).toEqual([]);

    // New permissions receive their default grants once; administrator changes stay as they were.
    ensureBaseline(db);
    const granted = (role: string) => all<{ p: string }>(db, 'SELECT permission_code AS p FROM role_permissions WHERE role_code = ?', role).map((r) => r.p);
    for (const role of ['SYSTEM_ADMIN', 'HQ_ADMIN', 'LOCATION_ADMIN', 'GUARD', 'AUDITOR']) expect(granted(role)).toContain('units.view');
    expect(granted('HOST')).not.toContain('units.view');
    expect(granted('LOCATION_ADMIN')).toContain('units.manage');
    expect(granted('GUARD')).not.toContain('units.manage');
    expect(granted('HQ_ADMIN')).not.toContain('reports.export');

    // The People API reads the upgraded record without the legacy fields.
    const app = createApp({ db, config: config() }) as unknown as Express;
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/demo-login').set('X-SG-Request', '1').send({ username: 'legacy.admin' })).status).toBe(200);
    const list = await agent.get('/api/personnel');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ memberCode: 'LEG-0001', personType: 'SITE_STAFF', unitId: null, unitCode: null, department: 'Facility office' });
    expect(list.body.items[0]).not.toHaveProperty('rank');
    expect(list.body.items[0]).not.toHaveProperty('unit');
    expect(list.body.items[0]).not.toHaveProperty('serviceNumber');

    // Editing an upgraded site never picks a site type for the administrator.
    expect((await agent.patch('/api/admin/locations/1').set('X-SG-Request', '1').send({ addressNote: 'Gate 2 side' })).status).toBe(200);
    expect(one(db, 'SELECT site_type FROM locations WHERE id = 1')).toEqual({ site_type: null });
    expect((await agent.patch('/api/admin/locations/1').set('X-SG-Request', '1').send({ siteType: 'COMMERCIAL' })).status).toBe(200);
    expect(one(db, 'SELECT site_type FROM locations WHERE id = 1')).toEqual({ site_type: 'COMMERCIAL' });
    // A vehicle keeps a category that is no longer offered when it is saved unchanged; a new one must be offered.
    expect((await agent.patch('/api/vehicles/4').set('X-SG-Request', '1').send({ category: 'OTHER', colour: 'Grey' })).status).toBe(200);
    expect((await agent.patch('/api/vehicles/1').set('X-SG-Request', '1').send({ category: 'OTHER' })).status).toBe(400);
    db.close();
  });
});

describe('baseline without demo data (production bootstrap)', () => {
  it('creates the roles, the permission catalogue and the default grants for units', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    ensureBaseline(db);
    expect(all(db, 'SELECT code FROM roles')).toHaveLength(6);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM permissions WHERE code IN ('units.view', 'units.manage')").n).toBe(2);
    for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      const granted = all<{ p: string }>(db, 'SELECT permission_code AS p FROM role_permissions WHERE role_code = ?', role).map((r) => r.p);
      expect(granted.sort()).toEqual([...perms].sort());
    }
    expect(one(db, "SELECT name, description FROM roles WHERE code = 'HOST'")).toEqual({
      name: 'Resident / Employee (Host)',
      description: 'Invites and approves visitors, decides on deliveries and sees daily help for their own unit.',
    });
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM personnel').n).toBe(0);
    expect(() => seedDemo(db, config({ mode: 'production' }))).toThrow(/demo mode/);
    db.close();
  });
});

// ---------------------------------------------------------------------------
// The demo dataset at its default size
// ---------------------------------------------------------------------------

/** Words of the former Army edition that must not appear in any user-visible text. */
const BANNED = /\b(army|armies|military|regiments?|ranks?|sepoys?|jawans?|establishments?|personnel)\b/i;
/**
 * Internal codes kept on purpose (docs/PRODUCT.md, "Vocabulary"): enum values such as PERSONNEL,
 * INACTIVE_PERSONNEL and ESTABLISHMENT, permission and audit action codes such as personnel.view,
 * and the entity type "personnel". The interface maps all of them to labels.
 */
const INTERNAL_CODES = [/\b[A-Z0-9_]*(?:PERSONNEL|ESTABLISHMENT)[A-Z0-9_]*\b/g, /\bpersonnel(?=\.[a-z_])/g, /^personnel$/];
const bannedIn = (text: string) => BANNED.test(INTERNAL_CODES.reduce((t, re) => t.replace(re, ''), text));

describe('demo dataset (default size)', () => {
  let db: DB;
  beforeAll(() => {
    clock.freeze(T0);
    db = openDatabase(':memory:');
    migrate(db);
    ensureBaseline(db);
    seedDemo(db, config());
  }, 120_000);
  afterAll(() => {
    db.close();
    clock.set(null);
  });

  it('is about 1,200 people at the default size and is idempotent', () => {
    if (!process.env.DEMO_PERSONNEL_COUNT) expect(config().demoPersonnelCount).toBe(1200);
    const target = config().demoPersonnelCount;
    const total = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM personnel').n;
    expect(total).toBeGreaterThan(target * 0.92);
    expect(total).toBeLessThan(target * 1.08);
    expect(seedDemo(db, config()).seeded).toBe(false);
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM personnel').n).toBe(total);
  });

  it('has the organization, five sites with their types and the gates', () => {
    expect(all(db, 'SELECT name FROM organizations')).toEqual([{ name: 'Skyline Community Management (Demo)' }]);
    expect(all(db, 'SELECT code, kind, site_type AS siteType FROM locations ORDER BY id')).toEqual([
      { code: 'MGT', kind: 'HQ', siteType: null },
      { code: 'GMR', kind: 'LOCATION', siteType: 'RESIDENTIAL' },
      { code: 'LVV', kind: 'LOCATION', siteType: 'RESIDENTIAL' },
      { code: 'OBP', kind: 'LOCATION', siteType: 'COMMERCIAL' },
      { code: 'PPZ', kind: 'LOCATION', siteType: 'MIXED' },
    ]);
    expect(all<{ name: string }>(db, 'SELECT name FROM locations').every((l) => l.name.endsWith('(Demo)'))).toBe(true);
    expect(all<{ code: string }>(db, 'SELECT code FROM gates ORDER BY code').map((g) => g.code)).toEqual([
      'GMR-MAIN', 'GMR-SERVICE', 'GMR-VEHICLE', 'LVV-MAIN', 'LVV-VEHICLE', 'OBP-GOODS', 'OBP-RECEPTION', 'OBP-VEHICLE', 'PPZ-MAIN', 'PPZ-SERVICE',
    ]);
  });

  it('has units for all four complexes', () => {
    const counts = all<{ site: string; type: string; n: number }>(
      db,
      'SELECT l.code AS site, un.unit_type AS type, COUNT(*) AS n FROM units un JOIN locations l ON l.id = un.location_id GROUP BY 1, 2 ORDER BY 1, 2',
    );
    expect(counts).toEqual([
      { site: 'GMR', type: 'FLAT', n: 192 },
      { site: 'LVV', type: 'FLAT', n: 24 },
      { site: 'LVV', type: 'VILLA', n: 40 },
      { site: 'OBP', type: 'OFFICE', n: 36 },
      { site: 'PPZ', type: 'FLAT', n: 16 },
      { site: 'PPZ', type: 'OFFICE', n: 8 },
      { site: 'PPZ', type: 'SHOP', n: 16 },
    ]);
    const has = (site: string, code: string) => !!db.prepare('SELECT 1 FROM units un JOIN locations l ON l.id = un.location_id WHERE l.code = ? AND un.code = ?').get(site, code);
    for (const code of ['A-0101', 'A-1204', 'B-0703', 'D-1204']) expect(has('GMR', code), code).toBe(true);
    for (const code of ['V-01', 'V-12', 'V-40', 'T1-101', 'T1-604']) expect(has('LVV', code), code).toBe(true);
    for (const code of ['B1-101', 'B2-305', 'B3-305']) expect(has('OBP', code), code).toBe(true);
    for (const code of ['S-01', 'S-16', 'O-201', 'P-301']) expect(has('PPZ', code), code).toBe(true);
    const gmr = one<{ occupied: number; n: number }>(
      db,
      "SELECT SUM(un.status = 'OCCUPIED') AS occupied, COUNT(*) AS n FROM units un JOIN locations l ON l.id = un.location_id WHERE l.code = 'GMR'",
    );
    expect(gmr.occupied / gmr.n).toBeGreaterThan(0.8);
    expect(gmr.occupied / gmr.n).toBeLessThan(0.97);
    // Offices and shops are let to fictional tenant companies; homes to households.
    const tenants = all<{ occupant: string }>(db, "SELECT occupant_name AS occupant FROM units WHERE unit_type IN ('OFFICE','SHOP') AND status = 'OCCUPIED'");
    expect(tenants.every((t) => t.occupant.endsWith('(Demo)'))).toBe(true);
    expect(one(db, "SELECT occupant_name AS o FROM units WHERE code = 'B2-305'")).toEqual({ o: 'Acme Analytics Pvt Ltd (Demo)' });
    expect(one(db, "SELECT occupant_name AS o FROM units WHERE code = 'A-1204'")).toEqual({ o: 'Mehta family' });
  });

  it('has the demo accounts exactly as listed, host accounts with their unit', () => {
    const rows = all(
      db,
      `SELECT u.username, u.role_code AS role, l.code AS site, g.code AS gate, un.code AS unit, u.is_demo AS demo
       FROM users u JOIN locations l ON l.id = u.primary_location_id LEFT JOIN gates g ON g.id = u.assigned_gate_id LEFT JOIN units un ON un.id = u.unit_id
       ORDER BY u.username`,
    );
    const row = (username: string, role: string, site: string, gate: string | null = null, unit: string | null = null) => ({ username, role, site, gate, unit, demo: 1 });
    expect(rows).toEqual([
      row('admin', 'SYSTEM_ADMIN', 'MGT'),
      row('auditor', 'AUDITOR', 'MGT'),
      row('gm.a1204', 'HOST', 'GMR', null, 'A-1204'),
      row('gm.a1204b', 'HOST', 'GMR', null, 'A-1204'),
      row('gm.b0703', 'HOST', 'GMR', null, 'B-0703'),
      row('gm.guard', 'GUARD', 'GMR', 'GMR-MAIN'),
      row('gm.guard2', 'GUARD', 'GMR', 'GMR-VEHICLE'),
      row('gm.manager', 'LOCATION_ADMIN', 'GMR'),
      row('lv.guard', 'GUARD', 'LVV', 'LVV-MAIN'),
      row('lv.manager', 'LOCATION_ADMIN', 'LVV'),
      row('lv.v12', 'HOST', 'LVV', null, 'V-12'),
      row('mgmt.admin', 'HQ_ADMIN', 'MGT'),
      row('obp.host', 'HOST', 'OBP', null, 'B2-305'),
      row('obp.manager', 'LOCATION_ADMIN', 'OBP'),
      row('obp.reception', 'GUARD', 'OBP', 'OBP-RECEPTION'),
      row('pp.guard', 'GUARD', 'PPZ', 'PPZ-MAIN'),
      row('pp.manager', 'LOCATION_ADMIN', 'PPZ'),
    ]);
    expect(one(db, "SELECT display_name AS n FROM users WHERE username = 'gm.a1204'")).toEqual({ n: 'Ananya Mehta' });
    // Each host account belongs to its household or company.
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM users u WHERE u.role_code = 'HOST' AND NOT EXISTS (SELECT 1 FROM personnel p WHERE p.unit_id = u.unit_id AND p.full_name = u.display_name)").n,
    ).toBe(0);
  });

  it('places residents and employees in units at their own site, and site staff in teams', () => {
    const wrong = all(
      db,
      `SELECT p.id, p.person_type, un.unit_type, un.location_id, p.primary_location_id FROM personnel p LEFT JOIN units un ON un.id = p.unit_id
       WHERE (p.person_type = 'RESIDENT' AND (un.unit_type NOT IN ('FLAT','VILLA') OR un.id IS NULL))
          OR (p.person_type = 'EMPLOYEE' AND (un.unit_type NOT IN ('OFFICE','SHOP') OR un.id IS NULL))
          OR (p.person_type = 'SITE_STAFF' AND (p.unit_id IS NOT NULL OR p.department IS NULL))
          OR un.location_id <> p.primary_location_id
          OR un.status = 'VACANT'`,
    );
    expect(wrong).toEqual([]);
    expect(all<{ r: string }>(db, "SELECT DISTINCT relationship AS r FROM personnel WHERE person_type = 'RESIDENT' ORDER BY 1").map((x) => x.r)).toEqual(['Family member', 'Owner', 'Tenant']);
    expect(all(db, "SELECT DISTINCT relationship AS r FROM personnel WHERE person_type = 'EMPLOYEE'")).toEqual([{ r: 'Employee' }]);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM personnel WHERE person_type = 'SITE_STAFF'").n).toBeGreaterThan(20);
    // One to five residents per occupied home; three to 25 employees per office or shop.
    const per = (types: string) =>
      one<{ lo: number; hi: number }>(
        db,
        `SELECT MIN(k) AS lo, MAX(k) AS hi FROM (SELECT (SELECT COUNT(*) FROM personnel p WHERE p.unit_id = un.id) AS k FROM units un WHERE un.status = 'OCCUPIED' AND un.unit_type IN (${types}))`,
      );
    expect(per("'FLAT','VILLA'")).toEqual({ lo: 1, hi: 5 });
    const work = per("'OFFICE','SHOP'");
    expect(work.lo).toBeGreaterThanOrEqual(3);
    expect(work.hi).toBeLessThanOrEqual(25);
    // Most adults and employees carry an access card.
    const carded = one<{ f: number }>(db, "SELECT AVG(EXISTS (SELECT 1 FROM credentials c WHERE c.personnel_id = p.id)) AS f FROM personnel p WHERE p.person_type <> 'RESIDENT' OR p.relationship <> 'Family member'");
    expect(carded.f).toBeGreaterThan(0.9);
    expect(all(db, "SELECT full_name AS n, relationship AS r FROM personnel p JOIN units un ON un.id = p.unit_id WHERE un.code = 'A-1204' AND p.full_name = 'Ananya Mehta'")).toEqual([{ n: 'Ananya Mehta', r: 'Owner' }]);
  });

  it('has daily help, vendors and agencies serving units at their own site', () => {
    const help = one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM contractors c JOIN contractor_companies cc ON cc.id = c.company_id WHERE cc.name = 'Independent (Demo)'").n;
    expect(help).toBeGreaterThan(100);
    expect(help).toBeLessThan(140);
    const served = one<{ lo: number; hi: number }>(
      db,
      `SELECT MIN(k) AS lo, MAX(k) AS hi FROM (SELECT COUNT(*) AS k FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id
       JOIN contractor_companies cc ON cc.id = c.company_id WHERE cc.name = 'Independent (Demo)' GROUP BY cu.contractor_id)`,
    );
    expect(served).toEqual({ lo: 1, hi: 4 });
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id JOIN units un ON un.id = cu.unit_id WHERE un.location_id <> c.location_id').n).toBe(0);
    expect(
      all(db, "SELECT c.full_name AS name, c.purpose FROM contractors c JOIN contractor_units cu ON cu.contractor_id = c.id JOIN units un ON un.id = cu.unit_id WHERE un.code = 'A-1204' AND c.full_name = 'Sunita Devi'"),
    ).toEqual([{ name: 'Sunita Devi', purpose: 'Cook' }]);
    const companies = all<{ name: string }>(db, 'SELECT name FROM contractor_companies').map((c) => c.name);
    expect(companies).toEqual(expect.arrayContaining(['Independent (Demo)', 'BrightClean Facility Services (Demo)', 'SafeHands Pest Control (Demo)', 'QuickFix Plumbing (Demo)']));
    expect(companies.every((n) => n.endsWith('(Demo)'))).toBe(true);
  });

  it('links vehicles, visits and deliveries to units at the same site', () => {
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM vehicles v JOIN units un ON un.id = v.unit_id WHERE un.location_id <> v.registered_location_id').n).toBe(0);
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM vehicles WHERE unit_id IS NOT NULL AND parking_slot IS NOT NULL').n).toBeGreaterThan(100);
    expect(all<{ c: string }>(db, 'SELECT DISTINCT category AS c FROM vehicles ORDER BY 1').map((x) => x.c)).toEqual(
      expect.arrayContaining(['CAR', 'TWO_WHEELER', 'DELIVERY_VEHICLE', 'GOODS_VEHICLE', 'SITE_VEHICLE']),
    );
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM vehicles WHERE display_registration NOT LIKE 'DM %'").n).toBe(0);

    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM visits v LEFT JOIN units un ON un.id = v.host_unit_id WHERE un.id IS NULL OR un.location_id <> v.location_id').n).toBe(0);
    expect(all<{ m: string }>(db, 'SELECT DISTINCT approval_method AS m FROM visits WHERE approval_method IS NOT NULL ORDER BY 1').map((x) => x.m)).toEqual(['AUTO_HOST_INVITE', 'HOST', 'INTERCOM', 'STAFF']);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM visits WHERE approval_method = 'INTERCOM' AND status IN ('APPROVED','INSIDE','EXITED') AND intercom_confirmed_by IS NULL").n).toBe(0);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM visits WHERE source = 'WALK_IN' AND status = 'HOST_NOTIFIED'").n).toBeGreaterThan(0);

    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM deliveries d LEFT JOIN units un ON un.id = d.recipient_unit_id WHERE un.id IS NULL OR un.location_id <> d.location_id').n).toBe(0);
    const d = one<{ held: number; collected: number; waiting: number }>(
      db,
      "SELECT SUM(held_at_gate) AS held, SUM(collected_at IS NOT NULL) AS collected, SUM(held_at_gate = 1 AND collected_at IS NULL) AS waiting FROM deliveries",
    );
    expect(d.held).toBeGreaterThan(10);
    expect(d.collected).toBeGreaterThan(5);
    expect(d.waiting).toBeGreaterThan(0);
    expect(all<{ c: string }>(db, 'SELECT DISTINCT company AS c FROM deliveries ORDER BY 1').map((x) => x.c)).toEqual(
      expect.arrayContaining(['FoodDash (Demo)', 'ParcelGo (Demo)', 'QuickBasket (Demo)', 'SwiftShip (Demo)']),
    );
    const reasons = all<{ r: string }>(db, 'SELECT reason AS r FROM temporary_access').map((x) => x.r).join(' | ');
    expect(reasons).toMatch(/movers/i);
    expect(reasons).toMatch(/interior/i);
    expect(reasons).toMatch(/long-stay/i);
  });

  it('back-fills a week of movement with everyday patterns', () => {
    const localHour = "CAST(strftime('%H', e.recorded_at, '+5 hours', '+30 minutes') AS INTEGER)";
    const share = (sql: string) => one<{ f: number; n: number }>(db, sql);
    // Residents leave in the morning and come home in the evening.
    const residentsOut = share(
      `SELECT AVG(${localHour} BETWEEN 7 AND 10) AS f, COUNT(*) AS n FROM movement_events e JOIN personnel p ON p.id = e.subject_id
       WHERE e.subject_type = 'PERSONNEL' AND p.person_type = 'RESIDENT' AND e.event_type = 'EXIT'`,
    );
    expect(residentsOut.n).toBeGreaterThan(500);
    expect(residentsOut.f).toBeGreaterThan(0.7);
    // Office employees work roughly nine to six.
    const officeIn = share(
      `SELECT AVG(${localHour} BETWEEN 8 AND 10) AS f, COUNT(*) AS n FROM movement_events e JOIN personnel p ON p.id = e.subject_id JOIN units un ON un.id = p.unit_id
       WHERE e.subject_type = 'PERSONNEL' AND un.unit_type = 'OFFICE' AND e.event_type = 'ENTRY'`,
    );
    expect(officeIn.f).toBeGreaterThan(0.9);
    // Daily help mostly arrive in the morning.
    const helpIn = share(
      `SELECT AVG(${localHour} < 12) AS f, COUNT(*) AS n FROM movement_events e JOIN contractors c ON c.id = e.subject_id JOIN contractor_companies cc ON cc.id = c.company_id
       WHERE e.subject_type = 'CONTRACTOR' AND cc.name = 'Independent (Demo)' AND e.event_type = 'ENTRY'`,
    );
    expect(helpIn.f).toBeGreaterThan(0.6);
    const span = one<{ first: string; last: string }>(db, 'SELECT MIN(recorded_at) AS first, MAX(recorded_at) AS last FROM movement_events');
    expect(Date.parse(T0) - Date.parse(span.first)).toBeGreaterThan(6 * 86_400_000);
    expect(span.last <= T0).toBe(true);
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM alerts').n).toBeGreaterThanOrEqual(5);
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM admin_exceptions').n).toBeGreaterThan(0);
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM handovers').n).toBe(1);
  });

  it('generates no phone numbers', () => {
    for (const [table, column] of [
      ['visitors', 'phone'],
      ['contractors', 'phone'],
      ['contractor_companies', 'contact_phone'],
      ['deliveries', 'courier_phone'],
      ['temporary_access', 'holder_phone'],
    ]) {
      expect(one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} IS NOT NULL`).n, `${table}.${column}`).toBe(0);
    }
  });

  it('contains no words of the former Army edition in any text', () => {
    // The check itself: prose is caught, internal codes are not.
    expect(bannedIn('Visit approved by the Army establishment')).toBe(true);
    expect(bannedIn('Senior rank')).toBe(true);
    expect(bannedIn('Site personnel on duty')).toBe(true);
    expect(bannedIn('INACTIVE_PERSONNEL ESTABLISHMENT personnel.view {"holderType":"PERSONNEL"}')).toBe(false);
    expect(bannedIn('personnel')).toBe(false); // the entity type, exactly

    const tables = all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
    expect(tables.length).toBeGreaterThan(30);
    const found: string[] = [];
    let scanned = 0;
    for (const table of tables) {
      for (const row of db.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[]) {
        for (const [column, value] of Object.entries(row)) {
          if (typeof value !== 'string') continue;
          scanned++;
          if (bannedIn(value)) found.push(`${table}.${column}: ${value}`);
        }
      }
    }
    expect(scanned).toBeGreaterThan(50_000);
    expect(found).toEqual([]);
  });
});
