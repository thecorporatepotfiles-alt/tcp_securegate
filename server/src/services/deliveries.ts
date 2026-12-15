import { z } from 'zod';
import type { DB } from '../db/connection.js';
import type { Actor, Ctx } from '../auth/context.js';
import { assertInScope, can, canAny, requirePerm, scopeIds, sqlIn } from '../auth/context.js';
import { clock } from '../clock.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { dateRangeToUtc } from '../lib/time.js';
import { likeParam, listQuery, orderBy, parse, zDate, zIso, zOptText, zPhone, zText, type Page } from '../lib/http.js';
import { nextRef, REF } from '../lib/refs.js';
import { audit } from './audit.js';
import { notify, usersWithPermissionAt } from './notifications.js';
import { getSettings } from './settings.js';
import { setDeliveryStatus, type DeliveryRow } from './visitStatus.js';
import { getPresence, recordMovement, subjectHistory } from './movement.js';
import { loadGate, verify } from './verification.js';
import { findOrCreateVehicle } from './vehicles.js';
import { userAtLocation } from './userScope.js';
import { actsForUnit, getUnitRow, ownRecordsSql, ownsRecord, siteUsesUnits, unitAtLocation, unitHostIds, type UnitRow } from './units.js';
import { DELIVERY_AWAITING_COMPLETION, DELIVERY_STATUSES, DELIVERY_STATUS_INFO } from '../../../shared/constants.js';

const DELIVERY_SELECT = `SELECT d.id, d.reference, d.location_id AS locationId, l.name AS locationName, d.gate_id AS gateId, g.name AS gateName,
    d.category, d.company, d.courier_name AS courierName, d.courier_phone AS courierPhone, d.vehicle_id AS vehicleId,
    ve.display_registration AS vehicleRegistration, d.recipient_user_id AS recipientUserId, ru.display_name AS recipientUserName,
    d.recipient_name AS recipientName, d.recipient_department AS recipientDepartment, d.sponsor_user_id AS sponsorUserId,
    su.display_name AS sponsorName, d.description, d.item_count AS itemCount, d.status, d.requires_authorization AS requiresAuthorization,
    d.expected_at AS expectedAt, d.arrived_at AS arrivedAt, d.authorized_at AS authorizedAt, au.display_name AS authorizedBy,
    d.authorization_note AS authorizationNote, d.received_at AS receivedAt, rcu.display_name AS receivedByUser, d.received_by_name AS receivedByName,
    d.receipt_note AS receiptNote, d.departed_at AS departedAt, d.status_reason AS statusReason, d.notes,
    d.created_at AS createdAt, cb.display_name AS createdBy, d.updated_at AS updatedAt,
    pr.state AS presenceState, d.recipient_unit_id AS recipientUnitId, dun.code AS recipientUnitCode,
    dun.occupant_name AS recipientUnitOccupant, dun.block AS recipientUnitBlock, d.held_at_gate AS heldAtGate,
    d.collected_at AS collectedAt, d.collected_by_name AS collectedByName, clu.display_name AS collectedByUser
  FROM deliveries d
  JOIN locations l ON l.id = d.location_id
  LEFT JOIN units dun ON dun.id = d.recipient_unit_id
  LEFT JOIN users clu ON clu.id = d.collected_by_user_id
  LEFT JOIN gates g ON g.id = d.gate_id
  LEFT JOIN vehicles ve ON ve.id = d.vehicle_id
  LEFT JOIN users ru ON ru.id = d.recipient_user_id
  LEFT JOIN users su ON su.id = d.sponsor_user_id
  LEFT JOIN users au ON au.id = d.authorized_by
  LEFT JOIN users rcu ON rcu.id = d.received_by_user_id
  LEFT JOIN users cb ON cb.id = d.created_by
  LEFT JOIN presence pr ON pr.subject_type = 'DELIVERY' AND pr.subject_id = d.id`;

/** Without a site-wide view: a host account sees its unit's deliveries; others those they receive or sponsor. */
function visibility(actor: Actor) {
  if (canAny(actor, 'deliveries.view', 'deliveries.manage')) return { sql: '1', params: [] as unknown[] };
  return ownRecordsSql(actor, 'd.recipient_unit_id', ['d.recipient_user_id', 'd.sponsor_user_id']);
}

/** The recipient, the sponsor, or a host account of the recipient unit. */
function isParty(actor: Actor, d: DeliveryRow): boolean {
  return ownsRecord(actor, d.recipient_unit_id, [d.recipient_user_id, d.sponsor_user_id]);
}

