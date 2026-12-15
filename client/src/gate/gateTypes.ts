import { VISIT_STATUS_INFO, type ApprovalMethod, type DeliveryStatus, type SiteType, type Tone, type VisitDecisionRoute, type VisitStatus } from '../../../shared/constants';
import { unitLabel } from '../lib/format';

/**
 * Gate-only shapes and wording. The gate API returns a narrower set of fields than the
 * management screens (GET /gate/:gateId/visitors, /deliveries), so they are typed here.
 */

/** A row of GET /api/gate/:gateId/visitors, and the summary returned by walk-in, arrive and confirm-intercom. */
export interface GateVisit {
  id: number;
  reference: string;
  status: VisitStatus;
  source: 'WALK_IN' | 'PRE_REGISTERED' | string;
  visitorName: string;
  visitorCompany: string | null;
  /** The inviting host account, or the site office for a unit without an app account. */
  hostName: string | null;
  destination: string | null;
  purpose: string | null;
  expectedArrival: string | null;
  expectedDeparture: string | null;
  arrivedAt: string | null;
  hostUnitId: number | null;
  hostUnitCode: string | null;
  hostUnitOccupant: string | null;
  approvalMethod: ApprovalMethod | null;
  intercomConfirmedBy: string | null;
  /** Active host (app) accounts of the unit; 0 means the unit can only be reached by intercom. */
  unitHostCount: number;
  /** Who can decide now: the unit in the app, an approver in the app, or the gate by intercom. Null once decided. */
  decisionRoute: VisitDecisionRoute | null;
  vehicleRegistration?: string | null;
  /** Only in the confirm-intercom response. */
  passNumber?: string | null;
}

/** A row of GET /api/gate/:gateId/deliveries (the delivery list select). */
export interface GateDelivery {
  id: number;
  reference: string;
  status: DeliveryStatus;
  category: string;
  company: string;
  courierName: string;
  vehicleRegistration: string | null;
  recipientName: string | null;
  recipientUserName: string | null;
  recipientDepartment: string | null;
  recipientUnitId: number | null;
  recipientUnitCode: string | null;
  recipientUnitOccupant: string | null;
  description: string;
  itemCount: number;
  arrivedAt: string | null;
  departedAt: string | null;
  receivedAt: string | null;
  heldAtGate: number | boolean | null;
  collectedAt: string | null;
  collectedByName: string | null;
  presenceState: 'INSIDE' | 'OUTSIDE' | null;
  createdBy: string | null;
  notes: string | null;
}

/** permissions of GET /api/deliveries/:id, for the caller. */
export interface DeliveryPermissions {
  canAuthorize: boolean;
  canReject: boolean;
  canHoldAtGate: boolean;
  canCollect: boolean;
  canAcknowledge: boolean;
  canCancel: boolean;
}

/** Link to verify a visit by its reference and record the movement, then come back to the queue. */
export const visitVerifyLink = (reference: string, action: 'ENTRY' | 'EXIT') => `/gate/verify/visitor?input=${encodeURIComponent(reference)}&method=REFERENCE&action=${action}&return=/gate/visitors`;

/** Visit statuses in which the visitor is at the gate and the unit has not decided yet. */
export const AT_GATE_UNDECIDED: VisitStatus[] = ['ARRIVED', 'HOST_NOTIFIED', 'WAITING'];

/** "flat", "office" or "unit", for the gate's site. */
export function unitNoun(siteType?: SiteType | null): string {
  if (siteType === 'RESIDENTIAL') return 'flat or villa';
  if (siteType === 'COMMERCIAL') return 'office';
  return 'flat, office or shop';
}

/** Search hint for the unit lookup, worded for the site. */
export function unitSearchHint(siteType?: SiteType | null): string {
  if (siteType === 'RESIDENTIAL') return 'Type the flat or villa number (A-1204 or a1204) or the family name.';
  if (siteType === 'COMMERCIAL') return 'Type the office number (B2-305) or the company name.';
  return 'Type the unit number (A-1204, S-04) or the occupant’s name.';
}

