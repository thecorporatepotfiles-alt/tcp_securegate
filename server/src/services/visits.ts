import { z } from 'zod';
import QRCode from 'qrcode';
import type { DB } from '../db/connection.js';
import type { Actor, Ctx } from '../auth/context.js';
import { assertInScope, can, inScope, requirePerm, scopeIds, sqlIn } from '../auth/context.js';
import { clock } from '../clock.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { makeAccessToken, newNonce } from '../lib/crypto.js';
import { addDays, dateRangeToUtc, localDate, zonedToUtc } from '../lib/time.js';
import { likeParam, listQuery, orderBy, parse, zDate, zEmail, zOptText, zPhone, zText, zTime, type Page } from '../lib/http.js';
import { nextRef, REF } from '../lib/refs.js';
import { audit } from './audit.js';
import { notify } from './notifications.js';
import { getSettings } from './settings.js';
import { approvesVisitsSql, decisionRouteSql, setVisitStatus, type VisitRow } from './visitStatus.js';
import { subjectHistory } from './movement.js';
import { loadGate } from './verification.js';
import { findOrCreateVehicle } from './vehicles.js';
import {
  actsForUnit,
  getUnitRow,
  ownRecordsSql,
  ownsRecord,
  siteOfficeUserId,
  siteUsesUnits,
  unitAtLocation,
  unitDestination,
  unitHostIds,
  type UnitRow,
} from './units.js';
import {
  VISIT_AWAITING_AUTHORIZATION,
  VISIT_STATUSES,
  VISIT_STATUS_INFO,
  type ApprovalMethod,
  type VisitDecisionRoute,
  type VisitStatus,
} from '../../../shared/constants.js';

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const VISIT_COLS = `v.id, v.reference, v.location_id AS locationId, l.name AS locationName, v.source, v.status,
    v.visitor_id AS visitorId, vr.full_name AS visitorName, vr.company AS visitorCompany, vr.phone AS visitorPhone, vr.email AS visitorEmail,
    v.host_user_id AS hostUserId, h.display_name AS hostName, v.host_department AS hostDepartment,
    v.approving_officer_id AS approvingOfficerId, ao.display_name AS approvingOfficerName,
    v.purpose, v.destination, v.visit_date AS visitDate, v.expected_arrival AS expectedArrival, v.expected_departure AS expectedDeparture,
    v.vehicle_id AS vehicleId, ve.display_registration AS vehicleRegistration, v.notes,
    v.requires_security_check AS requiresSecurityCheck, v.security_checked_at AS securityCheckedAt, sc.display_name AS securityCheckedBy,
    v.security_check_note AS securityCheckNote, v.host_acknowledged_at AS hostAcknowledgedAt, v.arrived_at AS arrivedAt,
    v.entered_at AS enteredAt, v.exited_at AS exitedAt, v.cancelled_reason AS cancelledReason,
    v.created_by AS createdById, cb.display_name AS createdByName, v.created_at AS createdAt, v.updated_at AS updatedAt,
    v.host_unit_id AS hostUnitId, hu.code AS hostUnitCode, hu.occupant_name AS hostUnitOccupant, hu.block AS hostUnitBlock,
    hu.unit_type AS hostUnitType, v.approval_method AS approvalMethod, v.intercom_confirmed_by AS intercomConfirmedBy`;

const VISIT_FROM = `FROM visits v
  JOIN visitors vr ON vr.id = v.visitor_id
  JOIN locations l ON l.id = v.location_id
  JOIN users h ON h.id = v.host_user_id
  LEFT JOIN units hu ON hu.id = v.host_unit_id
  JOIN users ao ON ao.id = v.approving_officer_id
  JOIN users cb ON cb.id = v.created_by
  LEFT JOIN users sc ON sc.id = v.security_checked_by
  LEFT JOIN vehicles ve ON ve.id = v.vehicle_id`;

/** The visit columns plus who can decide it (decisionRoute, which depends on the self-approval setting). */
function visitSelect(ctx: Ctx): string {
  return `SELECT ${VISIT_COLS}, ${decisionRouteSql(selfApprovalAllowed(ctx))} AS decisionRoute ${VISIT_FROM}`;
}

const selfApprovalAllowed = (ctx: Ctx) => getSettings(ctx.db, ctx.actor.orgId)['visit.allowSelfApproval'];

/**
 * Users without visitors.view_all see only their own visits: a host account
 * sees its unit's visits; an account without a unit those it hosts, requested
 * or must approve.
 */
function visibilityFilter(actor: Actor): { sql: string; params: unknown[] } {
  if (can(actor, 'visitors.view_all')) return { sql: '1', params: [] };
  return ownRecordsSql(actor, 'v.host_unit_id', ['v.host_user_id', 'v.created_by', 'v.approving_officer_id']);
}

function ownsVisit(actor: Actor, v: VisitRow): boolean {
  return ownsRecord(actor, v.host_unit_id, [v.host_user_id, v.created_by, v.approving_officer_id]);
}

/**
 * The unit decides a visit when its assigned approver is one of the unit's host
 * accounts: then any host of the unit may approve or decline it.
 */
function unitDecides(db: DB, v: VisitRow): boolean {
  return v.host_unit_id != null && !!db.prepare('SELECT 1 FROM users WHERE id = ? AND unit_id = ?').get(v.approving_officer_id, v.host_unit_id);
}

function isDecider(ctx: Ctx, v: VisitRow): boolean {
  return v.approving_officer_id === ctx.actor.userId || (actsForUnit(ctx.actor, v.host_unit_id) && unitDecides(ctx.db, v));
}

/** Everyone the visit concerns: its host, the unit's host accounts and others listed, without the acting user. */
function visitParties(db: DB, actor: Actor, v: Pick<VisitRow, 'host_user_id' | 'host_unit_id'>, ...extra: number[]): number[] {
  return [v.host_user_id, ...unitHostIds(db, v.host_unit_id), ...extra].filter((u) => u !== actor.userId);
}

/** Who can decide this visit now (see decisionRouteSql); null once it is decided or closed. */
function decisionRoute(ctx: Ctx, visitId: number): VisitDecisionRoute | null {
  const row = ctx.db
    .prepare(`SELECT ${decisionRouteSql(selfApprovalAllowed(ctx))} AS route FROM visits v JOIN users ao ON ao.id = v.approving_officer_id WHERE v.id = ?`)
    .get(visitId) as { route: VisitDecisionRoute | null };
  return row.route;
}

/** A unit's host accounts that may approve its visits, oldest first. */
function unitApproverIds(db: DB, unitId: number | null | undefined): number[] {
  if (!unitId) return [];
  return (db.prepare(`SELECT u.id FROM users u WHERE u.unit_id = ? AND ${approvesVisitsSql('u')} ORDER BY u.id`).all(unitId) as { id: number }[]).map((r) => r.id);
}

/**
 * Site staff assigned to the site who may approve visits, oldest first. Never a
 * unit's host, and never an all-sites account (such as the system administrator)
 * merely because it is not assigned anywhere.
 */
function siteApproverIds(db: DB, orgId: number, locationId: number): number[] {
  return (db
    .prepare(
      `SELECT u.id FROM users u JOIN user_locations ul ON ul.user_id = u.id AND ul.location_id = ?
       WHERE u.organization_id = ? AND u.unit_id IS NULL AND u.role_code <> 'HOST' AND ${approvesVisitsSql('u')} ORDER BY u.id`,
    )
    .all(locationId, orgId) as { id: number }[]).map((r) => r.id);
}

/**
 * The default approver of a unit's visit: a host of the unit (the preferred one
 * if it may approve), else a member of the site staff who approves visitors —
 * never the requester unless self-approval is allowed. Null when nobody can
 * approve it in the app: the guard then confirms it with the unit by intercom.
 */
function defaultApprover(ctx: Ctx, unitId: number, locationId: number, preferId: number | null): number | null {
  const eligible = (id: number) => selfApprovalAllowed(ctx) || id !== ctx.actor.userId;
  const hosts = unitApproverIds(ctx.db, unitId).filter(eligible);
  if (preferId != null && hosts.includes(preferId)) return preferId;
  return hosts[0] ?? siteApproverIds(ctx.db, ctx.actor.orgId, locationId).find(eligible) ?? null;
}

