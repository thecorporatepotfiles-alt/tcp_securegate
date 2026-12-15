import { z } from 'zod';
import type { DB } from '../db/connection.js';
import type { Actor, Ctx } from '../auth/context.js';
import { assertInScope, can, inScope, requirePerm, scopeIds, sqlIn } from '../auth/context.js';
import { clock } from '../clock.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { likeParam, listQuery, orderBy, parse, parsePatch, zOptText, zText, type Page } from '../lib/http.js';
import { audit } from './audit.js';
import { UNIT_STATUSES, UNIT_TYPES, UNIT_TYPE_LABEL, type UnitType } from '../../../shared/constants.js';

// ---------------------------------------------------------------------------
// Units (flats, villas, offices, shops) and their host accounts
// ---------------------------------------------------------------------------

export interface UnitRow {
  id: number;
  organization_id: number;
  location_id: number;
  block: string;
  floor: number | null;
  number: string;
  code: string;
  unit_type: UnitType;
  occupant_name: string | null;
  status: 'OCCUPIED' | 'VACANT';
}

export function getUnitRow(db: DB, orgId: number, id: number): UnitRow | undefined {
  return db.prepare('SELECT * FROM units WHERE id = ? AND organization_id = ?').get(id, orgId) as UnitRow | undefined;
}

/**
 * A unit chosen by site staff for a record at a site. One message whether the
 * unit is unknown or belongs to another site, so other sites' units are not disclosed.
 */
export function unitAtLocation(db: DB, orgId: number, unitId: number, locationId: number): UnitRow {
  const u = getUnitRow(db, orgId, unitId);
  if (!u || u.location_id !== locationId) throw badRequest('The unit must be a unit at the selected site.');
  return u;
}

/** Sites with a site type keep visits and deliveries by unit; the management office and pre-unit sites do not. */
export function siteUsesUnits(db: DB, locationId: number): boolean {
  const l = db.prepare('SELECT site_type FROM locations WHERE id = ?').get(locationId) as { site_type: string | null } | undefined;
  return !!l?.site_type;
}

/** "Flat A-1204, Tower A": the default destination for a visit or delivery to a unit. */
export function unitDestination(u: Pick<UnitRow, 'unit_type' | 'code' | 'block'>): string {
  return u.unit_type === 'VILLA' || u.unit_type === 'SHOP' ? `${UNIT_TYPE_LABEL[u.unit_type]} ${u.code}` : `${UNIT_TYPE_LABEL[u.unit_type]} ${u.code}, ${u.block}`;
}

/** Active accounts that act for a unit (its hosts), oldest first. */
export function unitHostIds(db: DB, unitId: number | null | undefined): number[] {
  if (!unitId) return [];
  return (db.prepare('SELECT id FROM users WHERE unit_id = ? AND is_active = 1 ORDER BY id').all(unitId) as { id: number }[]).map((r) => r.id);
}

export function unitHosts(db: DB, unitId: number): { userId: number; name: string }[] {
  return db.prepare('SELECT id AS userId, display_name AS name FROM users WHERE unit_id = ? AND is_active = 1 ORDER BY display_name').all(unitId) as {
    userId: number;
    name: string;
  }[];
}

/** Hosts of every unit a daily help, vendor or contractor serves. */
export function contractorUnitHostIds(db: DB, contractorId: number): number[] {
  return (db
    .prepare('SELECT DISTINCT u.id FROM contractor_units cu JOIN users u ON u.unit_id = cu.unit_id AND u.is_active = 1 WHERE cu.contractor_id = ? ORDER BY u.id')
    .all(contractorId) as { id: number }[]).map((r) => r.id);
}

/**
 * True when the actor is limited to its own unit for a kind of record: a host
 * account without the site-wide permission. Such actors see only records of
 * users.unit_id (and pre-unit records they are named on).
 */
export function unitBound(actor: Actor, ...siteWide: Parameters<typeof can>[1][]): boolean {
  return actor.kind === 'user' && !siteWide.some((p) => can(actor, p));
}

/** A unit the actor may read (staff: a unit at one of their sites). Out of scope reads as not found. */
export function assertUnitInScope(ctx: Ctx, unitId: number): UnitRow {
  const u = getUnitRow(ctx.db, ctx.actor.orgId, unitId);
  if (!u || !inScope(ctx.actor, u.location_id)) throw notFound('Unit');
  return u;
}

