import type {
  ApprovalMethod,
  DeliveryStatus,
  LocationKind,
  Permission,
  PersonType,
  RoleCode,
  SiteType,
  UnitStatus,
  UnitType,
  VehicleAuthStatus,
  VisitStatus,
} from '../../../shared/constants';

// ---------------------------------------------------------------------------
// Session, configuration and sites
// ---------------------------------------------------------------------------

/** A one-click account on the demo sign-in page (GET /api/config), in the server's walkthrough order. */
export interface DemoAccount {
  username: string;
  displayName: string;
  role: RoleCode;
  roleName: string;
  designation: string | null;
  locationName: string | null;
  /** The host account's unit, e.g. "A-1204"; null for every other role. */
  unitCode?: string | null;
}

export interface AppConfigInfo {
  appName: string;
  mode: 'demo' | 'production';
  demo: boolean;
  demoBanner: string | null;
  timezone: string;
  sessionIdleMinutes: number;
  demoAccounts: DemoAccount[];
}

export interface GateInfo {
  id: number;
  locationId: number;
  code: string;
  name: string;
  gateType: string;
}

/** A site the user may act on (internally a "location"; kind HQ is the management office). */
export interface LocationInfo {
  id: number;
  code: string;
  name: string;
  kind: LocationKind;
  /** RESIDENTIAL, COMMERCIAL or MIXED for a site; null for the management office. */
  siteType?: SiteType | null;
  gates: GateInfo[];
}

export interface Me {
  user: {
    id: number;
    username: string;
    displayName: string;
    role: RoleCode;
    roleName: string;
    designation: string | null;
    department: string | null;
    isDemo: boolean;
    /** Host accounts: the unit they act for (users.unit_id). Null for staff accounts. */
    unitId?: number | null;
    /** Host accounts: the unit's display code, e.g. "A-1204" or "B2-305". */
    unitCode?: string | null;
    allLocations: boolean;
    primaryLocationId: number | null;
    assignedGateId: number | null;
  };
  permissions: Permission[];
  locations: LocationInfo[];
  options: {
    vehicleCategories: { code: string; label: string }[];
    deliveryCategories: { code: string; label: string }[];
    visitTransitions: Record<string, string[]>;
    requireSecurityCheck: boolean;
    manualReviewEligible: string[];
    verificationTtlSeconds: number;
  };
  session: { idleMinutes: number };
}

/** Untyped API row, for screens that only pass fields through to the view. */
export type Row = Record<string, any>;

// ---------------------------------------------------------------------------
// People (/api/personnel): residents, employees and site staff
// ---------------------------------------------------------------------------

/** A row of GET /api/personnel and the body of GET /api/personnel/:id. There is no rank, free-text unit or service number. */
export interface PersonRow {
  id: number;
  /** Member ID, unique per organization and immutable after creation. */
  memberCode: string;
  fullName: string;
  personType: PersonType;
  /** Residents and employees belong to a unit; site staff have none. */
  unitId: number | null;
  unitCode: string | null;
  unitBlock: string | null;
  unitOccupant: string | null;
  /** Owner, Tenant, Family member, Employee, or a site-staff role. */
  relationship: string | null;
  designation: string | null;
  /** Site staff: their team (e.g. Housekeeping). */
  department: string | null;
  locationId: number;
  locationName: string;
  status: 'ACTIVE' | 'INACTIVE' | string;
  statusReason?: string | null;
  accessValidFrom?: string | null;
  accessValidUntil?: string | null;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Masked number of the active access card, if any. */
  activeCredential?: string | null;
  presenceState?: 'INSIDE' | 'OUTSIDE' | null;
  presenceSince?: string | null;
  presenceLocation?: string | null;
}

/** GET /api/personnel/:id: the row plus authorized sites, cards, movement history and whether the caller may edit it. */
export interface PersonDetail extends PersonRow {
  authorizedLocations: { id: number; name: string; code: string }[];
  credentials: Row[];
  events: Row[];
  canManage: boolean;
}

/** POST /api/personnel body (PATCH takes the same fields except memberCode). */
export interface PersonInput {
  memberCode?: string;
  fullName: string;
  personType: PersonType;
  unitId?: number | null;
  relationship?: string | null;
  designation?: string | null;
  department?: string | null;
  locationId: number;
  authorizedLocationIds?: number[];
  accessValidFrom?: string | null;
  accessValidUntil?: string | null;
  notes?: string | null;
}

/** A match of GET /api/lookups/personnel?q (at least two characters). */
export interface PersonLookup {
  id: number;
  memberCode: string;
  name: string;
  personType: PersonType;
  unitId: number | null;
  unitCode: string | null;
  department: string | null;
  status: string;
}