const visitListQuery = listQuery.extend({
  status: z.enum(VISIT_STATUSES).optional(),
  statusGroup: z.enum(['AWAITING_AUTHORIZATION', 'ACTIVE', 'CLOSED']).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  approvalQueue: z.coerce.boolean().optional(),
  mine: z.coerce.boolean().optional(),
  source: z.enum(['PRE_REGISTERED', 'WALK_IN']).optional(),
  unitId: z.coerce.number().int().positive().optional(),
});

export function listVisits(ctx: Ctx, raw: unknown): Page<Record<string, unknown>> {
  requirePerm(ctx.actor, 'visitors.view', 'visitors.view_all');
  const q = parse(visitListQuery, raw);
  const scope = sqlIn('v.location_id', scopeIds(ctx.actor, q.locationId));
  const vis = visibilityFilter(ctx.actor);
  const where = [scope.sql, vis.sql, 'v.organization_id = ?'];
  const params: unknown[] = [...scope.params, ...vis.params, ctx.actor.orgId];
  if (q.status) {
    where.push('v.status = ?');
    params.push(q.status);
  }
  if (q.statusGroup === 'AWAITING_AUTHORIZATION') where.push(`v.status IN (${VISIT_AWAITING_AUTHORIZATION.map((s) => `'${s}'`).join(',')})`);
  if (q.statusGroup === 'ACTIVE') where.push("v.status IN ('APPROVED','INSIDE','OVERDUE')");
  if (q.statusGroup === 'CLOSED') where.push("v.status IN ('EXITED','REJECTED','CANCELLED','EXPIRED')");
  if (q.from) {
    where.push('v.visit_date >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('v.visit_date <= ?');
    params.push(q.to);
  }
  if (q.source) {
    where.push('v.source = ?');
    params.push(q.source);
  }
  if (q.approvalQueue) {
    // Assigned to this user, or awaiting the decision of this user's unit — not visits nobody can
    // approve in the app (decisionRoute GATE), which the guard confirms by intercom.
    where.push(
      `(v.approving_officer_id = ? OR (v.host_unit_id = ? AND ao.unit_id = v.host_unit_id))
       AND v.status IN (${VISIT_AWAITING_AUTHORIZATION.map((s) => `'${s}'`).join(',')}) AND ${decisionRouteSql(selfApprovalAllowed(ctx))} <> 'GATE'`,
    );
    params.push(ctx.actor.userId, ctx.actor.unitId);
  }
  if (q.mine) {
    where.push('(v.host_user_id = ? OR v.created_by = ? OR v.host_unit_id = ?)');
    params.push(ctx.actor.userId, ctx.actor.userId, ctx.actor.unitId);
  }
  if (q.unitId) {
    where.push('v.host_unit_id = ?');
    params.push(q.unitId);
  }
  if (q.q) {
    const like = likeParam(q.q);
    where.push(
      "(v.reference LIKE ? ESCAPE '\\' OR vr.full_name LIKE ? ESCAPE '\\' OR vr.company LIKE ? ESCAPE '\\' OR v.destination LIKE ? ESCAPE '\\' OR h.display_name LIKE ? ESCAPE '\\' OR hu.code LIKE ? ESCAPE '\\' OR hu.occupant_name LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like, like, like, like, like);
  }
  const whereSql = where.join(' AND ');
  const order = orderBy(
    q.sort,
    q.dir,
    { expectedArrival: 'v.expected_arrival', visitorName: 'vr.full_name', status: 'v.status', reference: 'v.reference', createdAt: 'v.created_at', unit: 'hu.code' },
    'v.expected_arrival DESC',
  );
  const total = (
    ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM visits v JOIN visitors vr ON vr.id = v.visitor_id JOIN users h ON h.id = v.host_user_id LEFT JOIN units hu ON hu.id = v.host_unit_id
         JOIN users ao ON ao.id = v.approving_officer_id WHERE ${whereSql}`,
      )
      .get(...params) as { n: number }
  ).n;
  const items = ctx.db
    .prepare(`${visitSelect(ctx)} WHERE ${whereSql} ORDER BY ${order}, v.id DESC LIMIT ? OFFSET ?`)
    .all(...params, q.pageSize, (q.page - 1) * q.pageSize) as Record<string, unknown>[];
  return { items, total, page: q.page, pageSize: q.pageSize };
}

function loadVisitRow(ctx: Ctx, id: number): VisitRow {
  const v = ctx.db.prepare('SELECT * FROM visits WHERE id = ? AND organization_id = ?').get(id, ctx.actor.orgId) as VisitRow | undefined;
  if (!v) throw notFound('Visit');
  assertInScope(ctx.actor, v.location_id, 'Visit');
  if (!can(ctx.actor, 'visitors.view_all') && !ownsVisit(ctx.actor, v)) {
    // Gate operators may act on visits at their gates without directory visibility.
    if (!can(ctx.actor, 'gate.operate')) throw notFound('Visit');
  }
  return v;
}

function canSeePassToken(actor: Actor, v: VisitRow): boolean {
  return can(actor, 'visitors.manage') || [v.host_user_id, v.created_by, v.approving_officer_id].includes(actor.userId!) || actsForUnit(actor, v.host_unit_id);
}

export function getVisit(ctx: Ctx, id: number) {
  requirePerm(ctx.actor, 'visitors.view', 'visitors.view_all');
  const row = loadVisitRow(ctx, id);
  const visit = ctx.db.prepare(`${visitSelect(ctx)} WHERE v.id = ?`).get(id) as Record<string, any>;
  const history = ctx.db
    .prepare(
      `SELECT h.from_status AS fromStatus, h.to_status AS toStatus, h.reason, h.created_at AS createdAt, COALESCE(u.display_name, 'System') AS actor
       FROM visit_status_history h LEFT JOIN users u ON u.id = h.actor_user_id WHERE h.visit_id = ? ORDER BY h.id`,
    )
    .all(id);
  const approval = ctx.db
    .prepare(
      `SELECT a.decision, a.reason, a.created_at AS createdAt, u.display_name AS reviewer
       FROM visit_approvals a JOIN users u ON u.id = a.reviewer_user_id WHERE a.visit_id = ?`,
    )
    .get(id);
  const passes = ctx.db
    .prepare(
      `SELECT p.id, p.pass_number AS passNumber, p.status, p.single_use AS singleUse, p.valid_from AS validFrom, p.valid_until AS validUntil,
              p.issued_at AS issuedAt, u.display_name AS issuedBy, p.revoked_at AS revokedAt, p.revoked_reason AS revokedReason,
              p.entry_used_at AS entryUsedAt, p.exit_used_at AS exitUsedAt
       FROM visit_passes p LEFT JOIN users u ON u.id = p.issued_by WHERE p.visit_id = ? ORDER BY p.id DESC`,
    )
    .all(id);
  const events = subjectHistory(ctx, 'VISITOR', id);
  return { ...visit, history, approval: approval ?? null, passes, events, permissions: visitPermissions(ctx, row) };
}

function visitPermissions(ctx: Ctx, v: VisitRow) {
  const { actor, db } = ctx;
  const settings = getSettings(db, v.organization_id);
  const transitions = settings['visit.transitions'];
  const awaiting = VISIT_AWAITING_AUTHORIZATION.includes(v.status);
  const selfBlocked = !settings['visit.allowSelfApproval'] && v.created_by === actor.userId;
  const ofUnit = actsForUnit(actor, v.host_unit_id);
  const isOwner = v.host_user_id === actor.userId || v.created_by === actor.userId || ofUnit;
  const decider = isDecider(ctx, v);
  return {
    canApprove: awaiting && can(actor, 'visitors.approve') && decider && !selfBlocked && (transitions[v.status] ?? []).includes('APPROVED'),
    selfApprovalBlocked: awaiting && decider && selfBlocked,
    canAcknowledge: v.status === 'HOST_NOTIFIED' && (v.host_user_id === actor.userId || ofUnit || can(actor, 'visitors.manage')),
    canSecurityCheck: v.status === 'APPROVED' && v.requires_security_check === 1 && !v.security_checked_at && can(actor, 'visitors.security_check'),
    canCancel: (transitions[v.status] ?? []).includes('CANCELLED') && (isOwner || can(actor, 'visitors.manage')),
    canViewPass: canSeePassToken(actor, v),
  };
}

export async function getPassView(ctx: Ctx, visitId: number) {
  requirePerm(ctx.actor, 'visitors.view', 'visitors.view_all');
  const v = loadVisitRow(ctx, visitId);
  if (!canSeePassToken(ctx.actor, v)) throw forbidden('Only the host, the person who registered the visit, the approver or the site office can display this pass.');
  const pass = ctx.db
    .prepare("SELECT * FROM visit_passes WHERE visit_id = ? AND status IN ('ACTIVE','USED','EXPIRED') ORDER BY id DESC LIMIT 1")
    .get(visitId) as Record<string, any> | undefined;
  if (!pass) throw notFound('Pass');
  const visit = ctx.db.prepare(`${visitSelect(ctx)} WHERE v.id = ?`).get(visitId) as Record<string, any>;
  const token = makeAccessToken('VISIT_PASS', pass.token_nonce, ctx.config.tokenSecret);
  const qrSvg = await QRCode.toString(token, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 240 });
  return {
    passNumber: pass.pass_number,
    status: pass.status,
    singleUse: pass.single_use === 1,
    validFrom: pass.valid_from,
    validUntil: pass.valid_until,
    visitReference: visit.reference,
    visitorName: visit.visitorName,
    visitorCompany: visit.visitorCompany,
    hostName: visit.hostName,
    locationName: visit.locationName,
    destination: visit.destination,
    visitStatus: visit.status,
    token,
    qrSvg,
    simulated: true,
  };
}

// ---------------------------------------------------------------------------
// Create request
// ---------------------------------------------------------------------------

const visitorInput = z.object({
  fullName: zText(120),
  company: zOptText(120),
  phone: zPhone,
  email: zEmail,
});

const vehicleInput = z
  .object({
    registration: z.string().trim().min(4).max(20),
    category: z.string().trim().max(40).optional(),
    makeModel: z.string().trim().max(80).optional(),
  })
  .optional()
  .nullable();

const createSchema = z.object({
  locationId: z.coerce.number().int().positive(),
  visitorId: z.coerce.number().int().positive().optional(),
  visitor: visitorInput.optional(),
  /** The unit visited; required at sites with units. A host invites for its own unit (the default). */
  hostUnitId: z.coerce.number().int().positive().optional().nullable(),
  hostUserId: z.coerce.number().int().positive().optional().nullable(),
  hostDepartment: zOptText(120),
  /** Optional: defaults to a host of the unit; not needed when the host invite is auto-approved. */
  approvingOfficerId: z.coerce.number().int().positive().optional().nullable(),
  purpose: zText(200),
  /** Defaults to the unit ("Flat A-1204, Tower A"). */
  destination: zOptText(120),
  visitDate: zDate,
  arrivalTime: zTime,
  departureTime: zTime,
  vehicle: vehicleInput,
  notes: zOptText(1000),
  requiresSecurityCheck: z.boolean().optional(),
});

/**
 * Visitor records the actor may reuse: those with a visit it may open at its
 * sites. Gate staff registering a walk-in (siteWide) reuse any visitor of a
 * visit at the gate's site. Details entered for other units or sites stay there.
 */
function knownVisitorSql(actor: Actor, siteWide: boolean): { sql: string; params: unknown[] } {
  const vis = siteWide ? { sql: '1', params: [] } : visibilityFilter(actor);
  return {
    sql: `EXISTS (SELECT 1 FROM visits v WHERE v.visitor_id = vr.id AND v.location_id IN (${actor.locationIds.map(() => '?').join(',') || 'NULL'}) AND ${vis.sql})`,
    params: [...actor.locationIds, ...vis.params],
  };
}

export function resolveVisitor(
  db: DB,
  actor: Actor,
  visitorId: number | undefined,
  visitor: z.infer<typeof visitorInput> | undefined,
  opts: { siteWide?: boolean } = {},
): number {
  const now = clock.nowIso();
  const known = knownVisitorSql(actor, opts.siteWide ?? false);
  if (visitorId) {
    if (!db.prepare(`SELECT vr.id FROM visitors vr WHERE vr.id = ? AND vr.organization_id = ? AND ${known.sql}`).get(visitorId, actor.orgId, ...known.params)) {
      throw notFound('Visitor');
    }
    if (visitor) {
      // Visitor administrators may correct details; other requesters may only fill in missing ones.
      const sql = can(actor, 'visitors.manage')
        ? 'UPDATE visitors SET company = COALESCE(?, company), phone = COALESCE(?, phone), email = COALESCE(?, email), updated_at = ? WHERE id = ?'
        : 'UPDATE visitors SET company = COALESCE(company, ?), phone = COALESCE(phone, ?), email = COALESCE(email, ?), updated_at = ? WHERE id = ?';
      db.prepare(sql).run(visitor.company, visitor.phone, visitor.email, now, visitorId);
    }
    return visitorId;
  }
  if (!visitor) throw badRequest('Visitor details are required');
  if (visitor.phone) {
    // Same name and phone: reuse only a record the actor can already see, so another
    // unit's or site's details (company, email) are never attached to this visit.
    const match = db
      .prepare(`SELECT vr.id FROM visitors vr WHERE vr.organization_id = ? AND vr.phone = ? AND lower(vr.full_name) = lower(?) AND ${known.sql} ORDER BY vr.id LIMIT 1`)
      .get(actor.orgId, visitor.phone, visitor.fullName, ...known.params) as { id: number } | undefined;
    if (match) return match.id;
  }
  const info = db
    .prepare('INSERT INTO visitors (organization_id, full_name, company, phone, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(actor.orgId, visitor.fullName, visitor.company, visitor.phone, visitor.email, now, now);
  return Number(info.lastInsertRowid);
}

function assertUserAtLocation(db: DB, orgId: number, userId: number, locationId: number, perm: string, label: string) {
  const u = db
    .prepare(
      `SELECT u.id FROM users u JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.permission_code = ?
       WHERE u.id = ? AND u.organization_id = ? AND u.is_active = 1
       AND (u.all_locations = 1 OR u.role_code IN ('SYSTEM_ADMIN','HQ_ADMIN','AUDITOR') OR EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = ?))`,
    )
    .get(perm, userId, orgId, locationId);
  if (!u) throw badRequest(`${label} must be an active user at this site`);
}

/** Accounts that see every visit at their sites, or act at the gate, choose any unit there. */
function siteWideVisitor(actor: Actor): boolean {
  return can(actor, 'visitors.view_all') || can(actor, 'visitors.manage') || can(actor, 'gate.operate');
}

/**
 * The unit a visit is for. Site staff pick a unit at the site; a host account
 * only ever invites for its own unit (another unit reads as "not found").
 */
function resolveVisitUnit(ctx: Ctx, locationId: number, hostUnitId: number | null | undefined): UnitRow | null {
  const { db, actor } = ctx;
  if (!siteWideVisitor(actor)) {
    if (hostUnitId && hostUnitId !== actor.unitId) throw notFound('Unit');
    const own = actor.unitId ? getUnitRow(db, actor.orgId, actor.unitId) : undefined;
    if (own && own.location_id !== locationId) throw notFound('Unit');
    if (!own && siteUsesUnits(db, locationId)) throw badRequest('Your account is not linked to a unit. Ask the site office to link it.');
    return own ?? null;
  }
  if (hostUnitId) return unitAtLocation(db, actor.orgId, hostUnitId, locationId);
  if (siteUsesUnits(db, locationId)) throw badRequest('hostUnitId: Select the unit being visited');
  return null;
}

/** A unit's visit is hosted by one of its host accounts (or, without one, by the site office). */
function resolveVisitHost(ctx: Ctx, unit: UnitRow | null, locationId: number, hostUserId: number | null | undefined): number {
  const { db, actor } = ctx;
  if (unit) {
    const hosts = unitHostIds(db, unit.id);
    if (hostUserId) {
      if (!hosts.includes(hostUserId)) throw badRequest('The host must be a host account of the unit.');
      return hostUserId;
    }
    if (actsForUnit(actor, unit.id)) return actor.userId!;
    return hosts[0] ?? siteOfficeUserId(db, actor.orgId, locationId) ?? actor.userId!;
  }
  const id = hostUserId ?? actor.userId!;
  assertUserAtLocation(db, actor.orgId, id, locationId, 'visitors.view', 'Host');
  return id;
}

/**
 * The approver: one chosen explicitly (who must approve visitors at the site: a
 * host of this unit or a member of the site staff, never a host of another unit),
 * or by default another host of the unit, else a member of the site staff who
 * approves visitors. When nobody can approve it in the app, the visit stays with
 * its host (the site office for a unit without an app account) and is decided at
 * the gate by intercom (decisionRoute GATE) — refused if intercom is turned off.
 */
function resolveApprover(ctx: Ctx, unit: UnitRow | null, locationId: number, hostUserId: number, approverId: number | null | undefined): number {
  const { db, actor } = ctx;
  if (approverId) {
    assertUserAtLocation(db, actor.orgId, approverId, locationId, 'visitors.approve', 'Approver');
    const a = db.prepare('SELECT unit_id FROM users WHERE id = ?').get(approverId) as { unit_id: number | null };
    if (a.unit_id != null && a.unit_id !== unit?.id) throw badRequest('The approver must be a host of the unit or a member of the site staff.');
    if (!selfApprovalAllowed(ctx) && approverId === actor.userId) throw badRequest('You cannot approve a visit you registered yourself. Select another approver.');
    return approverId;
  }
  if (!unit) throw badRequest('approvingOfficerId: Required');
  const chosen = defaultApprover(ctx, unit.id, locationId, hostUserId);
  if (chosen != null) return chosen;
  if (!getSettings(db, actor.orgId)['visit.allowIntercomConfirmation']) {
    throw badRequest(
      'approvingOfficerId: Nobody can approve this visit in the app (the unit has no other host account and no site staff member here approves visitors), and confirmation by intercom is turned off. Select an approver.',
    );
  }
  return hostUserId;
}

/** Record an approval decision on a visit and issue its pass (unless an ID check comes first). */
function recordApproval(ctx: Ctx, v: VisitRow, method: ApprovalMethod, reason: string, historyReason: string, extra: Record<string, string | number | null> = {}) {
  const { db, actor } = ctx;
  db.prepare("INSERT INTO visit_approvals (visit_id, decision, reason, reviewer_user_id, created_at) VALUES (?, 'APPROVED', ?, ?, ?)").run(v.id, reason || null, actor.userId, clock.nowIso());
  setVisitStatus(db, actor, v, 'APPROVED', historyReason, { approval_method: method, ...extra });
  const pass = v.requires_security_check !== 1 ? issuePass(db, actor, v) : null;
  audit(ctx, { action: 'visit.approve', entityType: 'visit', entityId: v.id, entityRef: v.reference, locationId: v.location_id, metadata: { reason: reason || undefined, method } });
  if (pass) audit(ctx, { action: 'visit.pass.issue', entityType: 'visit', entityId: v.id, entityRef: pass.passNumber, locationId: v.location_id });
  return pass;
}

export function createVisit(ctx: Ctx, body: unknown) {
  requirePerm(ctx.actor, 'visitors.create');
  const input = parse(createSchema, body);
  const { db, actor, config } = ctx;
  assertInScope(actor, input.locationId, 'Site');
  const tz = config.timezone;
  const today = localDate(clock.now(), tz);
  if (input.visitDate < today) throw badRequest('Visit date cannot be in the past');
  if (input.visitDate > addDays(today, 90)) throw badRequest('Visits can be requested up to 90 days ahead');
  const arrival = zonedToUtc(input.visitDate, input.arrivalTime, tz).toISOString();
  const departure = zonedToUtc(input.visitDate, input.departureTime, tz).toISOString();
  if (departure <= arrival) throw badRequest('Expected departure must be after expected arrival');
  if (departure <= clock.nowIso()) throw badRequest('Expected departure has already passed');
  const settings = getSettings(db, actor.orgId);
  const unit = resolveVisitUnit(ctx, input.locationId, input.hostUnitId);
  const destination = input.destination ?? (unit ? unitDestination(unit) : null);
  if (!destination) throw badRequest('destination: Required');
  const hostUserId = resolveVisitHost(ctx, unit, input.locationId, input.hostUserId);
  // A host inviting a guest to its own unit is the unit's decision already (when the organization allows it).
  const autoApprove = !!unit && actsForUnit(actor, unit.id) && settings['visit.autoApproveHostInvites'];
  const approverId = autoApprove ? actor.userId! : resolveApprover(ctx, unit, input.locationId, hostUserId, input.approvingOfficerId);

  return db.transaction(() => {
    const visitorId = resolveVisitor(db, actor, input.visitorId, input.visitor);
    const vehicleId = input.vehicle
      ? findOrCreateVehicle(ctx, {
          registration: input.vehicle.registration,
          category: input.vehicle.category,
          makeModel: input.vehicle.makeModel,
          ownerType: 'VISITOR',
          visitorId,
          locationId: input.locationId,
        })
      : null;
    const reference = nextRef(db, actor.orgId, REF.VISIT);
    const now = clock.nowIso();
    // A requester may add the security-verification step but never waive the organization-wide requirement.
    const requiresCheck = settings['visit.requireSecurityCheck'] || input.requiresSecurityCheck === true;
    const info = db
      .prepare(
        `INSERT INTO visits (organization_id, reference, location_id, visitor_id, source, host_user_id, host_department, approving_officer_id,
           purpose, destination, visit_date, expected_arrival, expected_departure, vehicle_id, notes, status, requires_security_check,
           host_unit_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'PRE_REGISTERED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXPECTED', ?, ?, ?, ?, ?)`,
      )
      .run(
        actor.orgId,
        reference,
        input.locationId,
        visitorId,
        hostUserId,
        input.hostDepartment ?? unit?.code ?? null,
        approverId,
        input.purpose,
        destination,
        input.visitDate,
        arrival,
        departure,
        vehicleId,
        input.notes,
        requiresCheck ? 1 : 0,
        unit?.id ?? null,
        actor.userId,
        now,
        now,
      );
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO visit_status_history (visit_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, NULL, 'EXPECTED', 'Visit registered', ?, ?)").run(
      id,
      actor.userId,
      now,
    );
    audit(ctx, {
      action: 'visit.request.create',
      entityType: 'visit',
      entityId: id,
      entityRef: reference,
      locationId: input.locationId,
      metadata: { visitDate: input.visitDate, approvingOfficerId: approverId, requiresSecurityCheck: requiresCheck, vehicle: vehicleId != null, unit: unit?.code ?? null, autoApproved: autoApprove },
    });
    const visitorName = (db.prepare('SELECT full_name FROM visitors WHERE id = ?').get(visitorId) as { full_name: string }).full_name;
    const v = db.prepare('SELECT * FROM visits WHERE id = ?').get(id) as VisitRow;
    const notified = new Set<number>([actor.userId!]);
    const route = autoApprove ? null : decisionRoute(ctx, id);
    if (autoApprove) {
      recordApproval(ctx, v, 'AUTO_HOST_INVITE', '', 'Approved automatically: host invite for own unit');
    } else if (route !== 'GATE') {
      // Only accounts that can decide are asked: every host of the unit that may, or the assigned approver.
      const deciders = (route === 'UNIT' ? unitApproverIds(db, v.host_unit_id).filter((u) => selfApprovalAllowed(ctx) || u !== v.created_by) : [approverId]).filter(
        (u) => !notified.has(u),
      );
      deciders.forEach((u) => notified.add(u));
      notify(db, {
        orgId: actor.orgId,
        userIds: deciders,
        locationId: input.locationId,
        type: 'VISIT_APPROVAL_REQUESTED',
        title: 'Visitor awaiting your approval',
        body: `${visitorName} on ${input.visitDate} (${input.arrivalTime}–${input.departureTime}) · ${input.purpose}${unit ? ` · ${unit.code}` : ''}. Ref ${reference}.`,
        link: `/visitors/${id}`,
        relatedType: 'visit',
        relatedId: id,
      });
    }
    if (!notified.has(hostUserId)) {
      notify(db, {
        orgId: actor.orgId,
        userIds: [hostUserId],
        locationId: input.locationId,
        type: 'VISIT_CREATED_FOR_HOST',
        title: 'A visitor has been registered for you',
        body: `${visitorName} on ${input.visitDate}${unit ? ` for ${unit.code}` : ''}. Ref ${reference}.${
          route === 'GATE' ? ' Nobody can approve it in the app: the guard confirms it with the unit by intercom when the visitor arrives.' : ''
        }`,
        link: `/visitors/${id}`,
        relatedType: 'visit',
        relatedId: id,
      });
    }
    const out = getVisit(ctx, id);
    return { ...out, pass: (out.passes as unknown[])[0] ?? null };
  })();
}

// ---------------------------------------------------------------------------
// Pass issuance
// ---------------------------------------------------------------------------

export function issuePass(db: DB, actor: Actor | null, v: VisitRow): { id: number; passNumber: string } {
  const settings = getSettings(db, v.organization_id);
  const existing = db.prepare("SELECT id FROM visit_passes WHERE visit_id = ? AND status = 'ACTIVE'").get(v.id);
  if (existing) throw conflict('An active pass already exists for this visit.', 'PASS_EXISTS');
  if (!['APPROVED'].includes(v.status)) throw unprocessable('Passes are only issued for approved visits.', 'NOT_APPROVED');
  const passCount = (db.prepare('SELECT COUNT(*) AS n FROM visit_passes WHERE visit_id = ?').get(v.id) as { n: number }).n;
  const passNumber = `${v.reference.replace('VR-', 'VP-')}${passCount ? `-${passCount + 1}` : ''}`;
  const validFrom = new Date(new Date(v.expected_arrival).getTime() - settings['visit.passEarlyMinutes'] * 60_000).toISOString();
  const validUntil = new Date(new Date(v.expected_departure).getTime() + settings['visit.passGraceMinutes'] * 60_000).toISOString();
  const now = clock.nowIso();
  const info = db
    .prepare(
      `INSERT INTO visit_passes (visit_id, pass_number, token_nonce, status, single_use, valid_from, valid_until, issued_by, issued_at)
       VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`,
    )
    .run(v.id, passNumber, newNonce(), settings['visit.passSingleUse'] ? 1 : 0, validFrom, validUntil, actor?.userId ?? null, now);
  const id = Number(info.lastInsertRowid);
  db.prepare("INSERT INTO visit_status_history (visit_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, 'APPROVED', 'APPROVED', ?, ?, ?)").run(
    v.id,
    `Digital pass ${passNumber} issued`,
    actor?.userId ?? null,
    now,
  );
  return { id, passNumber };
}

function revokeActivePass(db: DB, actor: Actor | null, visitId: number, reason: string): string | null {
  const pass = db.prepare("SELECT id, pass_number FROM visit_passes WHERE visit_id = ? AND status = 'ACTIVE'").get(visitId) as
    | { id: number; pass_number: string }
    | undefined;
  if (!pass) return null;
  db.prepare("UPDATE visit_passes SET status = 'REVOKED', revoked_at = ?, revoked_by = ?, revoked_reason = ? WHERE id = ?").run(
    clock.nowIso(),
    actor?.userId ?? null,
    reason,
    pass.id,
  );
  return pass.pass_number;
}

// ---------------------------------------------------------------------------
// Approval workflow
// ---------------------------------------------------------------------------

const decisionSchema = z.object({ reason: z.string().trim().max(1000).optional() });
const rejectSchema = z.object({ reason: z.string().trim().min(3, 'A rejection reason is required').max(1000) });

function assertCanDecide(ctx: Ctx, v: VisitRow) {
  requirePerm(ctx.actor, 'visitors.approve');
  const settings = getSettings(ctx.db, v.organization_id);
  if (!isDecider(ctx, v)) throw forbidden('This visit is assigned to another approver.');
  if (!settings['visit.allowSelfApproval'] && v.created_by === ctx.actor.userId) {
    throw forbidden('You cannot approve or decline a visit you registered yourself.');
  }
  if (ctx.db.prepare('SELECT 1 FROM visit_approvals WHERE visit_id = ?').get(v.id)) {
    throw conflict('A decision has already been recorded for this visit.', 'ALREADY_DECIDED');
  }
  if (!VISIT_AWAITING_AUTHORIZATION.includes(v.status)) {
    throw unprocessable(`The visit is ${VISIT_STATUS_INFO[v.status].label.toLowerCase()} and cannot be decided.`, 'INVALID_TRANSITION');
  }
}

export function approveVisit(ctx: Ctx, id: number, body: unknown) {
  const { reason } = parse(decisionSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const v = loadVisitRow(ctx, id);
    assertCanDecide(ctx, v);
    if (new Date(v.expected_departure).getTime() <= clock.nowMs()) {
      throw unprocessable('The requested visit window has already passed.', 'WINDOW_PASSED');
    }
    // A host of the unit answers for the unit; anyone else approving is the site staff.
    const method: ApprovalMethod = actsForUnit(actor, v.host_unit_id) || actor.role === 'HOST' ? 'HOST' : 'STAFF';
    const pass = recordApproval(ctx, v, method, reason ?? '', reason ? `Approved: ${reason}` : 'Approved');
    notify(db, {
      orgId: actor.orgId,
      userIds: visitParties(db, actor, v, v.created_by),
      locationId: v.location_id,
      type: 'VISIT_APPROVED',
      title: `Visit ${v.reference} approved`,
      body: pass ? `Digital pass ${pass.passNumber} is ready to share with the visitor.` : 'Approved. The pass will be issued after the required ID check.',
      link: `/visitors/${id}`,
      relatedType: 'visit',
      relatedId: id,
    });
    return getVisit(ctx, id);
  })();
}

export function rejectVisit(ctx: Ctx, id: number, body: unknown) {
  const { reason } = parse(rejectSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const v = loadVisitRow(ctx, id);
    assertCanDecide(ctx, v);
    db.prepare("INSERT INTO visit_approvals (visit_id, decision, reason, reviewer_user_id, created_at) VALUES (?, 'REJECTED', ?, ?, ?)").run(
      id,
      reason,
      actor.userId,
      clock.nowIso(),
    );
    setVisitStatus(db, actor, v, 'REJECTED', `Declined: ${reason}`);
    notify(db, {
      orgId: actor.orgId,
      userIds: visitParties(db, actor, v, v.created_by),
      locationId: v.location_id,
      type: 'VISIT_REJECTED',
      title: `Visit ${v.reference} declined`,
      body: reason,
      link: `/visitors/${id}`,
      relatedType: 'visit',
      relatedId: id,
    });
    audit(ctx, { action: 'visit.reject', entityType: 'visit', entityId: id, entityRef: v.reference, locationId: v.location_id, metadata: { reason } });
    return getVisit(ctx, id);
  })();
}

const noteSchema = z.object({ note: z.string().trim().min(3, 'A note is required').max(1000) });

export function completeSecurityCheck(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'visitors.security_check');
  const { note } = parse(noteSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const v = loadVisitRow(ctx, id);
    if (v.status !== 'APPROVED' || v.requires_security_check !== 1) throw unprocessable('No ID check is pending for this visit.', 'NOT_PENDING');
    if (v.security_checked_at) throw conflict('The ID check is already recorded.', 'ALREADY_DONE');
    const now = clock.nowIso();
    db.prepare('UPDATE visits SET security_checked_by = ?, security_checked_at = ?, security_check_note = ?, updated_at = ? WHERE id = ?').run(
      actor.userId,
      now,
      note,
      now,
      id,
    );
    const pass = issuePass(db, actor, v);
    notify(db, {
      orgId: actor.orgId,
      userIds: [v.host_user_id, v.created_by],
      locationId: v.location_id,
      type: 'VISIT_PASS_READY',
      title: `Pass ready for ${v.reference}`,
      body: `ID check recorded. Digital pass ${pass.passNumber} issued.`,
      link: `/visitors/${id}`,
      relatedType: 'visit',
      relatedId: id,
    });
    audit(ctx, { action: 'visit.security_check', entityType: 'visit', entityId: id, entityRef: v.reference, locationId: v.location_id, metadata: { note } });
    audit(ctx, { action: 'visit.pass.issue', entityType: 'visit', entityId: id, entityRef: pass.passNumber, locationId: v.location_id });
    return getVisit(ctx, id);
  })();
}

const cancelSchema = z.object({ reason: z.string().trim().min(3, 'A cancellation reason is required').max(1000) });

export function cancelVisit(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'visitors.create', 'visitors.manage');
  const { reason } = parse(cancelSchema, body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const v = loadVisitRow(ctx, id);
    const isOwner = v.host_user_id === actor.userId || v.created_by === actor.userId || actsForUnit(actor, v.host_unit_id);
    if (!isOwner && !can(actor, 'visitors.manage')) throw forbidden('Only the unit’s hosts, the person who registered the visit or the site office can cancel this visit.');
    setVisitStatus(db, actor, v, 'CANCELLED', `Cancelled: ${reason}`, { cancelled_reason: reason });
    const revoked = revokeActivePass(db, actor, id, `Visit cancelled: ${reason}`);
    audit(ctx, { action: 'visit.cancel', entityType: 'visit', entityId: id, entityRef: v.reference, locationId: v.location_id, metadata: { reason } });
    if (revoked) audit(ctx, { action: 'visit.pass.revoke', entityType: 'visit', entityId: id, entityRef: revoked, locationId: v.location_id, metadata: { reason } });
    if (v.approving_officer_id !== actor.userId) {
      notify(db, {
        orgId: actor.orgId,
        userIds: visitParties(db, actor, v, v.approving_officer_id),
        locationId: v.location_id,
        type: 'VISIT_CANCELLED',
        title: `Visit ${v.reference} cancelled`,
        body: reason,
        link: `/visitors/${id}`,
        relatedType: 'visit',
        relatedId: id,
      });
    }
    return getVisit(ctx, id);
  })();
}

export function acknowledgeArrival(ctx: Ctx, id: number) {
  requirePerm(ctx.actor, 'visitors.view', 'visitors.view_all');
  const { db, actor } = ctx;
  return db.transaction(() => {
    const v = loadVisitRow(ctx, id);
    if (v.host_user_id !== actor.userId && !actsForUnit(actor, v.host_unit_id) && !can(actor, 'visitors.manage')) {
      throw forbidden('Only the unit’s hosts can acknowledge this arrival.');
    }
    if (v.status !== 'HOST_NOTIFIED') throw unprocessable('There is no arrival waiting for the host.', 'INVALID_TRANSITION');
    const now = clock.nowIso();
    setVisitStatus(db, actor, v, 'WAITING', 'Host acknowledged arrival', { host_acknowledged_by: actor.userId, host_acknowledged_at: now });
    // Only an assigned approver who can decide is asked; the unit's own hosts already know, and a
    // visit nobody can approve in the app is confirmed by intercom at the gate.
    if (v.approving_officer_id !== actor.userId && decisionRoute(ctx, v.id) === 'APPROVER') {
      notify(db, {
        orgId: actor.orgId,
        userIds: [v.approving_officer_id],
        locationId: v.location_id,
        type: 'VISIT_APPROVAL_REQUESTED',
        title: 'Visitor at the gate needs your approval',
        body: `The host has seen visit ${v.reference}. The visitor is waiting at the gate.`,
        link: `/visitors/${id}`,
        relatedType: 'visit',
        relatedId: id,
      });
    }
    audit(ctx, { action: 'visit.host_acknowledge', entityType: 'visit', entityId: id, entityRef: v.reference, locationId: v.location_id });
    return getVisit(ctx, id);
  })();
}

// ---------------------------------------------------------------------------
// Gate-side visitor actions
// ---------------------------------------------------------------------------

/** Every host account of the unit is told (or, for a visit without a unit, its host). */
function notifyHostOfArrival(db: DB, actor: Actor, v: VisitRow, gateName: string) {
  const name = (db.prepare('SELECT full_name FROM visitors WHERE id = ?').get(v.visitor_id) as { full_name: string }).full_name;
  const hosts = unitHostIds(db, v.host_unit_id);
  notify(db, {
    orgId: actor.orgId,
    userIds: v.host_unit_id != null ? hosts : [v.host_user_id],
    locationId: v.location_id,
    type: 'VISITOR_ARRIVED',
    title: `${name} has arrived at ${gateName}`,
    // An approved visit has nothing left to acknowledge: the guard verifies the pass and records entry.
    body:
      v.status === 'APPROVED'
        ? `Visit ${v.reference} is approved. The visitor is at the gate for pass verification.`
        : `Please acknowledge visit ${v.reference}. The visitor is waiting at the gate.`,
    link: `/visitors/${v.id}`,
    relatedType: 'visit',
    relatedId: v.id,
  });
}

export function markArrived(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'gate.operate');
  const { gateId } = parse(z.object({ gateId: z.coerce.number().int().positive() }), body);
  const { db, actor } = ctx;
  return db.transaction(() => {
    const gate = loadGate(ctx, gateId);
    const v = db.prepare('SELECT * FROM visits WHERE id = ? AND organization_id = ?').get(id, actor.orgId) as (VisitRow & { arrived_at: string | null }) | undefined;
    if (!v || v.location_id !== gate.location_id) throw notFound('Visit');
    const now = clock.nowIso();
    if (v.status === 'EXPECTED') {
      setVisitStatus(db, actor, v, 'ARRIVED', `Arrived at ${gate.name}`, { arrived_at: now, arrived_gate_id: gate.id });
      setVisitStatus(db, actor, v, 'HOST_NOTIFIED', 'Host notified in-app');
      notifyHostOfArrival(db, actor, v, gate.name);
    } else if (v.status === 'APPROVED') {
      // Arrival is recorded once (walk-ins are registered on arrival): repeating it must not
      // notify the host or write the audit trail again.
      if (v.arrived_at) return gateVisitSummary(ctx, id);
      db.prepare('UPDATE visits SET arrived_at = ?, arrived_gate_id = ?, updated_at = ? WHERE id = ?').run(now, gate.id, now, id);
      notifyHostOfArrival(db, actor, v, gate.name);
    } else {
      throw unprocessable(`Visit is ${VISIT_STATUS_INFO[v.status].label.toLowerCase()}; arrival cannot be recorded.`, 'INVALID_TRANSITION');
    }
    audit(ctx, { action: 'visit.arrival', entityType: 'visit', entityId: id, entityRef: v.reference, locationId: v.location_id, metadata: { gate: gate.code } });
    return gateVisitSummary(ctx, id);
  })();
}

const walkInSchema = z.object({
  gateId: z.coerce.number().int().positive(),
  visitor: visitorInput,
  /** The unit visited (required at sites with units); every host account of the unit is notified. */
  hostUnitId: z.coerce.number().int().positive().optional().nullable(),
  hostUserId: z.coerce.number().int().positive().optional().nullable(),
  purpose: zText(200),
  destination: zOptText(120),
  departureTime: zTime,
  vehicle: vehicleInput,
  notes: zOptText(500),
});

/** Register a visitor who arrived without pre-registration. Entry still requires approval by the unit (or by intercom). */
export function registerWalkIn(ctx: Ctx, body: unknown) {
  requirePerm(ctx.actor, 'gate.operate');
  const input = parse(walkInSchema, body);
  const { db, actor, config } = ctx;
  const gate = loadGate(ctx, input.gateId);
  const unit = input.hostUnitId ? unitAtLocation(db, actor.orgId, input.hostUnitId, gate.location_id) : null;
  if (!unit && siteUsesUnits(db, gate.location_id)) throw badRequest('hostUnitId: Select the unit being visited');
  const hosts = unit ? unitHostIds(db, unit.id) : [];
  let hostUserId: number;
  let approverId: number;
  if (unit) {
    if (input.hostUserId && !hosts.includes(input.hostUserId)) throw badRequest('The host must be a host account of the unit.');
    // Without a host account the site office owns the request; the unit answers by intercom
    // (or a member of the site staff who approves visitors decides in the app).
    hostUserId = input.hostUserId ?? hosts[0] ?? siteOfficeUserId(db, actor.orgId, gate.location_id) ?? actor.userId!;
    approverId = defaultApprover(ctx, unit.id, gate.location_id, hostUserId) ?? hostUserId;
  } else {
    if (!input.hostUserId) throw badRequest('hostUserId: Required');
    assertUserAtLocation(db, actor.orgId, input.hostUserId, gate.location_id, 'visitors.approve', 'Host');
    hostUserId = approverId = input.hostUserId;
  }
  const destination = input.destination ?? (unit ? unitDestination(unit) : null);
  if (!destination) throw badRequest('destination: Required');
  const tz = config.timezone;
  const now = clock.now();
  const today = localDate(now, tz);
  const departure = zonedToUtc(today, input.departureTime, tz).toISOString();
  if (departure <= now.toISOString()) throw badRequest('Expected departure must be later today');
  return db.transaction(() => {
    const visitorId = resolveVisitor(db, { ...actor, locationIds: [gate.location_id] }, undefined, input.visitor, { siteWide: true });
    const vehicleId = input.vehicle
      ? findOrCreateVehicle(ctx, { registration: input.vehicle.registration, category: input.vehicle.category, makeModel: input.vehicle.makeModel, ownerType: 'VISITOR', visitorId, locationId: gate.location_id })
      : null;
    const reference = nextRef(db, actor.orgId, REF.VISIT);
    const nowIso = now.toISOString();
    const settings = getSettings(db, actor.orgId);
    const info = db
      .prepare(
        `INSERT INTO visits (organization_id, reference, location_id, visitor_id, source, host_user_id, host_department, approving_officer_id, purpose, destination,
           visit_date, expected_arrival, expected_departure, vehicle_id, notes, status, requires_security_check, arrived_at, arrived_gate_id,
           host_unit_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'WALK_IN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ARRIVED', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        actor.orgId,
        reference,
        gate.location_id,
        visitorId,
        hostUserId,
        unit?.code ?? null,
        approverId,
        input.purpose,
        destination,
        today,
        nowIso,
        departure,
        vehicleId,
        input.notes,
        settings['visit.requireSecurityCheck'] ? 1 : 0,
        nowIso,
        gate.id,
        unit?.id ?? null,
        actor.userId,
        nowIso,
        nowIso,
      );
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO visit_status_history (visit_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, NULL, 'ARRIVED', ?, ?, ?)").run(
      id,
      `Walk-in registered at ${gate.name}${unit ? ` for ${unit.code}` : ''}`,
      actor.userId,
      nowIso,
    );
    const v = db.prepare('SELECT * FROM visits WHERE id = ?').get(id) as VisitRow;
    const route = decisionRoute(ctx, id);
    setVisitStatus(
      db,
      actor,
      v,
      'HOST_NOTIFIED',
      route === 'GATE' ? 'Nobody can approve in the app; awaiting intercom confirmation' : route === 'APPROVER' ? 'Approver notified in-app' : unit ? 'Unit hosts notified in-app' : 'Host notified in-app',
    );
    notifyHostOfArrival(db, actor, v, gate.name);
    // The unit's hosts were just told; a site staff approver deciding for the unit is asked too.
    if (route === 'APPROVER' && unit) {
      notify(db, {
        orgId: actor.orgId,
        userIds: [approverId],
        locationId: gate.location_id,
        type: 'VISIT_APPROVAL_REQUESTED',
        title: 'Visitor at the gate needs your approval',
        body: `${input.visitor.fullName} is waiting at ${gate.name}${unit ? ` for ${unit.code}` : ''}. Ref ${reference}.`,
        link: `/visitors/${id}`,
        relatedType: 'visit',
        relatedId: id,
      });
    }
    audit(ctx, {
      action: 'visit.walk_in.register',
      entityType: 'visit',
      entityId: id,
      entityRef: reference,
      locationId: gate.location_id,
      metadata: { gate: gate.code, unit: unit?.code ?? null, hostsNotified: unit ? hosts.length : 1 },
    });
    return gateVisitSummary(ctx, id);
  })();
}