// ---------------------------------------------------------------------------
// List, blocks, detail
// ---------------------------------------------------------------------------

const UNIT_SELECT = `SELECT un.id, un.code, un.block, un.floor, un.number, un.unit_type AS unitType, un.occupant_name AS occupantName, un.status,
    un.location_id AS locationId, l.name AS locationName, l.site_type AS siteType, un.parking_slots AS parkingSlots, un.notes,
    (SELECT COUNT(*) FROM personnel p WHERE p.unit_id = un.id AND p.status = 'ACTIVE') AS peopleCount,
    (SELECT COUNT(*) FROM users u WHERE u.unit_id = un.id AND u.is_active = 1) AS hostCount,
    (SELECT COUNT(*) FROM vehicles v WHERE v.unit_id = un.id) AS vehicleCount,
    (SELECT COUNT(*) FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id WHERE cu.unit_id = un.id AND c.status = 'ACTIVE') AS staffCount,
    un.created_at AS createdAt, un.updated_at AS updatedAt
  FROM units un JOIN locations l ON l.id = un.location_id`;

const unitListQuery = listQuery.extend({
  block: z.string().trim().max(60).optional(),
  unitType: z.enum(UNIT_TYPES).optional(),
  status: z.enum(UNIT_STATUSES).optional(),
});

/** Code or occupant match; "1204" and "a1204" find A-1204. */
function unitSearch(q: string): { sql: string; params: unknown[] } {
  const like = likeParam(q);
  const compact = likeParam(q.replace(/[\s-]/g, ''));
  return {
    sql: "(un.code LIKE ? ESCAPE '\\' OR replace(un.code, '-', '') LIKE ? ESCAPE '\\' OR un.occupant_name LIKE ? ESCAPE '\\')",
    params: [like, compact, like],
  };
}

