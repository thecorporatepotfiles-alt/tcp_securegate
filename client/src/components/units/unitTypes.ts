import type { ApprovalMethod, DeliveryStatus, PersonType, SiteType, UnitStatus, UnitType, VehicleAuthStatus, VisitStatus } from '../../../../shared/constants';
import type { UnitHostRef } from '../../lib/types';

/**
 * GET /api/units/:id as the server sends it. Each linked section needs its own view permission
 * (or being the unit's own host): a section the caller may not see is null, and presenceState is
 * null without presence.view. A guard therefore gets the unit, its app accounts and counts only.
 */
export interface UnitView {
  id: number;
  code: string;
  block: string;
  floor: number | null;
  number: string;
  unitType: UnitType;
  occupantName: string | null;
  status: UnitStatus;
  locationId: number;
  locationName: string;
  siteType: SiteType | null;
  parkingSlots: string | null;
  notes: string | null;
  peopleCount: number;
  hostCount: number;
  vehicleCount: number;
  staffCount: number;
  createdAt?: string;
  updatedAt?: string;
  hosts: UnitHostRef[];
  canManage: boolean;
  people: UnitPerson[] | null;
  vehicles: UnitVehicle[] | null;
  staff: UnitStaff[] | null;
  recentVisits: UnitVisit[] | null;
  recentDeliveries: UnitDelivery[] | null;
}

export type Presence = 'INSIDE' | 'OUTSIDE' | null;

export interface UnitPerson {
  id: number;
  name: string;
  personType: PersonType;
  relationship: string | null;
  memberCode: string;
  status: string;
  presenceState: Presence;
}

export interface UnitVehicle {
  id: number;
  registration: string;
  category: string;
  makeModel: string | null;
  colour: string | null;
  parkingSlot: string | null;
  authorizationStatus: VehicleAuthStatus;
  presenceState: Presence;
}

export interface UnitStaff {
  id: number;
  reference: string;
  name: string;
  category: string;
  role: string | null;
  companyName: string | null;
  status: string;
  windowStart: string | null;
  windowEnd: string | null;
  allowedDays: string | null;
  validUntil: string | null;
  presenceState: Presence;
}

export interface UnitVisit {
  id: number;
  reference: string;
  visitorName: string;
  status: VisitStatus;
  source: 'PRE_REGISTERED' | 'WALK_IN' | string;
  visitDate: string;
  expectedArrival: string | null;
  approvalMethod: ApprovalMethod | null;
}

export interface UnitDelivery {
  id: number;
  reference: string;
  company: string | null;
  category: string | null;
  status: DeliveryStatus;
  arrivedAt: string | null;
  heldAtGate: number | boolean | null;
  collectedAt: string | null;
}

/** POST /api/units body; PATCH /api/units/:id takes the same fields without locationId. */
export interface UnitInput {
  locationId?: number;
  block: string;
  floor: number | null;
  number: string;
  code: string;
  unitType: UnitType;
  occupantName: string | null;
  status: UnitStatus;
  parkingSlots: string | null;
  notes: string | null;
}