const intercomSchema = z.object({
  confirmedBy: z.string().trim().min(2, 'Name who confirmed (at least 2 characters)').max(80),
  note: zOptText(500),
  gateId: z.coerce.number().int().positive().optional(),
});

/**
 * The unit confirmed a visitor by intercom or phone (no app account, or nobody
 * answered in the app). An explicit, audited approval naming who confirmed it —
 * never a bypass: it is refused when the organization turns it off, only for a
 * visitor waiting at the guard's own site, and only once.
 */
export function confirmIntercom(ctx: Ctx, id: number, body: unknown) {
  requirePerm(ctx.actor, 'gate.operate');
  const input = parse(intercomSchema, body);
  const { db, actor } = ctx;
  if (!getSettings(db, actor.orgId)['visit.allowIntercomConfirmation']) {
    throw forbidden('Confirmation by intercom or phone is turned off. The unit must approve in the app.', 'INTERCOM_DISABLED');
  }
  return db.transaction(() => {
    const v = db.prepare('SELECT * FROM visits WHERE id = ? AND organization_id = ?').get(id, actor.orgId) as VisitRow | undefined;
    if (!v || !inScope(actor, v.location_id)) throw notFound('Visit');
    const gate = input.gateId ? loadGate(ctx, input.gateId) : null;
    if (gate && gate.location_id !== v.location_id) throw notFound('Visit');
    if (db.prepare('SELECT 1 FROM visit_approvals WHERE visit_id = ?').get(v.id)) throw conflict('A decision has already been recorded for this visit.', 'ALREADY_DECIDED');
    if (!['ARRIVED', 'HOST_NOTIFIED', 'WAITING'].includes(v.status)) {
      throw unprocessable(`The visit is ${VISIT_STATUS_INFO[v.status].label.toLowerCase()}; only a visitor waiting at the gate can be confirmed by intercom.`, 'INVALID_TRANSITION');
    }
    if (new Date(v.expected_departure).getTime() <= clock.nowMs()) throw unprocessable('The requested visit window has already passed.', 'WINDOW_PASSED');
    const reason = `Confirmed by intercom / phone with ${input.confirmedBy}${input.note ? `: ${input.note}` : ''}`;
    const pass = recordApproval(ctx, v, 'INTERCOM', reason, `Approved after intercom confirmation with ${input.confirmedBy}`, { intercom_confirmed_by: input.confirmedBy });
    audit(ctx, {
      action: 'visit.intercom_confirm',
      entityType: 'visit',
      entityId: v.id,
      entityRef: v.reference,
      locationId: v.location_id,
      metadata: { confirmedBy: input.confirmedBy, note: input.note, gate: gate?.code ?? null },
    });
    notify(db, {
      orgId: actor.orgId,
      userIds: visitParties(db, actor, v),
      locationId: v.location_id,
      type: 'VISIT_APPROVED',
      title: `Visit ${v.reference} approved by intercom`,
      body: `${input.confirmedBy} confirmed the visitor by intercom or phone at the gate.${pass ? ` Pass ${pass.passNumber} issued.` : ''}`,
      link: `/visitors/${v.id}`,
      relatedType: 'visit',
      relatedId: v.id,
    });
    return { ...gateVisitSummary(ctx, v.id), passNumber: pass?.passNumber ?? null };
  })();
}