export function listUnits(ctx: Ctx, raw: unknown): Page<Record<string, unknown>> {
  requirePerm(ctx.actor, 'units.view');
  const q = parse(unitListQuery, raw);
  const scope = sqlIn('un.location_id', scopeIds(ctx.actor, q.locationId));
  const where = [scope.sql, 'un.organization_id = ?'];
  const params: unknown[] = [...scope.params, ctx.actor.orgId];
  if (q.block) {
    where.push('un.block = ?');
    params.push(q.block);
  }
  if (q.unitType) {
    where.push('un.unit_type = ?');
    params.push(q.unitType);
  }
  if (q.status) {
    where.push('un.status = ?');
    params.push(q.status);
  }
  if (q.q) {
    const s = unitSearch(q.q);
    where.push(s.sql);
    params.push(...s.params);
  }
  const whereSql = where.join(' AND ');
  const order = orderBy(
    q.sort,
    q.dir,
    { code: 'un.code', occupant: 'un.occupant_name', block: 'un.block', status: 'un.status', unitType: 'un.unit_type', location: 'l.name' },
    'l.name, un.code',
  );
  const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM units un WHERE ${whereSql}`).get(...params) as { n: number }).n;
  const items = ctx.db
    .prepare(`${UNIT_SELECT} WHERE ${whereSql} ORDER BY ${order}, un.id LIMIT ? OFFSET ?`)
    .all(...params, q.pageSize, (q.page - 1) * q.pageSize) as Record<string, unknown>[];
  return { items, total, page: q.page, pageSize: q.pageSize };
}

export function listBlocks(ctx: Ctx, raw: unknown) {
  requirePerm(ctx.actor, 'units.view');
  const q = parse(z.object({ locationId: z.coerce.number().int().positive().optional() }), raw);
  const scope = sqlIn('un.location_id', scopeIds(ctx.actor, q.locationId));
  return ctx.db
    .prepare(
      `SELECT un.block, COUNT(*) AS units, un.location_id AS locationId FROM units un
       WHERE un.organization_id = ? AND ${scope.sql} GROUP BY un.location_id, un.block ORDER BY un.location_id, un.block`,
    )
    .all(ctx.actor.orgId, ...scope.params);
}

/**
 * Unit detail. Staff with units.view see units at their sites; a host sees
 * only its own unit (any other unit, here or elsewhere, is "not found").
 */
export function getUnit(ctx: Ctx, id: number) {
  const own = ctx.actor.unitId === id;
  if (!own) requirePerm(ctx.actor, 'units.view');
  const row = assertUnitInScope(ctx, id);
  if (!own && !can(ctx.actor, 'units.view')) throw notFound('Unit');
  const db = ctx.db;
  const unit = db.prepare(`${UNIT_SELECT} WHERE un.id = ?`).get(row.id) as Record<string, unknown>;
  const people = db
    .prepare(
      `SELECT p.id, p.full_name AS name, p.person_type AS personType, p.relationship, p.member_code AS memberCode, p.status, pr.state AS presenceState
       FROM personnel p LEFT JOIN presence pr ON pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id
       WHERE p.unit_id = ? ORDER BY p.status, CASE p.relationship WHEN 'Owner' THEN 0 WHEN 'Tenant' THEN 1 ELSE 2 END, p.full_name`,
    )
    .all(id);
  const vehicles = db
    .prepare(
      `SELECT v.id, v.display_registration AS registration, v.category, v.make_model AS makeModel, v.colour, v.parking_slot AS parkingSlot,
              v.authorization_status AS authorizationStatus, pr.state AS presenceState
       FROM vehicles v LEFT JOIN presence pr ON pr.subject_type = 'VEHICLE' AND pr.subject_id = v.id WHERE v.unit_id = ? ORDER BY v.display_registration`,
    )
    .all(id);
  const staff = db
    .prepare(
      `SELECT c.id, c.reference, c.full_name AS name, c.category, c.purpose AS role, cc.name AS companyName, c.status,
              c.window_start AS windowStart, c.window_end AS windowEnd, c.allowed_days AS allowedDays, c.valid_until AS validUntil, pr.state AS presenceState
       FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id JOIN contractor_companies cc ON cc.id = c.company_id
       LEFT JOIN presence pr ON pr.subject_type = 'CONTRACTOR' AND pr.subject_id = c.id
       WHERE cu.unit_id = ? ORDER BY c.status, c.full_name`,
    )
    .all(id);
  const recentVisits = db
    .prepare(
      `SELECT v.id, v.reference, vr.full_name AS visitorName, v.status, v.source, v.visit_date AS visitDate, v.expected_arrival AS expectedArrival,
              v.approval_method AS approvalMethod
       FROM visits v JOIN visitors vr ON vr.id = v.visitor_id WHERE v.host_unit_id = ? ORDER BY v.expected_arrival DESC, v.id DESC LIMIT 10`,
    )
    .all(id);
  const recentDeliveries = db
    .prepare(
      `SELECT d.id, d.reference, d.company, d.category, d.status, d.arrived_at AS arrivedAt, d.held_at_gate AS heldAtGate, d.collected_at AS collectedAt
       FROM deliveries d WHERE d.recipient_unit_id = ? ORDER BY COALESCE(d.arrived_at, d.expected_at, d.created_at) DESC, d.id DESC LIMIT 10`,
    )
    .all(id);
  return {
    ...unit,
    people,
    hosts: unitHosts(db, id),
    vehicles,
    staff,
    recentVisits,
    recentDeliveries,
    canManage: can(ctx.actor, 'units.manage'),
  };
}

// ---------------------------------------------------------------------------
// Create & update
// ---------------------------------------------------------------------------

const unitSchema = z.object({
  locationId: z.coerce.number().int().positive(),
  block: zText(60),
  floor: z.coerce.number().int().min(-5).max(300).optional().nullable(),
  number: zText(20),
  code: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9][A-Za-z0-9 /-]*$/, 'Letters, digits, spaces, - and / only'),
  unitType: z.enum(UNIT_TYPES),
  occupantName: zOptText(120),
  status: z.enum(UNIT_STATUSES).default('OCCUPIED'),
  parkingSlots: zOptText(200),
  notes: zOptText(500),
});

function assertUniqueCode(db: DB, locationId: number, code: string, exceptId?: number) {
  const dup = db.prepare('SELECT id FROM units WHERE location_id = ? AND code = ?').get(locationId, code) as { id: number } | undefined;
  if (dup && dup.id !== exceptId) throw conflict(`Unit ${code} already exists at this site.`, 'DUPLICATE_UNIT_CODE');
}

export function createUnit(ctx: Ctx, body: unknown) {
  requirePerm(ctx.actor, 'units.manage');
  const input = parse(unitSchema, body);
  assertInScope(ctx.actor, input.locationId, 'Site');
  const loc = ctx.db.prepare('SELECT kind FROM locations WHERE id = ? AND organization_id = ?').get(input.locationId, ctx.actor.orgId) as { kind: string } | undefined;
  if (!loc) throw notFound('Site');
  if (loc.kind !== 'LOCATION') throw badRequest('Units belong to a site, not to the management office.');
  const code = input.code.toUpperCase();
  return ctx.db.transaction(() => {
    assertUniqueCode(ctx.db, input.locationId, code);
    const now = clock.nowIso();
    const info = ctx.db
      .prepare(
        `INSERT INTO units (organization_id, location_id, block, floor, number, code, unit_type, occupant_name, status, parking_slots, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(ctx.actor.orgId, input.locationId, input.block, input.floor ?? null, input.number, code, input.unitType, input.occupantName, input.status, input.parkingSlots, input.notes, ctx.actor.userId, now, now);
    const id = Number(info.lastInsertRowid);
    audit(ctx, { action: 'unit.create', entityType: 'unit', entityId: id, entityRef: code, locationId: input.locationId, metadata: { unitType: input.unitType, status: input.status } });
    return getUnit(ctx, id);
  })();
}