/** Everyone the delivery concerns: recipient, sponsor and the unit's host accounts, without the acting user. */
function deliveryParties(db: DB, actor: Actor, d: DeliveryRow): number[] {
  return [d.recipient_user_id, d.sponsor_user_id, ...unitHostIds(db, d.recipient_unit_id)].filter((x): x is number => !!x && x !== actor.userId);
}

const deliveryListQuery = listQuery.extend({
  status: z.enum(DELIVERY_STATUSES).optional(),
  statusGroup: z.enum(['AWAITING_COMPLETION', 'OPEN', 'CLOSED']).optional(),
  category: z.string().max(40).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  mine: z.coerce.boolean().optional(),
  unitId: z.coerce.number().int().positive().optional(),
  /** true: parcels held at the gate and not yet collected. */
  heldAtGate: z.enum(['true', 'false']).optional(),
});

export function listDeliveries(ctx: Ctx, raw: unknown): Page<Record<string, unknown>> {
  requirePerm(ctx.actor, 'deliveries.view', 'deliveries.manage', 'deliveries.acknowledge');
  const q = parse(deliveryListQuery, raw);
  const scope = sqlIn('d.location_id', scopeIds(ctx.actor, q.locationId));
  const vis = visibility(ctx.actor);
  const where = [scope.sql, vis.sql, 'd.organization_id = ?'];
  const params: unknown[] = [...scope.params, ...vis.params, ctx.actor.orgId];
  if (q.status) {
    where.push('d.status = ?');
    params.push(q.status);
  }
  if (q.statusGroup === 'AWAITING_COMPLETION') where.push(`d.status IN (${DELIVERY_AWAITING_COMPLETION.map((s) => `'${s}'`).join(',')})`);
  if (q.statusGroup === 'OPEN') where.push("d.status IN ('EXPECTED','ARRIVED','AWAITING_AUTHORIZATION','AUTHORIZED','RECEIVED')");
  if (q.statusGroup === 'CLOSED') where.push("d.status IN ('DEPARTED','REJECTED','CANCELLED','RETURNED')");
  if (q.category) {
    where.push('d.category = ?');
    params.push(q.category);
  }
  if (q.mine) {
    where.push('(d.recipient_user_id = ? OR d.sponsor_user_id = ? OR d.recipient_unit_id = ?)');
    params.push(ctx.actor.userId, ctx.actor.userId, ctx.actor.unitId);
  }
  if (q.unitId) {
    where.push('d.recipient_unit_id = ?');
    params.push(q.unitId);
  }
  if (q.heldAtGate === 'true') where.push('d.held_at_gate = 1 AND d.collected_at IS NULL');
  if (q.heldAtGate === 'false') where.push('d.held_at_gate = 0');
  if (q.from || q.to) {
    const [start, end] = dateRangeToUtc(q.from ?? '2000-01-01', q.to ?? '2999-12-31', ctx.config.timezone);
    where.push('COALESCE(d.arrived_at, d.expected_at, d.created_at) >= ? AND COALESCE(d.arrived_at, d.expected_at, d.created_at) < ?');
    params.push(start, end);
  }
  if (q.q) {
    const like = likeParam(q.q);
    where.push(
      "(d.reference LIKE ? ESCAPE '\\' OR d.company LIKE ? ESCAPE '\\' OR d.courier_name LIKE ? ESCAPE '\\' OR d.recipient_name LIKE ? ESCAPE '\\' OR d.recipient_department LIKE ? ESCAPE '\\' OR dun.code LIKE ? ESCAPE '\\' OR dun.occupant_name LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like, like, like, like, like);
  }
  const whereSql = where.join(' AND ');
  const order = orderBy(
    q.sort,
    q.dir,
    { arrivedAt: 'd.arrived_at', status: 'd.status', company: 'd.company', reference: 'd.reference', unit: 'dun.code' },
    'COALESCE(d.arrived_at, d.expected_at, d.created_at) DESC',
  );
  const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM deliveries d LEFT JOIN units dun ON dun.id = d.recipient_unit_id WHERE ${whereSql}`).get(...params) as { n: number }).n;
  const items = ctx.db
    .prepare(`${DELIVERY_SELECT} WHERE ${whereSql} ORDER BY ${order}, d.id DESC LIMIT ? OFFSET ?`)
    .all(...params, q.pageSize, (q.page - 1) * q.pageSize) as Record<string, unknown>[];
  return { items, total, page: q.page, pageSize: q.pageSize };
}

function loadRow(ctx: Ctx, id: number): DeliveryRow {
  const d = ctx.db.prepare('SELECT * FROM deliveries WHERE id = ? AND organization_id = ?').get(id, ctx.actor.orgId) as DeliveryRow | undefined;
  if (!d) throw notFound('Delivery');
  assertInScope(ctx.actor, d.location_id, 'Delivery');
  if (!canAny(ctx.actor, 'deliveries.view', 'deliveries.manage', 'gate.operate') && !isParty(ctx.actor, d)) throw notFound('Delivery');
  return d;
}

/** A host of the recipient unit (or the recipient/sponsor) deciding with deliveries.acknowledge. */
function decidesAsParty(ctx: Ctx, d: DeliveryRow): boolean {
  return isParty(ctx.actor, d) && can(ctx.actor, 'deliveries.acknowledge');
}

/** Site staff who handle parcels at the site: the site office or the gate. */
function isSiteStaff(ctx: Ctx): boolean {
  return canAny(ctx.actor, 'deliveries.manage', 'deliveries.authorize', 'gate.operate');
}

/** A delivery the unit registered itself as expected, which the unit may still cancel. */
function unitOwnExpected(ctx: Ctx, d: DeliveryRow): boolean {
  return d.status === 'EXPECTED' && actsForUnit(ctx.actor, d.recipient_unit_id) && can(ctx.actor, 'deliveries.acknowledge') &&
    !!ctx.db.prepare('SELECT 1 FROM users WHERE id = ? AND unit_id = ?').get(d.created_by, d.recipient_unit_id);
}

/**
 * "Leave at the gate" on a parcel still awaiting a decision IS the decision, so it
 * needs the authority to decide (the unit, deliveries.authorize, or a guard when
 * gate.guardCanAuthorizeDelivery is on). Once allowed in, site staff may take the
 * parcel at the gate instead.
 */
function holdAuthority(ctx: Ctx, d: DeliveryRow): boolean {
  if (decidesAsParty(ctx, d)) return true;
  return d.status === 'AUTHORIZED' ? isSiteStaff(ctx) : canAuthorize(ctx, d);
}

function canHold(ctx: Ctx, d: DeliveryRow): boolean {
  return ['ARRIVED', 'AWAITING_AUTHORIZATION', 'AUTHORIZED'].includes(d.status) && d.held_at_gate !== 1 && holdAuthority(ctx, d);
}

function canCollect(ctx: Ctx, d: DeliveryRow): boolean {
  return d.held_at_gate === 1 && !d.collected_at && (decidesAsParty(ctx, d) || canAny(ctx.actor, 'deliveries.manage', 'gate.operate'));
}

function permissionsFor(ctx: Ctx, d: DeliveryRow) {
  const settings = getSettings(ctx.db, d.organization_id);
  const tr = settings['delivery.transitions'];
  return {
    canAuthorize: ['ARRIVED', 'AWAITING_AUTHORIZATION'].includes(d.status) && (tr[d.status] ?? []).includes('AUTHORIZED') && canAuthorize(ctx, d),
    canReject: (tr[d.status] ?? []).includes('REJECTED') && canAuthorize(ctx, d),
    canHoldAtGate: settings['delivery.allowHoldAtGate'] && canHold(ctx, d),
    canCollect: canCollect(ctx, d),
    canAcknowledge: d.status === 'AUTHORIZED' && (decidesAsParty(ctx, d) || can(ctx.actor, 'deliveries.manage')),
    canCancel: (tr[d.status] ?? []).includes('CANCELLED') && (can(ctx.actor, 'deliveries.manage') || unitOwnExpected(ctx, d)),
  };
}

function canAuthorize(ctx: Ctx, d: DeliveryRow): boolean {
  if (can(ctx.actor, 'deliveries.authorize')) return true;
  if (decidesAsParty(ctx, d)) return true;
  return can(ctx.actor, 'gate.operate') && getSettings(ctx.db, d.organization_id)['gate.guardCanAuthorizeDelivery'];
}

export function getDelivery(ctx: Ctx, id: number) {
  const row = loadRow(ctx, id);
  const d = ctx.db.prepare(`${DELIVERY_SELECT} WHERE d.id = ?`).get(id) as Record<string, unknown>;
  const history = ctx.db
    .prepare(
      `SELECT h.from_status AS fromStatus, h.to_status AS toStatus, h.reason, h.created_at AS createdAt, COALESCE(u.display_name, 'System') AS actor
       FROM delivery_status_history h LEFT JOIN users u ON u.id = h.actor_user_id WHERE h.delivery_id = ? ORDER BY h.id`,
    )
    .all(id);
  return { ...d, history, events: subjectHistory(ctx, 'DELIVERY', id), permissions: permissionsFor(ctx, row) };
}

const createSchema = z.object({
  locationId: z.coerce.number().int().positive().optional(),
  gateId: z.coerce.number().int().positive().optional(),
  arrivedNow: z.boolean().default(false),
  category: z.string().trim().min(1).max(40),
  company: zText(120),
  courierName: zText(120),
  courierPhone: zPhone,
  vehicleRegistration: z.string().trim().max(20).optional().nullable(),
  /** The unit the delivery is for; required at sites with units. */
  recipientUnitId: z.coerce.number().int().positive().optional().nullable(),
  recipientUserId: z.coerce.number().int().positive().optional().nullable(),
  /** Defaults to the unit's occupant. */
  recipientName: zOptText(120),
  /** Defaults to the unit code. */
  recipientDepartment: zOptText(120),
  sponsorUserId: z.coerce.number().int().positive().optional().nullable(),
  description: zText(300),
  itemCount: z.coerce.number().int().min(0).max(10000),
  expectedAt: zIso.optional().nullable(),
  /** A host's expected delivery is already its unit's decision (false); site staff can only add the step. */
  requiresAuthorization: z.boolean().optional(),
  notes: zOptText(1000),
});

/**
 * Register a delivery. The gate registers arrivals, the site office expected
 * deliveries, and a host account an expected delivery for its own unit only
 * (which then needs no further decision on arrival).
 */
export function createDelivery(ctx: Ctx, body: unknown) {
  requirePerm(ctx.actor, 'deliveries.manage', 'gate.operate', 'deliveries.acknowledge');
  const input = parse(createSchema, body);
  const { db, actor } = ctx;
  const settings = getSettings(db, actor.orgId);
  if (!settings['delivery.categories'].some((c) => c.code === input.category)) throw badRequest(`Unknown delivery category: ${input.category}`);
  const staff = canAny(actor, 'deliveries.manage', 'gate.operate');
  let unit: UnitRow | null;
  let gate: ReturnType<typeof loadGate> | null = null;
  let locationId: number;
  let requiresAuthorization: boolean;
  if (!staff) {
    // A host expects a delivery for its own unit; any other unit reads as "not found".
    if (input.arrivedNow || input.gateId) throw forbidden('Arrivals are recorded at the gate.');
    const own = actor.unitId ? getUnitRow(db, actor.orgId, actor.unitId) : undefined;
    if (!own) throw forbidden('Only accounts linked to a unit can register an expected delivery.');
    if ((input.recipientUnitId && input.recipientUnitId !== own.id) || (input.locationId && input.locationId !== own.location_id)) throw notFound('Unit');
    if (input.sponsorUserId && input.sponsorUserId !== actor.userId) throw badRequest('Sponsor must be yourself');
    unit = own;
    locationId = own.location_id;
    assertInScope(actor, locationId, 'Unit');
    requiresAuthorization = input.requiresAuthorization ?? false;
  } else {
    gate = input.gateId ? loadGate(ctx, input.gateId) : null;
    const loc = gate?.location_id ?? input.locationId;
    if (!loc) throw badRequest('Select a site or gate');
    locationId = loc;
    assertInScope(actor, locationId, 'Site');
    if (!can(actor, 'deliveries.manage') && !input.arrivedNow) throw forbidden('Gate operators register deliveries on arrival.');
    if (input.arrivedNow && !gate) throw badRequest('Arrival must be recorded at a gate');
    unit = input.recipientUnitId ? unitAtLocation(db, actor.orgId, input.recipientUnitId, locationId) : null;
    if (!unit && siteUsesUnits(db, locationId)) throw badRequest('recipientUnitId: Select the unit the delivery is for');
    // Staff may add the decision step but never waive the organization's requirement.
    requiresAuthorization = settings['delivery.requireAuthorization'] || input.requiresAuthorization === true;
  }
  const unitHosts = unit ? unitHostIds(db, unit.id) : [];
  for (const uid of [input.recipientUserId, input.sponsorUserId]) {
    if (!uid) continue;
    if (!userAtLocation(db, actor.orgId, uid, locationId)) throw badRequest('Recipient or sponsor must be an active user at this site');
    // Another unit's host is never named on this unit's delivery (and never notified of it).
    const u = db.prepare('SELECT unit_id FROM users WHERE id = ?').get(uid) as { unit_id: number | null };
    if (u.unit_id != null && u.unit_id !== unit?.id) throw badRequest('Recipient or sponsor must be a host of the unit or a member of the site staff');
  }
  const recipientUserId = input.recipientUserId ?? (!staff ? actor.userId : null);
  const recipientDepartment = input.recipientDepartment ?? unit?.code ?? null;
  if (!recipientDepartment) throw badRequest('recipientDepartment: Required');
  return db.transaction(() => {
    const vehicleId = input.vehicleRegistration
      ? findOrCreateVehicle(ctx, { registration: input.vehicleRegistration, ownerType: 'DELIVERY', ownerName: input.company, locationId })
      : null;
    const reference = nextRef(db, actor.orgId, REF.DELIVERY);
    const now = clock.nowIso();
    const info = db
      .prepare(
        `INSERT INTO deliveries (organization_id, reference, location_id, gate_id, category, company, courier_name, courier_phone, vehicle_id,
           recipient_user_id, recipient_name, recipient_department, sponsor_user_id, description, item_count, status, requires_authorization,
           expected_at, notes, recipient_unit_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXPECTED', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        actor.orgId,
        reference,
        locationId,
        gate?.id ?? null,
        input.category,
        input.company,
        input.courierName,
        input.courierPhone,
        vehicleId,
        recipientUserId,
        input.recipientName ?? unit?.occupant_name ?? null,
        recipientDepartment,
        input.sponsorUserId ?? null,
        input.description,
        input.itemCount,
        requiresAuthorization ? 1 : 0,
        input.expectedAt ?? null,
        input.notes,
        unit?.id ?? null,
        actor.userId,
        now,
        now,
      );
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO delivery_status_history (delivery_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, NULL, 'EXPECTED', ?, ?, ?)").run(
      id,
      staff ? 'Delivery registered' : 'Expected delivery registered by the unit',
      actor.userId,
      now,
    );
    audit(ctx, {
      action: 'delivery.register',
      entityType: 'delivery',
      entityId: id,
      entityRef: reference,
      locationId,
      metadata: { category: input.category, items: input.itemCount, arrivedNow: input.arrivedNow, unit: unit?.code ?? null, requiresAuthorization, hostsOfUnit: unitHosts.length },
    });
    if (input.arrivedNow && gate) arrive(ctx, id, gate.id);
    return getDelivery(ctx, id);
  })();
}