/** What the gate needs about a visit, including who can decide it (GATE: confirm by intercom). */
function gateVisitCols(ctx: Ctx): string {
  return `v.id, v.reference, v.status, v.source, vr.full_name AS visitorName, vr.company AS visitorCompany, h.display_name AS hostName,
    v.destination, v.purpose, v.expected_arrival AS expectedArrival, v.expected_departure AS expectedDeparture, v.arrived_at AS arrivedAt,
    v.host_unit_id AS hostUnitId, hu.code AS hostUnitCode, hu.occupant_name AS hostUnitOccupant, v.approval_method AS approvalMethod,
    v.intercom_confirmed_by AS intercomConfirmedBy,
    (SELECT COUNT(*) FROM users uh WHERE uh.unit_id = v.host_unit_id AND uh.is_active = 1) AS unitHostCount,
    ${decisionRouteSql(selfApprovalAllowed(ctx))} AS decisionRoute`;
}

const GATE_VISIT_FROM = `FROM visits v JOIN visitors vr ON vr.id = v.visitor_id JOIN users h ON h.id = v.host_user_id
       JOIN users ao ON ao.id = v.approving_officer_id LEFT JOIN units hu ON hu.id = v.host_unit_id`;

export function gateVisitSummary(ctx: Ctx, id: number) {
  return ctx.db
    .prepare(`SELECT ${gateVisitCols(ctx)}, ve.display_registration AS vehicleRegistration ${GATE_VISIT_FROM} LEFT JOIN vehicles ve ON ve.id = v.vehicle_id WHERE v.id = ?`)
    .get(id) as Record<string, unknown>;
}

