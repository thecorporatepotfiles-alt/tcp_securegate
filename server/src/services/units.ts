import { z } from 'zod';
import type { DB } from '../db/connection.js';
import type { Actor, Ctx } from '../auth/context.js';
import { assertInScope, can, inScope, requirePerm, scopeIds, sqlIn } from '../auth/context.js';
import { clock } from '../clock.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { likeParam, listQuery, orderBy, parse, parsePatch, zOptText, zText, type Page } from '../lib/http.js';
import { addDays, dateRangeToUtc, localDate } from '../lib/time.js';
import { audit } from './audit.js';
import { getSettings } from './settings.js';
import { subjectNameSql } from './subjects.js';
import { decisionRouteSql } from './visitStatus.js';
import { UNIT_STATUSES, UNIT_TYPES, UNIT_TYPE_LABEL, VISIT_AWAITING_AUTHORIZATION, type Permission, type UnitType } from '../../../shared/constants.js';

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

/** True when the actor is a host account acting for this unit. */
export function actsForUnit(actor: Actor, unitId: number | null | undefined): boolean {
  return actor.unitId != null && unitId != null && actor.unitId === unitId;
}

/**
 * Rows an actor without a site-wide view may read. A host account sees its own
 * unit's records (and records from before units that name it); an account
 * without a unit sees only records that name it. Mirrored by ownsRecord().
 */
export function ownRecordsSql(actor: Actor, unitCol: string, userCols: string[]): { sql: string; params: unknown[] } {
  const named = `(${userCols.map((c) => `${c} = ?`).join(' OR ')})`;
  const namedParams = userCols.map(() => actor.userId);
  if (!actor.unitId) return { sql: named, params: namedParams };
  return { sql: `(${unitCol} = ? OR (${unitCol} IS NULL AND ${named}))`, params: [actor.unitId, ...namedParams] };
}

export function ownsRecord(actor: Actor, unitId: number | null | undefined, userIds: (number | null | undefined)[]): boolean {
  const named = actor.userId != null && userIds.includes(actor.userId);
  if (!actor.unitId) return named;
  return unitId != null ? unitId === actor.unitId : named;
}

/**
 * The account a visit is addressed to when its unit has no host account: the
 * site office (a site manager at the site), so the record always has an owner.
 */