/** Placeholder stored when a parcel is expected before its courier is known (set by the client). */
const UNKNOWN_COURIER = 'Not known yet';

function arrive(ctx: Ctx, id: number, gateId: number) {
  const { db, actor } = ctx;
  const d = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id) as DeliveryRow;
  const gate = loadGate(ctx, gateId);
  if (d.location_id !== gate.location_id) throw notFound('Delivery');
  const now = clock.nowIso();
  setDeliveryStatus(db, actor, d, 'ARRIVED', `Arrival recorded at ${gate.name}`, { arrived_at: now, gate_id: gate.id });
  if (d.requires_authorization === 1) {
    setDeliveryStatus(db, actor, d, 'AWAITING_AUTHORIZATION', 'Awaiting a decision from the unit');
    notify(db, {
      orgId: actor.orgId,
      userIds: [...deliveryParties(db, actor, d), ...usersWithPermissionAt(db, actor.orgId, 'deliveries.authorize', d.location_id)],
      locationId: d.location_id,
      type: 'DELIVERY_ARRIVED',
      title: `Delivery ${d.reference} at ${gate.name}`,
      body: `${d.company}${d.courier_name && d.courier_name !== UNKNOWN_COURIER ? ` (${d.courier_name})` : ''} is at the gate and waiting for a decision.`,
      link: `/deliveries/${id}`,
      relatedType: 'delivery',
      relatedId: id,
    });
  } else {
    // Expected by the unit itself (a host registered it), or no decision needed by the site setting.
    const byUnit = d.recipient_unit_id != null && !!db.prepare('SELECT 1 FROM users WHERE id = ? AND unit_id = ?').get(d.created_by, d.recipient_unit_id);
    const why = byUnit ? 'Expected by the unit; no further decision needed' : 'No decision needed (site setting)';
    setDeliveryStatus(db, actor, d, 'AUTHORIZED', why, { authorized_at: now, authorization_note: why, authorized_by: byUnit ? d.created_by : null });
    notify(db, {
      orgId: actor.orgId,
      userIds: deliveryParties(db, actor, d),
      locationId: d.location_id,
      type: 'DELIVERY_ARRIVED',
      title: `Delivery ${d.reference} arrived`,
      body: `${d.company} delivery has arrived. Please confirm receipt when you have it.`,
      link: `/deliveries/${id}`,
      relatedType: 'delivery',
      relatedId: id,
    });
  }
  audit(ctx, { action: 'delivery.arrival', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { gate: gate.code } });
}