/** Today's visitor queue for a gate (minimal fields for guards). */
export function gateVisitorQueue(ctx: Ctx, gateId: number) {
  requirePerm(ctx.actor, 'gate.operate');
  const gate = loadGate(ctx, gateId);
  const today = localDate(clock.now(), ctx.config.timezone);
  return ctx.db
    .prepare(
      `SELECT ${gateVisitCols(ctx)} ${GATE_VISIT_FROM}
       WHERE v.location_id = ? AND v.organization_id = ?
         AND (v.status IN ('ARRIVED','HOST_NOTIFIED','WAITING','INSIDE','OVERDUE') OR (v.visit_date = ? AND v.status IN ('EXPECTED','APPROVED')))
       ORDER BY CASE v.status WHEN 'OVERDUE' THEN 0 WHEN 'HOST_NOTIFIED' THEN 1 WHEN 'WAITING' THEN 2 WHEN 'ARRIVED' THEN 3 WHEN 'APPROVED' THEN 4 WHEN 'EXPECTED' THEN 5 ELSE 6 END,
                v.expected_arrival LIMIT 100`,
    )
    .all(gate.location_id, ctx.actor.orgId, today);
}

// ---------------------------------------------------------------------------
// Waiting list
// ---------------------------------------------------------------------------

const waitingQuery = z.object({ locationId: z.coerce.number().int().positive().optional(), date: zDate.optional() });