export function siteOfficeUserId(db: DB, orgId: number, locationId: number): number | null {
  const row = db
    .prepare(
      `SELECT u.id FROM users u JOIN user_locations ul ON ul.user_id = u.id AND ul.location_id = ?
       WHERE u.organization_id = ? AND u.is_active = 1 AND u.role_code = 'LOCATION_ADMIN' ORDER BY u.id LIMIT 1`,
    )
    .get(locationId, orgId) as { id: number } | undefined;
  return row?.id ?? null;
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
 * Each section needs its own view permission (or being the unit's host), so a
 * guard — who has units.view for gate lookups — gets the unit, its hosts and
 * counts, not who lives there, who is inside or the unit's history; hidden
 * sections are null and presenceState is null without presence.view.
 */
export function getUnit(ctx: Ctx, id: number) {
  const { actor, db } = ctx;
  // Another unit is "not found" for a host, so the API never confirms that it exists.
  if (actor.unitId !== id && !can(actor, 'units.view')) throw notFound('Unit');
  const row = assertUnitInScope(ctx, id);
  const own = actsForUnit(actor, id);
  const sees = (perm: Permission) => own || can(actor, perm);
  // Presence is "who is home": site-wide presence holders, or the unit itself.
  const presence = (alias: string) => (sees('presence.view') ? `${alias}.state` : 'NULL');
  const unit = db.prepare(`${UNIT_SELECT} WHERE un.id = ?`).get(row.id) as Record<string, unknown>;
  const people = sees('personnel.view')
    ? db
        .prepare(
          `SELECT p.id, p.full_name AS name, p.person_type AS personType, p.relationship, p.member_code AS memberCode, p.status, ${presence('pr')} AS presenceState
           FROM personnel p LEFT JOIN presence pr ON pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id
           WHERE p.unit_id = ? ORDER BY p.status, CASE p.relationship WHEN 'Owner' THEN 0 WHEN 'Tenant' THEN 1 ELSE 2 END, p.full_name`,
        )
        .all(id)
    : null;
  const vehicles = sees('vehicles.view')
    ? db
        .prepare(
          `SELECT v.id, v.display_registration AS registration, v.category, v.make_model AS makeModel, v.colour, v.parking_slot AS parkingSlot,
                  v.authorization_status AS authorizationStatus, ${presence('pr')} AS presenceState
           FROM vehicles v LEFT JOIN presence pr ON pr.subject_type = 'VEHICLE' AND pr.subject_id = v.id WHERE v.unit_id = ? ORDER BY v.display_registration`,
        )
        .all(id)
    : null;
  const staff = sees('contractors.view')
    ? db
        .prepare(
          `SELECT c.id, c.reference, c.full_name AS name, c.category, c.purpose AS role, cc.name AS companyName, c.status,
                  c.window_start AS windowStart, c.window_end AS windowEnd, c.allowed_days AS allowedDays, c.valid_until AS validUntil, ${presence('pr')} AS presenceState
           FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id JOIN contractor_companies cc ON cc.id = c.company_id
           LEFT JOIN presence pr ON pr.subject_type = 'CONTRACTOR' AND pr.subject_id = c.id
           WHERE cu.unit_id = ? ORDER BY c.status, c.full_name`,
        )
        .all(id)
    : null;
  const recentVisits = sees('visitors.view_all')
    ? db
        .prepare(
          `SELECT v.id, v.reference, vr.full_name AS visitorName, v.status, v.source, v.visit_date AS visitDate, v.expected_arrival AS expectedArrival,
                  v.approval_method AS approvalMethod
           FROM visits v JOIN visitors vr ON vr.id = v.visitor_id WHERE v.host_unit_id = ? ORDER BY v.expected_arrival DESC, v.id DESC LIMIT 10`,
        )
        .all(id)
    : null;
  const recentDeliveries = sees('deliveries.view')
    ? db
        .prepare(
          `SELECT d.id, d.reference, d.company, d.category, d.status, d.arrived_at AS arrivedAt, d.held_at_gate AS heldAtGate, d.collected_at AS collectedAt
           FROM deliveries d WHERE d.recipient_unit_id = ? ORDER BY COALESCE(d.arrived_at, d.expected_at, d.created_at) DESC, d.id DESC LIMIT 10`,
        )
        .all(id)
    : null;
  return {
    ...unit,
    people,
    hosts: unitHosts(db, id),
    vehicles,
    staff,
    recentVisits,
    recentDeliveries,
    canManage: can(actor, 'units.manage'),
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
  let priority = '0';
  const priorityParams: unknown[] = [];
  if (q.q) {
    const s = unitSearch(q.q);
    where.push(s.sql);
    params.push(...s.params);
    // Exact code first, then codes starting with the text, then the rest.
    priority = "CASE WHEN un.code = ? THEN 0 WHEN un.code LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END";
    priorityParams.push(q.q.toUpperCase(), likeParam(q.q).slice(1));
  }
  const rows = ctx.db
    .prepare(
      `SELECT un.id, un.code, un.block, un.unit_type AS unitType, un.occupant_name AS occupantName, un.status, un.location_id AS locationId,
              (SELECT COUNT(*) FROM users u WHERE u.unit_id = un.id AND u.is_active = 1) AS hostCount
       FROM units un WHERE ${where.join(' AND ')} ORDER BY ${priority}, un.code LIMIT 15`,
    )
    .all(...params, ...priorityParams) as (Record<string, unknown> & { id: number })[];
  if (!rows.length) return [];
  const hosts = ctx.db
    .prepare(`SELECT u.unit_id AS unitId, u.id AS userId, u.display_name AS name FROM users u WHERE u.is_active = 1 AND u.unit_id IN (${rows.map(() => '?').join(',')}) ORDER BY u.display_name`)
    .all(...rows.map((r) => r.id)) as { unitId: number; userId: number; name: string }[];
  return rows.map((r) => ({ ...r, hosts: hosts.filter((h) => h.unitId === r.id).map(({ userId, name }) => ({ userId, name })) }));
}

// ---------------------------------------------------------------------------
// My home: everything a host account needs for its own unit, in one call
// ---------------------------------------------------------------------------

const VALID_EVENT = 'NOT EXISTS (SELECT 1 FROM event_corrections c WHERE c.voided_event_id = e.id)';

/**
 * Today's attendance of staff & vendors, derived from their recorded movement
 * (voided events excluded): first entry, last exit and whether they are inside.
 */
export function attendanceToday(ctx: Ctx, contractorIds: number[]): Map<number, { firstEntryAt: string | null; lastExitAt: string | null; inside: boolean }> {
  const out = new Map<number, { firstEntryAt: string | null; lastExitAt: string | null; inside: boolean }>();
  if (!contractorIds.length) return out;
  const today = localDate(clock.now(), ctx.config.timezone);
  const [start, end] = dateRangeToUtc(today, today, ctx.config.timezone);
  const ids = sqlIn('e.subject_id', contractorIds);
  const rows = ctx.db
    .prepare(
      `SELECT e.subject_id AS id, MIN(CASE WHEN e.event_type = 'ENTRY' THEN e.recorded_at END) AS firstEntryAt,
              MAX(CASE WHEN e.event_type = 'EXIT' THEN e.recorded_at END) AS lastExitAt
       FROM movement_events e WHERE e.subject_type = 'CONTRACTOR' AND ${ids.sql} AND e.recorded_at >= ? AND e.recorded_at < ? AND ${VALID_EVENT}
       GROUP BY e.subject_id`,
    )
    .all(...ids.params, start, end) as { id: number; firstEntryAt: string | null; lastExitAt: string | null }[];
  const inside = new Set(
    (ctx.db
      .prepare(`SELECT subject_id AS id FROM presence WHERE subject_type = 'CONTRACTOR' AND state = 'INSIDE' AND ${sqlIn('subject_id', contractorIds).sql}`)
      .all(...contractorIds) as { id: number }[]).map((r) => r.id),
  );
  for (const id of contractorIds) {
    const r = rows.find((x) => x.id === id);
    out.set(id, { firstEntryAt: r?.firstEntryAt ?? null, lastExitAt: r?.lastExitAt ?? null, inside: inside.has(id) });
  }
  return out;
}

/** GET /api/me/home — the actor's own unit (users.unit_id). Accounts without a unit have no home. */
export function myHome(ctx: Ctx) {
  const { db, actor } = ctx;
  const unitId = actor.unitId;
  if (!unitId) throw notFound('Home unit');
  const unit = db
    .prepare(
      `SELECT un.id, un.code, un.block, un.floor, un.unit_type AS unitType, un.occupant_name AS occupantName, un.status,
              un.location_id AS locationId, l.name AS locationName, l.site_type AS siteType, un.parking_slots AS parkingSlots
       FROM units un JOIN locations l ON l.id = un.location_id WHERE un.id = ? AND un.organization_id = ?`,
    )
    .get(unitId, actor.orgId) as (Record<string, unknown> & { locationId: number }) | undefined;
  if (!unit || !inScope(actor, unit.locationId)) throw notFound('Home unit');
  const settings = getSettings(db, actor.orgId);
  const tz = ctx.config.timezone;
  const today = localDate(clock.now(), tz);
  const awaiting = VISIT_AWAITING_AUTHORIZATION.map((s) => `'${s}'`).join(',');
  const visitCols = `v.id, v.reference, v.status, v.source, vr.full_name AS visitorName, vr.company AS visitorCompany, v.purpose,
      v.visit_date AS visitDate, v.expected_arrival AS expectedArrival, v.expected_departure AS expectedDeparture, v.arrived_at AS arrivedAt,
      v.entered_at AS enteredAt, h.display_name AS hostName, v.approval_method AS approvalMethod, ve.display_registration AS vehicleRegistration`;
  const visitFrom = `FROM visits v JOIN visitors vr ON vr.id = v.visitor_id JOIN users h ON h.id = v.host_user_id LEFT JOIN vehicles ve ON ve.id = v.vehicle_id`;

  // The unit decides when the assigned approver is one of its hosts (or this account).
  const pending = (db
    .prepare(
      `SELECT ${visitCols}, v.created_by AS createdById, cb.display_name AS createdByName,
              ${decisionRouteSql(settings['visit.allowSelfApproval'])} AS decisionRoute,
              CASE WHEN v.approving_officer_id = ? OR ao.unit_id = v.host_unit_id THEN 1 ELSE 0 END AS unitDecides
       ${visitFrom} JOIN users cb ON cb.id = v.created_by JOIN users ao ON ao.id = v.approving_officer_id
       WHERE v.host_unit_id = ? AND v.status IN (${awaiting}) ORDER BY v.expected_arrival LIMIT 50`,
    )
    .all(actor.userId, unitId) as (Record<string, unknown> & { createdById: number; unitDecides: number })[]).map(({ createdById, unitDecides, ...v }) => ({
    ...v,
    canDecide: unitDecides === 1 && can(actor, 'visitors.approve') && (settings['visit.allowSelfApproval'] || createdById !== actor.userId),
    canAcknowledge: v.status === 'HOST_NOTIFIED',
  }));
  const upcomingVisits = db
    .prepare(
      `SELECT ${visitCols}, EXISTS (SELECT 1 FROM visit_passes p WHERE p.visit_id = v.id AND p.status = 'ACTIVE') AS hasPass
       ${visitFrom} WHERE v.host_unit_id = ? AND v.status = 'APPROVED' AND v.visit_date >= ? AND v.visit_date <= ?
       ORDER BY v.expected_arrival LIMIT 50`,
    )
    .all(unitId, today, addDays(today, 7));
  const visitorsInside = db
    .prepare(`SELECT ${visitCols} ${visitFrom} WHERE v.host_unit_id = ? AND v.status IN ('INSIDE','OVERDUE') ORDER BY v.entered_at LIMIT 50`)
    .all(unitId);
  const deliveriesAtGate = db
    .prepare(
      `SELECT d.id, d.reference, d.status, d.category, d.company, d.courier_name AS courierName, d.description, d.item_count AS itemCount,
              d.arrived_at AS arrivedAt, d.received_at AS receivedAt, g.name AS gateName, d.held_at_gate AS heldAtGate, d.collected_at AS collectedAt
       FROM deliveries d LEFT JOIN gates g ON g.id = d.gate_id
       WHERE d.recipient_unit_id = ? AND (d.status IN ('ARRIVED','AWAITING_AUTHORIZATION')
             OR (d.held_at_gate = 1 AND d.collected_at IS NULL AND d.status IN ('RECEIVED','DEPARTED')))
       ORDER BY d.held_at_gate, COALESCE(d.arrived_at, d.created_at) DESC LIMIT 50`,
    )
    .all(unitId) as (Record<string, unknown> & { status: string; heldAtGate: number })[];
  const staff = db
    .prepare(
      `SELECT c.id AS contractorId, c.full_name AS name, c.purpose AS role, c.category, cc.name AS companyName, c.status,
              c.window_start AS windowStart, c.window_end AS windowEnd, c.allowed_days AS allowedDays, c.valid_until AS validUntil
       FROM contractor_units cu JOIN contractors c ON c.id = cu.contractor_id JOIN contractor_companies cc ON cc.id = c.company_id
       WHERE cu.unit_id = ? AND c.status = 'ACTIVE' ORDER BY c.full_name`,
    )
    .all(unitId) as (Record<string, unknown> & { contractorId: number })[];
  const attendance = attendanceToday(ctx, staff.map((s) => s.contractorId));
  const household = db
    .prepare(
      `SELECT p.id, p.full_name AS name, p.person_type AS personType, p.relationship, p.member_code AS memberCode, p.status,
              COALESCE(pr.state, 'OUTSIDE') AS presence
       FROM personnel p LEFT JOIN presence pr ON pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id
       WHERE p.unit_id = ? AND p.status = 'ACTIVE'
       ORDER BY CASE p.relationship WHEN 'Owner' THEN 0 WHEN 'Tenant' THEN 1 ELSE 2 END, p.full_name`,
    )
    .all(unitId);
  const vehicles = db
    .prepare(
      `SELECT v.id, v.display_registration AS registration, v.category, v.make_model AS makeModel, v.colour, v.parking_slot AS parkingSlot,
              v.authorization_status AS authorizationStatus, COALESCE(pr.state, 'OUTSIDE') AS presence
       FROM vehicles v LEFT JOIN presence pr ON pr.subject_type = 'VEHICLE' AND pr.subject_id = v.id WHERE v.unit_id = ? ORDER BY v.display_registration`,
    )
    .all(unitId);
  // Each branch walks the (subject_type, subject_id, id) index of one kind of subject linked to the unit.
  const branch = (type: string, ids: string) =>
    `SELECT * FROM (SELECT e.id FROM movement_events e WHERE e.subject_type = '${type}' AND e.subject_id IN (${ids}) ORDER BY e.id DESC LIMIT 20)`;
  const recentActivity = db
    .prepare(
      `SELECT e.id, e.reference, e.event_type AS eventType, e.subject_type AS subjectType, e.subject_id AS subjectId, e.category,
              ${subjectNameSql('e')} AS subjectName, g.name AS gateName, e.recorded_at AS recordedAt,
              CASE WHEN ${VALID_EVENT} THEN 0 ELSE 1 END AS voided
       FROM movement_events e JOIN gates g ON g.id = e.gate_id
       WHERE e.id IN (
         ${branch('PERSONNEL', 'SELECT id FROM personnel WHERE unit_id = ?')} UNION ALL
         ${branch('VISITOR', 'SELECT id FROM visits WHERE host_unit_id = ?')} UNION ALL
         ${branch('CONTRACTOR', 'SELECT contractor_id FROM contractor_units WHERE unit_id = ?')} UNION ALL
         ${branch('VEHICLE', 'SELECT id FROM vehicles WHERE unit_id = ?')} UNION ALL
         ${branch('DELIVERY', 'SELECT id FROM deliveries WHERE recipient_unit_id = ?')})
       ORDER BY e.id DESC LIMIT 20`,
    )
    .all(unitId, unitId, unitId, unitId, unitId);
  const allowHold = settings['delivery.allowHoldAtGate'];
  return {
    unit,
    hosts: unitHosts(db, unitId),
    options: { autoApproveHostInvites: settings['visit.autoApproveHostInvites'], allowHoldAtGate: allowHold },
    pendingApprovals: pending,
    deliveriesAtGate: deliveriesAtGate.map((d) => ({
      ...d,
      canDecide: ['ARRIVED', 'AWAITING_AUTHORIZATION'].includes(d.status) && can(actor, 'deliveries.acknowledge'),
      canHold: allowHold && ['ARRIVED', 'AWAITING_AUTHORIZATION'].includes(d.status) && can(actor, 'deliveries.acknowledge'),
      canCollect: d.heldAtGate === 1,
    })),
    upcomingVisits,
    visitorsInside,
    staffToday: staff.map((s) => ({ ...s, ...attendance.get(s.contractorId)! })),
    household,
    vehicles,
    recentActivity,
  };
}

/**
 * Movement subjects linked to a set of units: the people living or working
 * there, their visitors, the staff serving them, their vehicles and their
 * deliveries. `units` yields unit ids (a "?" or a subquery); its parameters
 * repeat once per branch (unitSubjectParams).
 */
export function unitSubjectSql(typeCol: string, idCol: string, units: string): string {
  return `((${typeCol} = 'PERSONNEL' AND ${idCol} IN (SELECT id FROM personnel WHERE unit_id IN (${units})))
    OR (${typeCol} = 'VISITOR' AND ${idCol} IN (SELECT id FROM visits WHERE host_unit_id IN (${units})))
    OR (${typeCol} = 'CONTRACTOR' AND ${idCol} IN (SELECT contractor_id FROM contractor_units WHERE unit_id IN (${units})))
    OR (${typeCol} = 'VEHICLE' AND ${idCol} IN (SELECT id FROM vehicles WHERE unit_id IN (${units})))
    OR (${typeCol} = 'DELIVERY' AND ${idCol} IN (SELECT id FROM deliveries WHERE recipient_unit_id IN (${units}))))`;
}

/**
 * The units of a block, as a subquery: matched at the caller's sites (only the
 * site asked for, when given). A block name used at more than one of those sites
 * needs locationId, so two sites' "Tower A" are never merged.
 */
export function blockUnitsSql(ctx: Ctx, block: string, locationId?: number): { sql: string; params: unknown[] } {
  const scope = sqlIn('location_id', scopeIds(ctx.actor, locationId));
  const sites = ctx.db
    .prepare(`SELECT DISTINCT location_id AS id FROM units WHERE organization_id = ? AND block = ? AND ${scope.sql}`)
    .all(ctx.actor.orgId, block, ...scope.params) as { id: number }[];
  if (sites.length > 1) throw badRequest(`locationId: ${block} is a block name at more than one site. Select the site.`);
  return { sql: 'SELECT id FROM units WHERE organization_id = ? AND location_id = ? AND block = ?', params: [ctx.actor.orgId, sites[0]?.id ?? null, block] };
}

/** The unit filter of a register or report: one unit, or every unit of a block (see blockUnitsSql). */
export function unitFilterSql(
  ctx: Ctx,
  typeCol: string,
  idCol: string,
  f: { unitId?: number; block?: string; locationId?: number },
): { sql: string; params: unknown[] } | null {
  if (f.unitId) return { sql: unitSubjectSql(typeCol, idCol, '?'), params: Array(5).fill(f.unitId) };
  if (!f.block) return null;
  const units = blockUnitsSql(ctx, f.block, f.locationId);
  return { sql: unitSubjectSql(typeCol, idCol, units.sql), params: Array.from({ length: 5 }, () => units.params).flat() };
}