export function recordDeliveryArrival(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'gate.operate');
  // The courier is often unknown when a parcel is expected in advance; the guard can record it on arrival.
  const { gateId, courierName, courierPhone } = parse(
    z.object({
      gateId: z.coerce.number().int().positive(),
      courierName: z.string().trim().max(120).optional(),
      courierPhone: z.string().trim().max(40).optional(),
    }),
    body,
  );
  return ctx.db.transaction(() => {
    const d = loadRow(ctx, id);
    if (d.status !== 'EXPECTED') throw unprocessable(`Delivery is ${DELIVERY_STATUS_INFO[d.status].label.toLowerCase()}.`, 'INVALID_TRANSITION');
    if (courierName || courierPhone) {
      ctx.db
        .prepare('UPDATE deliveries SET courier_name = COALESCE(?, courier_name), courier_phone = COALESCE(?, courier_phone) WHERE id = ?')
        .run(courierName || null, courierPhone || null, id);
    }
    arrive(ctx, id, gateId);
    return getDelivery(ctx, id);
  })();
}

const noteSchema = z.object({ note: z.string().trim().max(1000).optional() });
const reasonSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(1000) });

export function authorizeDelivery(ctx: Ctx, id: number, body: unknown) {
  const { note } = parse(noteSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    if (!canAuthorize(ctx, d)) throw forbidden('You are not permitted to allow this delivery in.');
    if (!['ARRIVED', 'AWAITING_AUTHORIZATION'].includes(d.status)) throw unprocessable(`Delivery is ${DELIVERY_STATUS_INFO[d.status].label.toLowerCase()}.`, 'INVALID_TRANSITION');
    const now = clock.nowIso();
    setDeliveryStatus(db, actor, d, 'AUTHORIZED', note ? `Allowed in: ${note}` : 'Allowed in', {
      authorized_by: actor.userId,
      authorized_at: now,
      authorization_note: note ?? null,
    });
    notify(db, {
      orgId: actor.orgId,
      userIds: deliveryParties(db, actor, d),
      locationId: d.location_id,
      type: 'DELIVERY_AUTHORIZED',
      title: `Delivery ${d.reference} allowed in`,
      body: 'Please confirm receipt once you have the delivery.',
      link: `/deliveries/${id}`,
      relatedType: 'delivery',
      relatedId: id,
    });
    audit(ctx, { action: 'delivery.authorize', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { note } });
    return getDelivery(ctx, id);
  })();
}