export function waitingList(ctx: Ctx, raw: unknown) {
  requirePerm(ctx.actor, 'visitors.view', 'visitors.view_all');
  const q = parse(waitingQuery, raw);
  const scope = sqlIn('v.location_id', scopeIds(ctx.actor, q.locationId));
  const vis = visibilityFilter(ctx.actor);
  const tz = ctx.config.timezone;
  const date = q.date ?? localDate(clock.now(), tz);
  const [dayStart, dayEnd] = dateRangeToUtc(date, date, tz);
  const base = `${visitSelect(ctx)} WHERE ${scope.sql} AND ${vis.sql} AND v.organization_id = ?`;
  const params = [...scope.params, ...vis.params, ctx.actor.orgId];
  const group = (cond: string, extra: unknown[] = []) =>
    ctx.db.prepare(`${base} AND ${cond} ORDER BY v.expected_arrival LIMIT 100`).all(...params, ...extra) as Record<string, unknown>[];
  const groups = {
    expected: group("v.status = 'EXPECTED' AND v.visit_date = ?", [date]),
    arrived: group("v.status = 'ARRIVED'"),
    awaitingAuthorization: group(`v.status IN (${VISIT_AWAITING_AUTHORIZATION.map((s) => `'${s}'`).join(',')}) AND (v.visit_date = ? OR v.status <> 'EXPECTED')`, [date]),
    awaitingHostAcknowledgement: group("v.status = 'HOST_NOTIFIED'"),
    approvedNotInside: group("v.status = 'APPROVED' AND v.visit_date = ?", [date]),
    inside: group("v.status = 'INSIDE'"),
    overdue: group("v.status = 'OVERDUE'"),
    completed: group("v.status = 'EXITED' AND v.exited_at >= ? AND v.exited_at < ?", [dayStart, dayEnd]),
  };
  return {
    date,
    generatedAt: clock.nowIso(),
    counts: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])),
    groups,
  };
}