// ---------------------------------------------------------------------------
// Units (/api/units, /api/lookups/units): server part 2. These endpoints may be
// missing on an older server; callers must treat a 404 as "not available".
// ---------------------------------------------------------------------------

export interface UnitHostRef {
  userId: number;
  name: string;
}

/** A row of GET /api/units. */
export interface UnitListItem {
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
  siteType?: SiteType | null;
  parkingSlots: string | null;
  notes?: string | null;
  peopleCount: number;
  hostCount: number;
  vehicleCount: number;
  staffCount: number;
}

/** GET /api/units/:id: the unit plus what is linked to it. */
export interface UnitDetail extends UnitListItem {
  people: { id: number; name: string; personType: PersonType; relationship: string | null; memberCode: string; status: string; presenceState?: 'INSIDE' | 'OUTSIDE' | null }[];
  hosts: UnitHostRef[];
  vehicles: Row[];
  staff: Row[];
  recentVisits: Row[];
  recentDeliveries: Row[];
  canManage?: boolean;
}

/** An entry of GET /api/units/blocks?locationId. */
export interface UnitBlock {
  block: string;
  units: number;
  locationId?: number;
}

/** A match of GET /api/lookups/units?locationId&q (up to 15, by code or occupant). */
export interface UnitLookup {
  id: number;
  code: string;
  block: string;
  unitType: UnitType;
  occupantName: string | null;
  status?: UnitStatus;
  locationId?: number;
  hostCount: number;
  hosts: UnitHostRef[];
}

/** Unit fields carried by visit rows and details (server part 2). */
export interface VisitUnitFields {
  hostUnitId?: number | null;
  hostUnitCode?: string | null;
  hostUnitOccupant?: string | null;
  approvalMethod?: ApprovalMethod | null;
  intercomConfirmedBy?: string | null;
}

/** Unit fields carried by delivery rows and details (server part 2). */
export interface DeliveryUnitFields {
  recipientUnitId?: number | null;
  recipientUnitCode?: string | null;
  heldAtGate?: boolean | number | null;
  collectedAt?: string | null;
  collectedByName?: string | null;
}

/** Units served by a daily help, vendor or contractor (server part 2). */
export interface ServedUnitRef {
  id: number;
  code: string;
  occupantName: string | null;
}

// ---------------------------------------------------------------------------
// My home (GET /api/me/home): host accounts (server part 2)
// ---------------------------------------------------------------------------

export interface MyHomeVisit {
  id: number;
  reference: string;
  status: VisitStatus;
  source?: string;
  visitorName: string;
  visitorCompany?: string | null;
  purpose: string | null;
  visitDate?: string;
  expectedArrival: string | null;
  expectedDeparture?: string | null;
  arrivedAt?: string | null;
  enteredAt?: string | null;
  hostName?: string | null;
  approvalMethod?: ApprovalMethod | null;
  vehicleRegistration?: string | null;
  gateName?: string | null;
  hasPass?: boolean | number;
  canDecide?: boolean;
  canAcknowledge?: boolean;
}

export interface MyHomeDelivery {
  id: number;
  reference: string;
  status: DeliveryStatus;
  category: string | null;
  company: string | null;
  courierName?: string | null;
  description?: string | null;
  itemCount?: number | null;
  arrivedAt?: string | null;
  receivedAt?: string | null;
  gateName?: string | null;
  heldAtGate?: boolean | number;
  collectedAt?: string | null;
  canDecide?: boolean;
  canHold?: boolean;
  canCollect?: boolean;
}

export interface MyHomeStaff {
  contractorId: number;
  name: string;
  role: string | null;
  category?: string;
  companyName?: string | null;
  inside: boolean;
  firstEntryAt: string | null;
  lastExitAt: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  allowedDays?: string | null;
}

export interface MyHome {
  unit: {
    id: number;
    code: string;
    block: string;
    floor?: number | null;
    unitType: UnitType;
    occupantName: string | null;
    status?: UnitStatus;
    locationId: number;
    locationName: string;
    siteType: SiteType | null;
    parkingSlots?: string | null;
  };
  hosts?: UnitHostRef[];
  options?: { autoApproveHostInvites?: boolean; allowHoldAtGate?: boolean };
  pendingApprovals: MyHomeVisit[];
  deliveriesAtGate: MyHomeDelivery[];
  upcomingVisits: MyHomeVisit[];
  visitorsInside: MyHomeVisit[];
  staffToday: MyHomeStaff[];
  household: { id: number; name: string; personType: PersonType; relationship: string | null; memberCode: string; status: string; presence?: 'INSIDE' | 'OUTSIDE' }[];
  vehicles: { id: number; registration: string; category: string; makeModel: string | null; colour?: string | null; parkingSlot: string | null; authorizationStatus: VehicleAuthStatus; presence?: 'INSIDE' | 'OUTSIDE' }[];
  recentActivity: Row[];
}