export function rejectDelivery(ctx: Ctx, id: number, body: unknown) {
  const { reason } = parse(reasonSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    if (!canAuthorize(ctx, d)) throw forbidden('You are not permitted to decline this delivery.');
    setDeliveryStatus(db, actor, d, 'REJECTED', `Declined: ${reason}`, { status_reason: reason });
    audit(ctx, { action: 'delivery.reject', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { reason } });
    return getDelivery(ctx, id);
  })();
}

export function cancelDelivery(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'deliveries.manage', 'deliveries.acknowledge');
  const { reason } = parse(reasonSchema, body);
  return ctx.db.transaction(() => {
    const d = loadRow(ctx, id);
    // The site office cancels any delivery; a unit only an expected delivery it registered itself.
    if (!can(ctx.actor, 'deliveries.manage') && !unitOwnExpected(ctx, d)) throw forbidden('Only the site office can cancel this delivery.');
    setDeliveryStatus(ctx.db, ctx.actor, d, 'CANCELLED', `Cancelled: ${reason}`, { status_reason: reason });
    audit(ctx, { action: 'delivery.cancel', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { reason } });
    return getDelivery(ctx, id);
  })();
}

const ackSchema = z.object({
  receivedByName: zOptText(120),
  note: zOptText(1000),
});