/**
 * Which accounts a lookup may list. Site staff see every account at the site,
 * or one unit's hosts plus the site staff when a unit is given; a host account
 * sees only its own unit's hosts and the site staff — never another unit's.
 */
function accountScope(ctx: Ctx, locationId: number, unitId: number | null | undefined): { sql: string; params: unknown[] } {
  if (!siteWideVisitor(ctx.actor)) {
    return ctx.actor.unitId ? { sql: '(u.unit_id IS NULL OR u.unit_id = ?)', params: [ctx.actor.unitId] } : { sql: 'u.unit_id IS NULL', params: [] };
  }
  if (!unitId) return { sql: '1', params: [] };
  unitAtLocation(ctx.db, ctx.actor.orgId, unitId, locationId);
  return { sql: '(u.unit_id IS NULL OR u.unit_id = ?)', params: [unitId] };
}

export function eligibleApprovers(ctx: Ctx, locationId: number, unitId?: number | null) {
  requirePerm(ctx.actor, 'visitors.create', 'visitors.manage', 'gate.operate');
  if (!inScope(ctx.actor, locationId)) throw notFound('Site');
  const f = accountScope(ctx, locationId, unitId);
  return ctx.db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.designation, u.department, u.unit_id AS unitId, un.code AS unitCode FROM users u
       JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.permission_code = 'visitors.approve'
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.organization_id = ? AND u.is_active = 1 AND ${f.sql}
         AND EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = ?)
       ORDER BY u.unit_id IS NULL, u.display_name`,
    )
    .all(ctx.actor.orgId, ...f.params, locationId);
}

export function eligibleHosts(ctx: Ctx, locationId: number, unitId?: number | null) {
  requirePerm(ctx.actor, 'visitors.create', 'visitors.manage', 'gate.operate');
  if (!inScope(ctx.actor, locationId)) throw notFound('Site');
  const f = accountScope(ctx, locationId, unitId);
  return ctx.db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.designation, u.department, u.unit_id AS unitId, un.code AS unitCode FROM users u
       JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.permission_code = 'visitors.view'
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.organization_id = ? AND u.is_active = 1 AND u.role_code IN ('HOST','LOCATION_ADMIN') AND ${f.sql}
         AND EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = ?)
       ORDER BY u.unit_id IS NULL, u.display_name`,
    )
    .all(ctx.actor.orgId, ...f.params, locationId);
}