/** "A-1204 · Mehta family" for a visit, or null when the visit has no unit (older records). */
export function visitUnitLabel(v: Pick<GateVisit, 'hostUnitCode' | 'hostUnitOccupant'>): string | null {
  return v.hostUnitCode ? unitLabel(v.hostUnitCode, v.hostUnitOccupant) : null;
}

export function deliveryUnitLabel(d: Pick<GateDelivery, 'recipientUnitCode' | 'recipientUnitOccupant'>): string | null {
  return d.recipientUnitCode ? unitLabel(d.recipientUnitCode, d.recipientUnitOccupant) : null;
}

/**
 * What the guard is waiting for on a visit at the gate, from the server's decisionRoute:
 * the unit in the app, the site office in the app, or nobody in the app (confirm by intercom).
 */
export function decisionText(v: Pick<GateVisit, 'status' | 'decisionRoute' | 'unitHostCount' | 'hostUnitCode'>): string | null {
  if (!AT_GATE_UNDECIDED.includes(v.status) && v.status !== 'EXPECTED') return null;
  const unit = v.hostUnitCode ? 'the unit' : 'the host';
  switch (v.decisionRoute) {
    case 'UNIT':
      if (v.status === 'WAITING') return `Seen by ${unit} in the app. Waiting for their decision.`;
      if (v.status === 'EXPECTED') return `Not approved yet. ${unit === 'the unit' ? 'The unit decides' : 'The host decides'} in the app.`;
      return `Waiting for ${unit} to approve in the app${v.unitHostCount > 0 ? ` (${v.unitHostCount} app account${v.unitHostCount === 1 ? '' : 's'} notified)` : ''}.`;
    case 'APPROVER':
      return 'Waiting for the site office to approve in the app.';
    case 'GATE':
      return v.status === 'EXPECTED'
        ? 'No app account can approve this visit. When the visitor arrives, confirm with the unit by intercom.'
        : 'No app account can approve this visit. Confirm with the unit by intercom or phone.';
    default:
      return v.status === 'EXPECTED' ? 'Not approved yet. Entry is not permitted.' : 'Waiting for a decision.';
  }
}

/**
 * The status label a guard sees for a visit. "Host Notified" is misleading at the gate when
 * nobody can approve in the app (decisionRoute GATE) or when the site office decides, so those
 * read "At the gate" and "Site office asked"; a unit's walk-in reads "Unit notified".
 */
export function gateVisitStatus(v: Pick<GateVisit, 'status' | 'decisionRoute' | 'hostUnitCode'>): { label: string; tone: Tone } {
  const info = VISIT_STATUS_INFO[v.status] ?? { label: v.status, tone: 'neutral' as Tone };
  if (AT_GATE_UNDECIDED.includes(v.status)) {
    if (v.decisionRoute === 'GATE') return { label: 'At the gate', tone: 'warning' };
    if (v.decisionRoute === 'APPROVER' && v.status === 'HOST_NOTIFIED') return { label: 'Site office asked', tone: 'warning' };
    if (v.decisionRoute === 'UNIT' && v.status === 'HOST_NOTIFIED' && v.hostUnitCode) return { label: 'Unit notified', tone: 'warning' };
  }
  return { label: info.label, tone: info.tone };
}

/** Who approved a visit, in a sentence for the guard ("Approved by the unit in the app."). */
export function approvedByText(v: Pick<GateVisit, 'approvalMethod' | 'intercomConfirmedBy' | 'hostUnitCode'>): string {
  const party = v.hostUnitCode ? 'the unit' : 'the host';
  switch (v.approvalMethod) {
    case 'INTERCOM':
      return `Approved after intercom confirmation with ${v.intercomConfirmedBy ?? party}.`;
    case 'STAFF':
      return 'Approved by the site office.';
    case 'AUTO_HOST_INVITE':
      return `Approved through ${party === 'the unit' ? 'the unit’s' : 'the host’s'} invitation.`;
    case 'HOST':
      return `Approved by ${party} in the app.`;
    default:
      return 'Approved.';
  }
}