/** Record who acknowledged receipt and when. Authorization is not proof of inspection or acceptance. */
export function acknowledgeReceipt(ctx: Ctx, id: number, body: unknown) {
  const input = parse(ackSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    if (!decidesAsParty(ctx, d) && !can(actor, 'deliveries.manage')) {
      throw forbidden('Only the unit’s hosts, the recipient, the sponsor or the site office can confirm receipt.');
    }
    if (d.status !== 'AUTHORIZED') throw unprocessable('Receipt can only be confirmed for a delivery that was allowed in.', 'INVALID_TRANSITION');
    const now = clock.nowIso();
    setDeliveryStatus(db, actor, d, 'RECEIVED', 'Receipt confirmed', {
      received_by_user_id: actor.userId,
      received_by_name: input.receivedByName ?? actor.displayName,
      received_at: now,
      receipt_note: input.note,
    });
    audit(ctx, {
      action: 'delivery.receipt.acknowledge',
      entityType: 'delivery',
      entityId: id,
      entityRef: d.reference,
      locationId: d.location_id,
      metadata: { receivedByName: input.receivedByName ?? actor.displayName, note: input.note },
    });
    return getDelivery(ctx, id);
  })();
}

const holdSchema = z.object({ note: zOptText(500) });

/**
 * "Leave at the gate": the unit (or the site staff) asks for the parcel to be
 * held at the gate for later collection. The gate takes the parcel, so the
 * delivery is received there and the courier departs as usual.
 */