export function searchVisitors(ctx: Ctx, q: string) {
  requirePerm(ctx.actor, 'visitors.create');
  if (q.trim().length < 2) return [];
  const like = likeParam(q.trim());
  const ids = ctx.actor.locationIds;
  if (!ids.length) return [];
  // Only visitors reachable through visits this user may open are searchable.
  const vis = visibilityFilter(ctx.actor);
  const inScope = `v.visitor_id = vr.id AND v.location_id IN (${ids.map(() => '?').join(',')}) AND ${vis.sql}`;
  return ctx.db
    .prepare(
      `SELECT vr.id, vr.full_name AS fullName, vr.company, vr.phone, vr.email,
              (SELECT MAX(v.visit_date) FROM visits v WHERE ${inScope}) AS lastVisit,
              (SELECT COUNT(*) FROM visits v WHERE ${inScope}) AS visitCount
       FROM visitors vr WHERE vr.organization_id = ?
         AND (vr.full_name LIKE ? ESCAPE '\\' OR vr.phone LIKE ? ESCAPE '\\' OR vr.company LIKE ? ESCAPE '\\')
         AND EXISTS (SELECT 1 FROM visits v WHERE ${inScope})
       ORDER BY vr.full_name LIMIT 10`,
    )
    .all(...ids, ...vis.params, ...ids, ...vis.params, ctx.actor.orgId, like, like, like, ...ids, ...vis.params);
}

export type { VisitStatus };
