import type { ApprovalMethod, DeliveryStatus, PersonType, SiteType, UnitStatus, UnitType, VehicleAuthStatus, VisitDecisionRoute, VisitStatus } from '../../../../shared/constants';
import type { UnitHostRef } from '../../lib/types';

/**
 * GET /api/me/home as the server sends it (host accounts only; others get 404).
 * Kept here, next to the screens that read it, with the fields the server added
 * after the first contract (decisionRoute, createdByName).
 */
export interface HomeVisit {
  id: number;
  reference: string;
  status: VisitStatus;
  source: 'PRE_REGISTERED' | 'WALK_IN' | string;
  visitorName: string;
  visitorCompany: string | null;
  purpose: string | null;
  visitDate: string;
  expectedArrival: string | null;
  expectedDeparture: string | null;
  arrivedAt: string | null;
  enteredAt: string | null;
  hostName: string | null;
  approvalMethod: ApprovalMethod | null;
  vehicleRegistration: string | null;
}

/** A visit of the unit that still needs a decision (EXPECTED, ARRIVED, HOST_NOTIFIED or WAITING). */
export interface HomePendingVisit extends HomeVisit {
  createdByName: string | null;
  /** Who decides now: any host of the unit (UNIT), the assigned approver (APPROVER), or the guard by intercom (GATE). */
  decisionRoute: VisitDecisionRoute | null;
  canDecide: boolean;
  canAcknowledge: boolean;
}

export interface HomeUpcomingVisit extends HomeVisit {
  hasPass: number | boolean;
}

export interface HomeDelivery {
  id: number;
  reference: string;
  status: DeliveryStatus;
  category: string | null;
  company: string | null;
  courierName: string | null;
  description: string | null;
  itemCount: number | null;
  arrivedAt: string | null;
  receivedAt: string | null;
  gateName: string | null;
  heldAtGate: number | boolean;
  collectedAt: string | null;
  canDecide: boolean;
  canHold: boolean;
  canCollect: boolean;
}

export interface HomeStaff {
  contractorId: number;
  name: string;
  role: string | null;
  category: string;
  companyName: string | null;
  status: string;
  windowStart: string | null;
  windowEnd: string | null;
  allowedDays: string | null;
  validUntil: string | null;
  inside: boolean;
  firstEntryAt: string | null;
  lastExitAt: string | null;
}

export interface HomeMember {
  id: number;
  name: string;
  personType: PersonType;
  relationship: string | null;
  memberCode: string;
  status: string;
  presence: 'INSIDE' | 'OUTSIDE';
}

export interface HomeVehicle {
  id: number;
  registration: string;
  category: string;
  makeModel: string | null;
  colour: string | null;
  parkingSlot: string | null;
  authorizationStatus: VehicleAuthStatus;
  presence: 'INSIDE' | 'OUTSIDE';
}

export interface HomeActivity {
  id: number;
  reference: string;
  eventType: 'ENTRY' | 'EXIT';
  subjectType: string;
  subjectId: number;
  category: string;
  subjectName: string | null;
  gateName: string | null;
  recordedAt: string;
  voided: number | boolean;
}

export interface HomeUnit {
  id: number;
  code: string;
  block: string;
  floor: number | null;
  unitType: UnitType;
  occupantName: string | null;
  status: UnitStatus;
  locationId: number;
  locationName: string;
  siteType: SiteType | null;
  parkingSlots: string | null;
}

export interface HomeData {
  unit: HomeUnit;
  hosts: UnitHostRef[];
  options: { autoApproveHostInvites: boolean; allowHoldAtGate: boolean };
  pendingApprovals: HomePendingVisit[];
  deliveriesAtGate: HomeDelivery[];
  upcomingVisits: HomeUpcomingVisit[];
  visitorsInside: HomeVisit[];
  staffToday: HomeStaff[];
  household: HomeMember[];
  vehicles: HomeVehicle[];
  recentActivity: HomeActivity[];
}

/** The query key of My home. Phase A's placeholder used the same key, so other screens may already invalidate it. */
export const HOME_KEY = ['me', 'home'] as const;

/** Offices and shops have a team; flats and villas a household. */
export const isWorkplace = (t?: UnitType | string | null) => t === 'OFFICE' || t === 'SHOP';