export function holdAtGate(ctx: Ctx, id: number, body: unknown) {
  const { note } = parse(holdSchema, body);
  const { db, actor } = ctx;
  if (!getSettings(db, actor.orgId)['delivery.allowHoldAtGate']) throw forbidden('Holding parcels at the gate is turned off.', 'HOLD_DISABLED');
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    if (!decidesAsParty(ctx, d) && !isSiteStaff(ctx)) throw forbidden('Only the unit’s hosts or the site staff can ask for the parcel to be held at the gate.');
    if (d.held_at_gate === 1) throw conflict('The parcel is already held at the gate.', 'ALREADY_HELD');
    if (!['ARRIVED', 'AWAITING_AUTHORIZATION', 'AUTHORIZED'].includes(d.status)) {
      throw unprocessable(`Delivery is ${DELIVERY_STATUS_INFO[d.status].label.toLowerCase()}; it cannot be held at the gate.`, 'INVALID_TRANSITION');
    }
    if (getPresence(db, 'DELIVERY', id)?.state === 'INSIDE') throw conflict('The courier is already recorded inside with the parcel.', 'COURIER_INSIDE');
    if (!holdAuthority(ctx, d)) {
      throw forbidden('This parcel is awaiting the unit’s decision. Only the unit, or staff allowed to decide deliveries, can choose to leave it at the gate.');
    }
    const now = clock.nowIso();
    const byUnit = actsForUnit(actor, d.recipient_unit_id) || isParty(actor, d);
    const why = `Leave at the gate (requested by ${byUnit ? 'the unit' : 'the site staff'})${note ? `: ${note}` : ''}`;
    if (d.status !== 'AUTHORIZED') {
      setDeliveryStatus(db, actor, d, 'AUTHORIZED', why, { authorized_by: actor.userId, authorized_at: now, authorization_note: 'Leave at the gate' });
    }
    // Only gate or site staff physically take the parcel; a host asking remotely is not the receiver.
    setDeliveryStatus(db, actor, d, 'RECEIVED', 'Parcel held at the gate', {
      held_at_gate: 1,
      received_by_user_id: isSiteStaff(ctx) ? actor.userId : null,
      received_by_name: 'Held at the gate',
      received_at: now,
      receipt_note: note ?? 'Left at the gate at the unit’s request',
    });
    audit(ctx, { action: 'delivery.hold_at_gate', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { note, byUnit } });
    notify(db, {
      orgId: actor.orgId,
      userIds: deliveryParties(db, actor, d),
      locationId: d.location_id,
      type: 'DELIVERY_HELD',
      title: `Parcel ${d.reference} held at the gate`,
      body: `${d.company}: the parcel is kept at the gate for collection.`,
      link: `/deliveries/${id}`,
      relatedType: 'delivery',
      relatedId: id,
    });
    return getDelivery(ctx, id);
  })();
}

const collectSchema = z.object({ collectedByName: zOptText(120) });

/** A parcel held at the gate was picked up (by a host of the unit, at the gate or at the site office). */
export function markCollected(ctx: Ctx, id: number, body: unknown) {
  const { collectedByName } = parse(collectSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    if (d.held_at_gate !== 1) throw unprocessable('This delivery is not held at the gate.', 'NOT_HELD');
    if (d.collected_at) throw conflict('The parcel has already been collected.', 'ALREADY_COLLECTED');
    if (!canCollect(ctx, d)) throw forbidden('Only the unit’s hosts, the gate or the site office can record the collection.');
    const now = clock.nowIso();
    const name = collectedByName ?? actor.displayName;
    db.prepare('UPDATE deliveries SET collected_at = ?, collected_by_user_id = ?, collected_by_name = ?, updated_at = ? WHERE id = ?').run(now, actor.userId, name, now, id);
    db.prepare('INSERT INTO delivery_status_history (delivery_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      d.status,
      d.status,
      `Collected from the gate by ${name}`,
      actor.userId,
      now,
    );
    audit(ctx, { action: 'delivery.collected', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { collectedByName: name } });
    notify(db, {
      orgId: actor.orgId,
      userIds: deliveryParties(db, actor, d),
      locationId: d.location_id,
      type: 'DELIVERY_COLLECTED',
      title: `Parcel ${d.reference} collected`,
      body: `Collected from the gate by ${name}.`,
      link: `/deliveries/${id}`,
      relatedType: 'delivery',
      relatedId: id,
    });
    return getDelivery(ctx, id);
  })();
}

const departSchema = z.object({
  gateId: z.coerce.number().int().positive(),
  reason: zOptText(500),
});

/**
 * Record the courier's departure. If the delivery person was recorded inside,
 * an EXIT event is recorded through the standard verification pipeline.
 */