export function updateUnit(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'units.manage');
  // A unit stays at its site: its people, hosts and history are linked to it.
  const input = parsePatch(unitSchema.omit({ locationId: true }).partial(), body);
  return ctx.db.transaction(() => {
    const u = assertUnitInScope(ctx, id);
    const code = input.code ? input.code.toUpperCase() : undefined;
    if (code && code !== u.code) assertUniqueCode(ctx.db, u.location_id, code, id);
    const map: Record<string, unknown> = {
      block: input.block,
      floor: input.floor,
      number: input.number,
      code,
      unit_type: input.unitType,
      occupant_name: input.occupantName,
      status: input.status,
      parking_slots: input.parkingSlots,
      notes: input.notes,
    };
    const set = Object.entries(map).filter(([, v]) => v !== undefined);
    if (set.length) ctx.db.prepare(`UPDATE units SET ${set.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...set.map(([, v]) => v), clock.nowIso(), id);
    audit(ctx, { action: 'unit.update', entityType: 'unit', entityId: id, entityRef: code ?? u.code, locationId: u.location_id, metadata: { changed: set.map(([k]) => k) } });
    return getUnit(ctx, id);
  })();
}

// ---------------------------------------------------------------------------
// Lookup (gate and site staff)
// ---------------------------------------------------------------------------

const lookupQuery = z.object({ locationId: z.coerce.number().int().positive().optional(), q: z.string().trim().max(60).optional() });

/** Up to 15 units by code or occupant, with their host accounts, for walk-ins and deliveries. */
export function lookupUnits(ctx: Ctx, raw: unknown) {
  requirePerm(ctx.actor, 'units.view');
  const q = parse(lookupQuery, raw);
  const scope = sqlIn('un.location_id', scopeIds(ctx.actor, q.locationId));
  const where = [scope.sql, 'un.organization_id = ?'];
  const params: unknown[] = [...scope.params, ctx.actor.orgId];
  let rank = '0';
  const rankParams: unknown[] = [];
  if (q.q) {
    const s = unitSearch(q.q);
    where.push(s.sql);
    params.push(...s.params);
    // Exact code first, then codes starting with the text, then the rest.
    rank = "CASE WHEN un.code = ? THEN 0 WHEN un.code LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END";
    rankParams.push(q.q.toUpperCase(), `${likeParam(q.q).slice(1)}`);
  }
  const rows = ctx.db
    .prepare(
      `SELECT un.id, un.code, un.block, un.unit_type AS unitType, un.occupant_name AS occupantName, un.status, un.location_id AS locationId,
              (SELECT COUNT(*) FROM users u WHERE u.unit_id = un.id AND u.is_active = 1) AS hostCount
       FROM units un WHERE ${where.join(' AND ')} ORDER BY ${rank}, un.code LIMIT 15`,
    )
    .all(...params, ...rankParams) as (Record<string, unknown> & { id: number })[];
  if (!rows.length) return [];
  const hosts = ctx.db
    .prepare(`SELECT u.unit_id AS unitId, u.id AS userId, u.display_name AS name FROM users u WHERE u.is_active = 1 AND u.unit_id IN (${rows.map(() => '?').join(',')}) ORDER BY u.display_name`)
    .all(...rows.map((r) => r.id)) as { unitId: number; userId: number; name: string }[];
  return rows.map((r) => ({ ...r, hosts: hosts.filter((h) => h.unitId === r.id).map(({ userId, name }) => ({ userId, name })) }));
}
