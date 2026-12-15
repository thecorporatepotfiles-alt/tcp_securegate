import type { Ctx } from '../auth/context.js';
import { requirePerm } from '../auth/context.js';
import { clock } from '../clock.js';
import { notFound } from '../lib/errors.js';
import { makeAccessToken } from '../lib/crypto.js';
import { localDate, localTime, zonedParts } from '../lib/time.js';
import { loadGate } from './verification.js';
import { RESULT_INFO, type ResultCode } from '../../../shared/constants.js';

interface Sample {
  mode: 'PERSONNEL' | 'VISITOR' | 'CONTRACTOR' | 'TEMPORARY' | 'VEHICLE' | 'DELIVERY';
  method: 'QR' | 'MOCK_READER' | 'REFERENCE' | 'PLATE';
  label: string;
  expected: string;
  input: string;
}

/** The label the gate screen shows for a result; samples advertise exactly what verification will return. */
const label = (code: ResultCode) => RESULT_INFO[code].label;

/**
 * Demo-only "simulated scanner" samples, derived live from the database so
 * they stay meaningful as the demo progresses. They are drawn from the
 * guard's site (except the deliberately wrong-site ones). Disabled outside
 * demo mode.
 */
export function demoSamples(ctx: Ctx, gateId: number): Sample[] {
  if (ctx.config.mode !== 'demo') throw notFound('Endpoint');
  requirePerm(ctx.actor, 'gate.operate');
  const gate = loadGate(ctx, gateId);
  const db = ctx.db;
  const secret = ctx.config.tokenSecret;
  const now = clock.nowIso();
  const today = localDate(clock.now(), ctx.config.timezone);
  const out: Sample[] = [];
  const add = (s: Sample | null) => s && out.push(s);
  const one = <T>(sql: string, ...p: unknown[]) => db.prepare(sql).get(...p) as T | undefined;

  // Visitor passes
  const validPass = one<{ nonce: string; name: string }>(
    `SELECT vp.token_nonce AS nonce, vr.full_name AS name FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id JOIN visitors vr ON vr.id = v.visitor_id
     WHERE v.location_id = ? AND v.status = 'APPROVED' AND vp.status = 'ACTIVE' AND vp.valid_from <= ? AND vp.valid_until > ? ORDER BY v.expected_arrival LIMIT 1`,
    gate.location_id, now, now,
  );
  if (validPass) add({ mode: 'VISITOR', method: 'QR', label: `Visitor pass — ${validPass.name}`, expected: label('VERIFIED'), input: makeAccessToken('VISIT_PASS', validPass.nonce, secret) });
  const insidePass = one<{ nonce: string; name: string }>(
    `SELECT vp.token_nonce AS nonce, vr.full_name AS name FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id JOIN visitors vr ON vr.id = v.visitor_id
     WHERE v.location_id = ? AND v.status IN ('INSIDE','OVERDUE') AND vp.status = 'ACTIVE' LIMIT 1`,
    gate.location_id,
  );
  if (insidePass) add({ mode: 'VISITOR', method: 'QR', label: `Visitor inside (exit) — ${insidePass.name}`, expected: `${label('VERIFIED')} (exit)`, input: makeAccessToken('VISIT_PASS', insidePass.nonce, secret) });
  const cancelled = one<{ nonce: string }>(
    `SELECT vp.token_nonce AS nonce FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id WHERE v.location_id = ? AND vp.status = 'REVOKED' LIMIT 1`,
    gate.location_id,
  );
  if (cancelled) add({ mode: 'VISITOR', method: 'QR', label: 'Cancelled visitor pass', expected: label('CANCELLED_PASS'), input: makeAccessToken('VISIT_PASS', cancelled.nonce, secret) });
  const expired = one<{ nonce: string }>(
    `SELECT vp.token_nonce AS nonce FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id WHERE v.location_id = ? AND (vp.status = 'EXPIRED' OR v.status = 'EXPIRED') LIMIT 1`,
    gate.location_id,
  );
  if (expired) add({ mode: 'VISITOR', method: 'QR', label: 'Expired visitor pass', expected: label('EXPIRED_PASS'), input: makeAccessToken('VISIT_PASS', expired.nonce, secret) });
  const used = one<{ nonce: string }>(
    `SELECT vp.token_nonce AS nonce FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id WHERE v.location_id = ? AND vp.status = 'USED' LIMIT 1`,
    gate.location_id,
  );
  if (used) add({ mode: 'VISITOR', method: 'QR', label: 'Single-use pass already used', expected: label('ALREADY_USED'), input: makeAccessToken('VISIT_PASS', used.nonce, secret) });
  const wrongLoc = one<{ nonce: string; loc: string }>(
    `SELECT vp.token_nonce AS nonce, l.name AS loc FROM visit_passes vp JOIN visits v ON v.id = vp.visit_id JOIN locations l ON l.id = v.location_id
     WHERE v.location_id <> ? AND v.organization_id = ? AND vp.status = 'ACTIVE' AND v.status = 'APPROVED' LIMIT 1`,
    gate.location_id,
    ctx.actor.orgId,
  );
  if (wrongLoc) add({ mode: 'VISITOR', method: 'QR', label: `Pass issued for ${wrongLoc.loc}`, expected: label('WRONG_LOCATION'), input: makeAccessToken('VISIT_PASS', wrongLoc.nonce, secret) });
  // Pre-registered visits first; otherwise a walk-in still waiting for the unit (in the app or by intercom).
  const pending = one<{ reference: string; unit: string | null }>(
    `SELECT v.reference, un.code AS unit FROM visits v LEFT JOIN units un ON un.id = v.host_unit_id
     WHERE v.location_id = ? AND v.status IN ('EXPECTED','ARRIVED','HOST_NOTIFIED','WAITING') AND v.visit_date = ?
     ORDER BY CASE v.status WHEN 'EXPECTED' THEN 0 WHEN 'WAITING' THEN 1 ELSE 2 END, v.id LIMIT 1`,
    gate.location_id,
    today,
  );
  if (pending) {
    add({ mode: 'VISITOR', method: 'REFERENCE', label: `Visit awaiting the unit’s approval (${pending.reference}${pending.unit ? `, ${pending.unit}` : ''})`, expected: label('NOT_APPROVED'), input: pending.reference });
  }
  add({ mode: 'VISITOR', method: 'QR', label: 'Forged / tampered QR code', expected: label('INVALID_PASS'), input: 'SGV1.AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' });

  // Residents', employees' and site staff's access cards
  // Labels name the holder only for this site's records; another site's people and units stay undisclosed.
  const cred = (where: string, text: string, expected: string, ...p: unknown[]) => {
    const row = one<{ n: string; name: string; unit: string | null; here: number }>(
      `SELECT c.credential_number AS n, p.full_name AS name, un.code AS unit,
              EXISTS (SELECT 1 FROM personnel_locations px WHERE px.personnel_id = p.id AND px.location_id = ${gate.location_id}) AS here
       FROM credentials c JOIN personnel p ON p.id = c.personnel_id
       LEFT JOIN units un ON un.id = p.unit_id WHERE ${where} ORDER BY c.id LIMIT 1`,
      ...p,
    );
    if (row) add({ mode: 'PERSONNEL', method: 'MOCK_READER', label: row.here ? `${text} — ${row.name}${row.unit ? ` (${row.unit})` : ''}` : text, expected, input: row.n });
  };
  cred(
    `c.status = 'ACTIVE' AND c.is_temporary = 0 AND p.status = 'ACTIVE' AND (p.access_valid_until IS NULL OR p.access_valid_until >= ?)
     AND (p.access_valid_from IS NULL OR p.access_valid_from <= ?) AND EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?)
     AND NOT EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id AND pr.state = 'INSIDE')`,
    'Resident or employee card (outside)', `${label('VERIFIED')} (entry)`, today, today, gate.location_id,
  );
  cred(
    `c.status = 'ACTIVE' AND p.status = 'ACTIVE' AND (p.access_valid_until IS NULL OR p.access_valid_until >= ?)
     AND EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id AND pr.state = 'INSIDE' AND pr.location_id = ?)
     AND EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?)`,
    'Card of someone inside', `${label('VERIFIED')} (exit)`, today, gate.location_id, gate.location_id,
  );
  // Samples are drawn from records associated with this gate's site.
  const here = 'EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?)';
  cred(`c.status = 'BLOCKED' AND ${here}`, 'Blocked card', label('BLOCKED_CREDENTIAL'), gate.location_id);
  cred(`c.status = 'LOST' AND ${here}`, 'Card reported lost', label('LOST_CREDENTIAL'), gate.location_id);
  cred(`c.status = 'ACTIVE' AND p.status = 'INACTIVE' AND ${here}`, 'Card of someone who moved out or left', label('INACTIVE_PERSONNEL'), gate.location_id);
  cred(`c.is_temporary = 1 AND (c.status = 'EXPIRED' OR c.valid_until <= ?) AND ${here}`, 'Expired temporary card', label('EXPIRED_CREDENTIAL'), now, gate.location_id);
  cred(`c.status = 'REPLACED' AND ${here}`, 'Replaced card', label('INACTIVE_CREDENTIAL'), gate.location_id);
  // A card otherwise valid (person's access and the card's validity current), so the site is what fails.
  cred(
    `c.status = 'ACTIVE' AND p.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM personnel_locations pl WHERE pl.personnel_id = p.id AND pl.location_id = ?)
     AND (p.access_valid_until IS NULL OR p.access_valid_until >= ?) AND (p.access_valid_from IS NULL OR p.access_valid_from <= ?)
     AND (c.valid_until IS NULL OR c.valid_until > ?)
     AND NOT EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'PERSONNEL' AND pr.subject_id = p.id AND pr.state = 'INSIDE')`,
    'Card from another site', label('WRONG_LOCATION'), gate.location_id, today, today, now,
  );
  add({ mode: 'PERSONNEL', method: 'MOCK_READER', label: 'Unknown card', expected: label('INVALID_CREDENTIAL'), input: 'RF-00000000' });

  // Staff & vendors: daily help, vendors, contractors
  const contractor = (where: string, text: string, expected: string, ...p: unknown[]) => {
    const row = one<{ nonce: string; name: string; purpose: string; here: number }>(
      `SELECT k.access_nonce AS nonce, k.full_name AS name, k.purpose, k.location_id = ${gate.location_id} AS here
       FROM contractors k JOIN contractor_companies cc ON cc.id = k.company_id
       WHERE ${where} ORDER BY k.id LIMIT 1`,
      ...p,
    );
    if (row) add({ mode: 'CONTRACTOR', method: 'QR', label: row.here ? `${text} — ${row.name} (${row.purpose})` : text, expected, input: makeAccessToken('CONTRACTOR', row.nonce, secret) });
  };
  const usable = "k.status = 'ACTIVE' AND cc.status = 'ACTIVE' AND k.valid_from <= ? AND k.valid_until >= ?";
  const zoned = zonedParts(clock.now(), ctx.config.timezone);
  const time = localTime(clock.now(), ctx.config.timezone);
  const withinHours = "k.window_start <= ? AND k.window_end >= ? AND substr(k.allowed_days, ? + 1, 1) = '1'";
  contractor(`k.location_id = ? AND ${usable} AND ${withinHours}`, 'Staff pass within permitted hours', label('VERIFIED'), gate.location_id, today, today, time, time, zoned.weekday);
  // Daily help serving units first; at sites without daily help, the service staff on another shift.
  const offHours = one<{ nonce: string; name: string; purpose: string; help: number }>(
    `SELECT k.access_nonce AS nonce, k.full_name AS name, k.purpose, EXISTS (SELECT 1 FROM contractor_units cu WHERE cu.contractor_id = k.id) AS help
     FROM contractors k JOIN contractor_companies cc ON cc.id = k.company_id
     WHERE k.location_id = ? AND k.category = 'SERVICE' AND ${usable} AND NOT (${withinHours}) ORDER BY help DESC, k.id LIMIT 1`,
    gate.location_id, today, today, time, time, zoned.weekday,
  );
  if (offHours) {
    add({
      mode: 'CONTRACTOR',
      method: 'QR',
      label: `${offHours.help ? 'Daily help' : 'Service staff'} outside permitted hours — ${offHours.name} (${offHours.purpose})`,
      expected: label('OUTSIDE_PERMITTED_HOURS'),
      input: makeAccessToken('CONTRACTOR', offHours.nonce, secret),
    });
  }
  contractor(`k.location_id <> ? AND k.organization_id = ? AND k.category = 'VENDOR' AND ${usable}`, 'Vendor registered at another site', label('WRONG_LOCATION'), gate.location_id, ctx.actor.orgId, today, today);
  contractor('k.location_id = ? AND k.valid_until < ?', 'Expired staff or vendor pass', label('EXPIRED_ACCESS'), gate.location_id, today);
  contractor("k.location_id = ? AND k.status <> 'ACTIVE'", 'Inactive staff or vendor record', label('INACTIVE_RECORD'), gate.location_id);

  // Temporary passes
  const ta = (where: string, text: string, expected: string, ...p: unknown[]) => {
    const row = one<{ nonce: string; name: string }>(`SELECT access_nonce AS nonce, holder_name AS name FROM temporary_access WHERE ${where} LIMIT 1`, ...p);
    if (row) add({ mode: 'TEMPORARY', method: 'QR', label: `${text} — ${row.name}`, expected, input: makeAccessToken('TEMPORARY_ACCESS', row.nonce, secret) });
  };
  ta("location_id = ? AND status = 'ACTIVE' AND valid_from <= ? AND valid_until > ?", 'Temporary pass', label('VERIFIED'), gate.location_id, now, now);
  ta("location_id = ? AND status = 'ACTIVE' AND valid_until <= ?", 'Expired temporary pass', label('EXPIRED_ACCESS'), gate.location_id, now);
  ta("location_id = ? AND status = 'REVOKED'", 'Revoked temporary pass', label('REVOKED_ACCESS'), gate.location_id);

  // Vehicles
  const veh = (where: string, text: string, expected: string, ...p: unknown[]) => {
    const row = one<{ reg: string; unit: string | null }>(
      `SELECT v.display_registration AS reg, CASE WHEN v.registered_location_id = ${gate.location_id} THEN un.code END AS unit
       FROM vehicles v LEFT JOIN units un ON un.id = v.unit_id WHERE ${where} ORDER BY v.id LIMIT 1`,
      ...p,
    );
    if (row) add({ mode: 'VEHICLE', method: 'PLATE', label: `${text} — ${row.reg}${row.unit ? ` (${row.unit})` : ''}`, expected, input: row.reg });
  };
  veh(
    "v.registered_location_id = ? AND v.authorization_status = 'AUTHORIZED' AND (v.authorized_until IS NULL OR v.authorized_until >= ?) AND NOT EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'VEHICLE' AND pr.subject_id = v.id AND pr.state = 'INSIDE')",
    'Resident or employee vehicle', `${label('VERIFIED')} (entry)`, gate.location_id, today,
  );
  veh("EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'VEHICLE' AND pr.subject_id = v.id AND pr.state = 'INSIDE' AND pr.location_id = ?)", 'Vehicle inside', `${label('VERIFIED')} (exit)`, gate.location_id);
  veh("v.organization_id = ? AND v.authorization_status = 'BLOCKED'", 'Blocked vehicle', label('BLOCKED_VEHICLE'), ctx.actor.orgId);
  veh("v.registered_location_id = ? AND v.authorization_status = 'PENDING' AND NOT EXISTS (SELECT 1 FROM visits x WHERE x.vehicle_id = v.id) AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.vehicle_id = v.id)", 'Vehicle pending registration', label('MANUAL_REVIEW_REQUIRED'), gate.location_id);
  add({ mode: 'VEHICLE', method: 'PLATE', label: 'Unregistered vehicle — DM 99 XY 0001', expected: label('UNREGISTERED_VEHICLE'), input: 'DM 99 XY 0001' });

  // Deliveries
  const del = one<{ reference: string; company: string; unit: string }>(
    "SELECT d.reference, d.company, d.recipient_department AS unit FROM deliveries d WHERE d.location_id = ? AND d.status = 'AUTHORIZED' AND NOT EXISTS (SELECT 1 FROM presence pr WHERE pr.subject_type = 'DELIVERY' AND pr.subject_id = d.id AND pr.state = 'INSIDE') ORDER BY d.id LIMIT 1",
    gate.location_id,
  );
  if (del) add({ mode: 'DELIVERY', method: 'REFERENCE', label: `Delivery allowed in — ${del.company} for ${del.unit}`, expected: label('VERIFIED'), input: del.reference });

  return out;
}