export function recordDeliveryDeparture(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'gate.operate');
  const input = parse(departSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const d = loadRow(ctx, id);
    const gate = loadGate(ctx, input.gateId);
    if (d.location_id !== gate.location_id) throw notFound('Delivery');
    if (d.departed_at || d.status === 'DEPARTED') throw conflict('Departure has already been recorded.', 'ALREADY_DEPARTED');
    if (d.status === 'EXPECTED') throw unprocessable('Arrival has not been recorded for this delivery.', 'INVALID_TRANSITION');
    const presence = getPresence(db, 'DELIVERY', id);
    if (presence?.state === 'INSIDE') {
      const v = verify(ctx, { gateId: gate.id, mode: 'DELIVERY', input: d.reference, method: 'REFERENCE' });
      recordMovement(ctx, { attemptId: v.attemptId, eventType: 'EXIT', notes: 'Courier departure' });
    }
    const now = clock.nowIso();
    if (d.status === 'RECEIVED') {
      setDeliveryStatus(db, actor, d, 'DEPARTED', `Departed via ${gate.name}`, { departed_at: now, departed_gate_id: gate.id });
    } else if (['ARRIVED', 'AWAITING_AUTHORIZATION', 'AUTHORIZED'].includes(d.status)) {
      if (!input.reason) throw badRequest('The delivery was not received. Record a reason for the courier leaving.');
      setDeliveryStatus(db, actor, d, 'RETURNED', `Courier left without a confirmed receipt: ${input.reason}`, {
        departed_at: now,
        departed_gate_id: gate.id,
        status_reason: input.reason,
      });
    } else {
      db.prepare('UPDATE deliveries SET departed_at = ?, departed_gate_id = ?, updated_at = ? WHERE id = ?').run(now, gate.id, now, id);
      db.prepare('INSERT INTO delivery_status_history (delivery_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id,
        d.status,
        d.status,
        `Courier departed via ${gate.name}`,
        actor.userId,
        now,
      );
    }
    audit(ctx, { action: 'delivery.departure', entityType: 'delivery', entityId: id, entityRef: d.reference, locationId: d.location_id, metadata: { gate: gate.code, reason: input.reason } });
    return getDelivery(ctx, id);
  })();
}

/** Open deliveries at a gate's location for the gate interface. */
export function gateDeliveryQueue(ctx: Ctx, gateId: number) {
  requirePerm(ctx.actor, 'gate.operate');
  const gate = loadGate(ctx, gateId);
  return ctx.db
    .prepare(
      `${DELIVERY_SELECT} WHERE d.location_id = ? AND d.organization_id = ?
         AND (d.status IN ('EXPECTED','ARRIVED','AWAITING_AUTHORIZATION','AUTHORIZED','RECEIVED') OR (d.status IN ('REJECTED','RETURNED') AND d.departed_at IS NULL AND d.arrived_at IS NOT NULL)
              OR (d.held_at_gate = 1 AND d.collected_at IS NULL))
       ORDER BY CASE d.status WHEN 'AWAITING_AUTHORIZATION' THEN 0 WHEN 'AUTHORIZED' THEN 1 WHEN 'RECEIVED' THEN 2 WHEN 'ARRIVED' THEN 3 ELSE 4 END, d.id DESC LIMIT 100`,
    )
    .all(gate.location_id, ctx.actor.orgId);
}

/**
 * Accounts a delivery can be addressed to. Site staff see the site's accounts,
 * or one unit's hosts plus the site staff when a unit is given; a host account
 * sees only its own unit's hosts and the site staff.
 */
export function deliveryRecipients(ctx: Ctx, locationId: number, unitId?: number | null) {
  requirePerm(ctx.actor, 'deliveries.manage', 'gate.operate', 'deliveries.acknowledge');
  assertInScope(ctx.actor, locationId, 'Site');
  let scope = { sql: '1', params: [] as unknown[] };
  if (!canAny(ctx.actor, 'deliveries.manage', 'deliveries.view', 'gate.operate')) {
    scope = ctx.actor.unitId ? { sql: '(u.unit_id IS NULL OR u.unit_id = ?)', params: [ctx.actor.unitId] } : { sql: 'u.unit_id IS NULL', params: [] };
  } else if (unitId) {
    unitAtLocation(ctx.db, ctx.actor.orgId, unitId, locationId);
    scope = { sql: '(u.unit_id IS NULL OR u.unit_id = ?)', params: [unitId] };
  }
  return ctx.db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.department, u.unit_id AS unitId, un.code AS unitCode FROM users u
       JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.permission_code = 'deliveries.acknowledge'
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.organization_id = ? AND u.is_active = 1 AND ${scope.sql}
         AND EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = ?)
       ORDER BY u.unit_id IS NULL, u.display_name`,
    )
    .all(ctx.actor.orgId, ...scope.params, locationId);
}
