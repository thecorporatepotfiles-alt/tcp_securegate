/**
 * Shared domain vocabulary for TCP SecureGate: gate, visitor and entry–exit
 * management for residential complexes, gated communities and office or
 * commercial complexes.
 * Imported by both the API server and the web client so labels, codes and
 * default rules never drift apart. Internal codes (PERSONNEL, ESTABLISHMENT,
 * HQ, LOCATION, ...) are kept for compatibility; only their labels are shown.
 */

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

export const ROLES = ['SYSTEM_ADMIN', 'HQ_ADMIN', 'LOCATION_ADMIN', 'HOST', 'GUARD', 'AUDITOR'] as const;
export type RoleCode = (typeof ROLES)[number];

export const ROLE_INFO: Record<RoleCode, { name: string; description: string; rank: number; allLocations: boolean }> = {
  SYSTEM_ADMIN: {
    name: 'System Administrator',
    description: 'Configures the organization, sites, gates, units, users, roles and system settings.',
    rank: 100,
    allLocations: true,
  },
  HQ_ADMIN: {
    name: 'Management Office Admin',
    description: 'Central facility-management team: consolidated view of all sites, alerts and exceptions.',
    rank: 80,
    allLocations: true,
  },
  LOCATION_ADMIN: {
    name: 'Site Manager',
    description: 'Runs one site: users, gates, units, people, visitors, deliveries and staff & vendors.',
    rank: 60,
    allLocations: false,
  },
  HOST: {
    name: 'Resident / Employee (Host)',
    description: 'Invites and approves visitors, decides on deliveries and sees daily help for their own unit.',
    rank: 40,
    allLocations: false,
  },
  GUARD: {
    name: 'Security Guard / Reception',
    description: 'Operates the gate or reception screen at the assigned gate.',
    rank: 30,
    allLocations: false,
  },
  AUDITOR: {
    name: 'Committee Member / Auditor (read-only)',
    description: 'Reads records, reports and the audit trail of all sites. Cannot change records.',
    rank: 20,
    allLocations: true,
  },
};

/** Roles a given role may assign when managing users. Enforced server-side. */
export const ASSIGNABLE_ROLES: Record<RoleCode, RoleCode[]> = {
  SYSTEM_ADMIN: [...ROLES],
  HQ_ADMIN: [],
  LOCATION_ADMIN: ['HOST', 'GUARD'],
  HOST: [],
  GUARD: [],
  AUDITOR: [],
};

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

export const PERMISSIONS = {
  'dashboard.view': { group: 'Overview', description: 'View the site dashboard' },
  'presence.view': { group: 'Overview', description: 'View "Who is inside?" for the site' },
  'events.view': { group: 'Gate register', description: 'View recorded entries and exits (the gate register)' },
  'events.correct': { group: 'Gate register', description: 'Record auditable corrections to entries and exits' },
  'gate.operate': { group: 'Gate operations', description: 'Use the gate screen: verify, record entry and exit, register arrivals' },
  'gate.manual_review': { group: 'Gate operations', description: 'Decide manual-review requests raised at the gate' },
  'units.view': { group: 'Units', description: 'View units (flats, villas, offices, shops) and their occupants' },
  'units.manage': { group: 'Units', description: 'Create and edit units' },
  'personnel.view': { group: 'People', description: 'View residents, employees and site staff' },
  'personnel.manage': { group: 'People', description: 'Add, edit, activate and deactivate residents, employees and site staff' },
  'credentials.view': { group: 'Access cards', description: 'View access cards and tags and their history' },
  'credentials.manage': { group: 'Access cards', description: 'Issue, block, replace and deactivate access cards and tags' },
  'visitors.view': { group: 'Visitors', description: 'View own visitors (as host, requester or approver)' },
  'visitors.view_all': { group: 'Visitors', description: 'View all visitors at the site' },
  'visitors.create': { group: 'Visitors', description: 'Invite or register visitors' },
  'visitors.approve': { group: 'Visitors', description: 'Approve or decline visitors assigned to the user' },
  'visitors.security_check': { group: 'Visitors', description: 'Record the ID check step before a pass is issued' },
  'visitors.manage': { group: 'Visitors', description: 'Cancel or administer any visit at the site' },
  'contractors.view': { group: 'Staff & vendors', description: 'View daily help, vendors and contractors' },
  'contractors.manage': { group: 'Staff & vendors', description: 'Manage daily help, vendors, contractors and their agencies' },
  'temp_access.view': { group: 'Temporary passes', description: 'View temporary passes' },
  'temp_access.manage': { group: 'Temporary passes', description: 'Issue and revoke temporary passes' },
  'vehicles.view': { group: 'Vehicles', description: 'View the vehicle register and vehicle movement' },
  'vehicles.manage': { group: 'Vehicles', description: 'Register vehicles and change their authorization' },
  'deliveries.view': { group: 'Deliveries', description: 'View all deliveries at the site' },
  'deliveries.manage': { group: 'Deliveries', description: 'Register and administer deliveries' },
  'deliveries.authorize': { group: 'Deliveries', description: 'Allow or decline any delivery at the site' },
  'deliveries.acknowledge': { group: 'Deliveries', description: 'Decide on and confirm receipt of deliveries for the user' },
  'alerts.view': { group: 'Alerts & exceptions', description: 'View alerts' },
  'alerts.acknowledge': { group: 'Alerts & exceptions', description: 'Acknowledge alerts' },
  'alerts.resolve': { group: 'Alerts & exceptions', description: 'Resolve alerts with a resolution note' },
  'exceptions.view': { group: 'Alerts & exceptions', description: 'View exceptions and shift handovers' },
  'exceptions.manage': { group: 'Alerts & exceptions', description: 'Create, review and resolve exceptions' },
  'handover.manage': { group: 'Alerts & exceptions', description: 'Record and acknowledge shift handovers' },
  'reports.view': { group: 'Reports & audit', description: 'View reports' },
  'reports.export': { group: 'Reports & audit', description: 'Export reports to CSV' },
  'audit.view': { group: 'Reports & audit', description: 'View the audit trail' },
  'users.manage': { group: 'Administration', description: 'Manage user accounts (within assignable roles and sites)' },
  'roles.manage': { group: 'Administration', description: 'Configure role permissions' },
  'locations.manage': { group: 'Administration', description: 'Manage sites and gates' },
  'settings.manage': { group: 'Administration', description: 'Change system settings and workflow rules' },
  'demo.reset': { group: 'Administration', description: 'Reset the demonstration dataset (demo mode only)' },
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const READ_ONLY_OVERSIGHT: Permission[] = [
  'dashboard.view',
  'presence.view',
  'events.view',
  'units.view',
  'personnel.view',
  'credentials.view',
  'visitors.view',
  'visitors.view_all',
  'contractors.view',
  'temp_access.view',
  'vehicles.view',
  'deliveries.view',
  'alerts.view',
  'exceptions.view',
  'reports.view',
  'reports.export',
  'audit.view',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  SYSTEM_ADMIN: [...ALL_PERMISSIONS],
  HQ_ADMIN: [...READ_ONLY_OVERSIGHT, 'units.manage', 'alerts.acknowledge', 'alerts.resolve', 'exceptions.manage'],
  LOCATION_ADMIN: [
    ...READ_ONLY_OVERSIGHT,
    'events.correct',
    'gate.manual_review',
    'units.manage',
    'personnel.manage',
    'credentials.manage',
    'visitors.create',
    'visitors.security_check',
    'visitors.manage',
    'contractors.manage',
    'temp_access.manage',
    'vehicles.manage',
    'deliveries.manage',
    'deliveries.authorize',
    'alerts.acknowledge',
    'alerts.resolve',
    'exceptions.manage',
    'handover.manage',
    'users.manage',
    'locations.manage',
  ],
  HOST: ['visitors.view', 'visitors.create', 'visitors.approve', 'deliveries.acknowledge'],
  // Guards look up units at their own site to register walk-ins and deliveries.
  GUARD: ['gate.operate', 'units.view', 'alerts.view', 'alerts.acknowledge', 'handover.manage'],
  AUDITOR: [...READ_ONLY_OVERSIGHT],
};

/**
 * The most a HOST role can hold. Hosts see only their own unit's records, so
 * site-wide views (presence, register, reports, dashboard, directories) are
 * never granted to them; the server refuses and ignores anything else.
 */
export const HOST_PERMISSION_CEILING: Permission[] = ['visitors.view', 'visitors.create', 'visitors.approve', 'deliveries.acknowledge'];

/** Permissions that must never be removed from SYSTEM_ADMIN (prevents lock-out). */
export const LOCKED_ADMIN_PERMISSIONS: Permission[] = ['roles.manage', 'users.manage', 'settings.manage'];

// ---------------------------------------------------------------------------
// Visual tone used by the UI for status badges
// ---------------------------------------------------------------------------

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

// ---------------------------------------------------------------------------
// Sites, units and people
// ---------------------------------------------------------------------------

/** locations.kind: the management office (HQ) or a site (LOCATION). */
export const LOCATION_KINDS = ['HQ', 'LOCATION'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];
export const LOCATION_KIND_LABEL: Record<LocationKind, string> = {
  HQ: 'Management office',
  LOCATION: 'Site',
};

export const SITE_TYPES = ['RESIDENTIAL', 'COMMERCIAL', 'MIXED'] as const;
export type SiteType = (typeof SITE_TYPES)[number];
export const SITE_TYPE_LABEL: Record<SiteType, string> = {
  RESIDENTIAL: 'Residential',
  COMMERCIAL: 'Commercial',
  MIXED: 'Mixed use',
};

export const UNIT_TYPES = ['FLAT', 'VILLA', 'OFFICE', 'SHOP'] as const;
export type UnitType = (typeof UNIT_TYPES)[number];
export const UNIT_TYPE_LABEL: Record<UnitType, string> = {
  FLAT: 'Flat',
  VILLA: 'Villa',
  OFFICE: 'Office',
  SHOP: 'Shop',
};

export const UNIT_STATUSES = ['OCCUPIED', 'VACANT'] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];
export const UNIT_STATUS_INFO: Record<UnitStatus, { label: string; tone: Tone }> = {
  OCCUPIED: { label: 'Occupied', tone: 'success' },
  VACANT: { label: 'Vacant', tone: 'neutral' },
};

/** personnel.person_type. Residents and employees belong to a unit; site staff do not. */
export const PERSON_TYPES = ['RESIDENT', 'EMPLOYEE', 'SITE_STAFF'] as const;
export type PersonType = (typeof PERSON_TYPES)[number];
export const PERSON_TYPE_LABEL: Record<PersonType, string> = {
  RESIDENT: 'Resident',
  EMPLOYEE: 'Employee',
  SITE_STAFF: 'Site staff',
};
export const PERSON_TYPES_WITH_UNIT: PersonType[] = ['RESIDENT', 'EMPLOYEE'];

/** Suggested values for personnel.relationship (free text; site staff use their role). */
export const RESIDENT_RELATIONSHIPS = ['Owner', 'Tenant', 'Family member'] as const;
export const EMPLOYEE_RELATIONSHIP = 'Employee';

/** How a visit was approved (visits.approval_method). */
export const APPROVAL_METHODS = ['HOST', 'AUTO_HOST_INVITE', 'INTERCOM', 'STAFF'] as const;
export type ApprovalMethod = (typeof APPROVAL_METHODS)[number];
export const APPROVAL_METHOD_LABEL: Record<ApprovalMethod, string> = {
  HOST: 'Approved by host',
  AUTO_HOST_INVITE: 'Host invite (auto-approved)',
  INTERCOM: 'Confirmed by intercom / phone',
  STAFF: 'Approved by site staff',
};

/**
 * Who can decide a visit that awaits approval. UNIT: any host account of the
 * unit, in the app. APPROVER: the assigned approver, in the app. GATE: nobody
 * can approve it in the app, so the guard confirms it with the unit by intercom
 * or phone once the visitor is at the gate.
 */
export const VISIT_DECISION_ROUTES = ['UNIT', 'APPROVER', 'GATE'] as const;
export type VisitDecisionRoute = (typeof VISIT_DECISION_ROUTES)[number];
export const VISIT_DECISION_ROUTE_LABEL: Record<VisitDecisionRoute, string> = {
  UNIT: 'Awaiting the unit’s decision',
  APPROVER: 'Awaiting the approver',
  GATE: 'To be confirmed by intercom at the gate',
};

// ---------------------------------------------------------------------------
// Visitor statuses & transitions
// ---------------------------------------------------------------------------

export const VISIT_STATUSES = [
  'EXPECTED',
  'ARRIVED',
  'HOST_NOTIFIED',
  'WAITING',
  'APPROVED',
  'INSIDE',
  'OVERDUE',
  'EXITED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_STATUS_INFO: Record<VisitStatus, { label: string; tone: Tone; description: string }> = {
  EXPECTED: { label: 'Expected', tone: 'warning', description: 'Registered in advance; awaiting approval' },
  ARRIVED: { label: 'Arrived', tone: 'warning', description: 'At the gate; host not yet notified' },
  HOST_NOTIFIED: { label: 'Host Notified', tone: 'warning', description: 'Host notified; awaiting the unit’s answer' },
  WAITING: { label: 'Waiting', tone: 'warning', description: 'Host has seen the request; awaiting approval' },
  APPROVED: { label: 'Approved', tone: 'info', description: 'Approved; not yet recorded inside' },
  INSIDE: { label: 'Inside', tone: 'success', description: 'Entry recorded' },
  OVERDUE: { label: 'Overdue', tone: 'danger', description: 'Inside beyond the expected departure' },
  EXITED: { label: 'Exited', tone: 'neutral', description: 'Exit recorded; visit complete' },
  REJECTED: { label: 'Declined', tone: 'danger', description: 'Visit declined' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Visit cancelled' },
  EXPIRED: { label: 'Expired', tone: 'neutral', description: 'Validity window passed without entry' },
};

/** Statuses that still need an approval decision. */
export const VISIT_AWAITING_AUTHORIZATION: VisitStatus[] = ['EXPECTED', 'ARRIVED', 'HOST_NOTIFIED', 'WAITING'];
export const VISIT_TERMINAL: VisitStatus[] = ['EXITED', 'REJECTED', 'CANCELLED', 'EXPIRED'];

/**
 * Default permitted transitions (configurable by a System Administrator under
 * Settings → Workflow rules). The server rejects any transition not listed.
 * INSIDE / EXITED can only be reached through recorded movement events.
 */
export const DEFAULT_VISIT_TRANSITIONS: Record<VisitStatus, VisitStatus[]> = {
  EXPECTED: ['ARRIVED', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  ARRIVED: ['HOST_NOTIFIED', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  HOST_NOTIFIED: ['WAITING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  WAITING: ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  APPROVED: ['INSIDE', 'CANCELLED', 'EXPIRED'],
  INSIDE: ['EXITED', 'OVERDUE', 'APPROVED'],
  OVERDUE: ['EXITED', 'INSIDE', 'APPROVED'],
  EXITED: ['INSIDE', 'OVERDUE'],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
};
// Note: INSIDE→APPROVED, OVERDUE→INSIDE/APPROVED and EXITED→INSIDE/OVERDUE exist
// only so authorized event corrections can re-derive status from events.

// ---------------------------------------------------------------------------
// Delivery statuses & transitions
// ---------------------------------------------------------------------------

export const DELIVERY_STATUSES = [
  'EXPECTED',
  'ARRIVED',
  'AWAITING_AUTHORIZATION',
  'AUTHORIZED',
  'RECEIVED',
  'DEPARTED',
  'REJECTED',
  'CANCELLED',
  'RETURNED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_STATUS_INFO: Record<DeliveryStatus, { label: string; tone: Tone; description: string }> = {
  EXPECTED: { label: 'Expected', tone: 'neutral', description: 'Registered in advance; not yet arrived' },
  ARRIVED: { label: 'At the gate', tone: 'warning', description: 'Arrival recorded at the gate' },
  AWAITING_AUTHORIZATION: { label: 'Awaiting Decision', tone: 'warning', description: 'Waiting for the unit or the site office to decide' },
  AUTHORIZED: {
    label: 'Allowed In',
    tone: 'info',
    description: 'Allowed to proceed to the unit. Not proof of inspection or acceptance.',
  },
  RECEIVED: { label: 'Received', tone: 'success', description: 'Receipt confirmed by the recipient or the gate' },
  DEPARTED: { label: 'Completed', tone: 'neutral', description: 'Delivery completed; courier has left' },
  REJECTED: { label: 'Declined', tone: 'danger', description: 'Delivery declined' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Delivery cancelled' },
  RETURNED: { label: 'Returned', tone: 'neutral', description: 'Courier left with the delivery' },
};

export const DELIVERY_AWAITING_COMPLETION: DeliveryStatus[] = ['ARRIVED', 'AWAITING_AUTHORIZATION', 'AUTHORIZED'];

export const DEFAULT_DELIVERY_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  EXPECTED: ['ARRIVED', 'CANCELLED'],
  ARRIVED: ['AWAITING_AUTHORIZATION', 'AUTHORIZED', 'REJECTED', 'RETURNED', 'CANCELLED'],
  AWAITING_AUTHORIZATION: ['AUTHORIZED', 'REJECTED', 'RETURNED', 'CANCELLED'],
  AUTHORIZED: ['RECEIVED', 'REJECTED', 'RETURNED'],
  RECEIVED: ['DEPARTED'],
  DEPARTED: [],
  REJECTED: [],
  CANCELLED: [],
  RETURNED: [],
};

export const DEFAULT_DELIVERY_CATEGORIES = [
  { code: 'PARCEL', label: 'Parcel / courier' },
  { code: 'FOOD', label: 'Food' },
  { code: 'GROCERY', label: 'Grocery' },
  { code: 'DOCUMENTS', label: 'Documents' },
  { code: 'LARGE_ITEM', label: 'Large item / furniture' },
  { code: 'OTHER', label: 'Other' },
];

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

export const DEFAULT_VEHICLE_CATEGORIES = [
  { code: 'CAR', label: 'Car' },
  { code: 'TWO_WHEELER', label: 'Two-wheeler' },
  { code: 'TAXI', label: 'Taxi / cab' },
  { code: 'DELIVERY_VEHICLE', label: 'Delivery vehicle' },
  { code: 'GOODS_VEHICLE', label: 'Goods vehicle' },
  { code: 'SITE_VEHICLE', label: 'Site vehicle' },
];

export const VEHICLE_AUTH_STATUSES = ['AUTHORIZED', 'PENDING', 'NOT_AUTHORIZED', 'BLOCKED'] as const;
export type VehicleAuthStatus = (typeof VEHICLE_AUTH_STATUSES)[number];
export const VEHICLE_AUTH_INFO: Record<VehicleAuthStatus, { label: string; tone: Tone }> = {
  AUTHORIZED: { label: 'Authorized', tone: 'success' },
  PENDING: { label: 'Pending review', tone: 'warning' },
  NOT_AUTHORIZED: { label: 'Not authorized', tone: 'danger' },
  BLOCKED: { label: 'Blocked', tone: 'danger' },
};

export const VEHICLE_OWNER_TYPES = ['PERSONNEL', 'VISITOR', 'CONTRACTOR', 'DELIVERY', 'ESTABLISHMENT', 'OTHER'] as const;
export type VehicleOwnerType = (typeof VEHICLE_OWNER_TYPES)[number];
/** ESTABLISHMENT is the internal code for vehicles of the site or the management company. */
export const VEHICLE_OWNER_TYPE_LABEL: Record<VehicleOwnerType, string> = {
  PERSONNEL: 'Resident / employee',
  VISITOR: 'Visitor',
  CONTRACTOR: 'Staff & vendors',
  DELIVERY: 'Delivery',
  ESTABLISHMENT: 'Site / management',
  OTHER: 'Other',
};

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

export const CREDENTIAL_TYPES = ['RFID_CARD', 'NFC_CARD', 'NFC_TAG', 'TEMPORARY_CARD'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];
export const CREDENTIAL_TYPE_LABEL: Record<CredentialType, string> = {
  RFID_CARD: 'RFID access card',
  NFC_CARD: 'NFC access card',
  NFC_TAG: 'NFC tag',
  TEMPORARY_CARD: 'Temporary card',
};

export const CREDENTIAL_STATUSES = ['ACTIVE', 'INACTIVE', 'BLOCKED', 'LOST', 'REPLACED', 'EXPIRED'] as const;
export type CredentialStatus = (typeof CREDENTIAL_STATUSES)[number];
export const CREDENTIAL_STATUS_INFO: Record<CredentialStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  INACTIVE: { label: 'Inactive', tone: 'neutral' },
  BLOCKED: { label: 'Blocked', tone: 'danger' },
  LOST: { label: 'Reported lost', tone: 'danger' },
  REPLACED: { label: 'Replaced', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
};

// ---------------------------------------------------------------------------
// Contractors / temporary access
// ---------------------------------------------------------------------------

export const CONTRACTOR_CATEGORIES = ['CONTRACTOR', 'VENDOR', 'SERVICE'] as const;
export type ContractorCategory = (typeof CONTRACTOR_CATEGORIES)[number];
export const CONTRACTOR_CATEGORY_LABEL: Record<ContractorCategory, string> = {
  CONTRACTOR: 'Contractor',
  VENDOR: 'Vendor',
  SERVICE: 'Daily help / service staff',
};

export const TEMP_HOLDER_TYPES = ['PERSONNEL', 'CONTRACTOR', 'INDIVIDUAL'] as const;
export type TempHolderType = (typeof TEMP_HOLDER_TYPES)[number];
export const TEMP_HOLDER_TYPE_LABEL: Record<TempHolderType, string> = {
  PERSONNEL: 'Resident / employee / staff',
  CONTRACTOR: 'Staff & vendors',
  INDIVIDUAL: 'Individual',
};

// ---------------------------------------------------------------------------
// Movement subjects, register categories & events
// ---------------------------------------------------------------------------

export const SUBJECT_TYPES = ['PERSONNEL', 'VISITOR', 'CONTRACTOR', 'TEMPORARY', 'DELIVERY', 'VEHICLE'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const REGISTER_CATEGORIES = ['PERSONNEL', 'VISITOR', 'CONTRACTOR', 'VENDOR', 'SERVICE', 'TEMPORARY', 'DELIVERY', 'VEHICLE'] as const;
export type RegisterCategory = (typeof REGISTER_CATEGORIES)[number];
export const REGISTER_CATEGORY_LABEL: Record<RegisterCategory, string> = {
  PERSONNEL: 'Resident / employee / staff',
  VISITOR: 'Visitor',
  CONTRACTOR: 'Contractor',
  VENDOR: 'Vendor',
  SERVICE: 'Daily help / service',
  TEMPORARY: 'Temporary pass',
  DELIVERY: 'Delivery',
  VEHICLE: 'Vehicle',
};

export const EVENT_TYPES = ['ENTRY', 'EXIT'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const GATE_MODES = ['PERSONNEL', 'VISITOR', 'CONTRACTOR', 'TEMPORARY', 'VEHICLE', 'DELIVERY'] as const;
export type GateMode = (typeof GATE_MODES)[number];
export const GATE_MODE_LABEL: Record<GateMode, string> = {
  PERSONNEL: 'Resident / employee card',
  VISITOR: 'Visitor pass',
  CONTRACTOR: 'Staff & vendors',
  TEMPORARY: 'Temporary pass',
  VEHICLE: 'Vehicle',
  DELIVERY: 'Delivery',
};

export const VERIFICATION_METHODS = ['CREDENTIAL', 'MOCK_READER', 'QR', 'REFERENCE', 'PLATE', 'ADMIN_CORRECTION'] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];
export const VERIFICATION_METHOD_LABEL: Record<VerificationMethod, string> = {
  CREDENTIAL: 'Card number (typed)',
  MOCK_READER: 'Card reader (simulated)',
  QR: 'QR pass (simulated scan)',
  REFERENCE: 'Reference typed',
  PLATE: 'Number plate lookup',
  ADMIN_CORRECTION: 'Correction by site office',
};

// ---------------------------------------------------------------------------
// Verification results
// ---------------------------------------------------------------------------

export const RESULT_CODES = [
  'VERIFIED',
  'INVALID_CREDENTIAL',
  'INACTIVE_CREDENTIAL',
  'BLOCKED_CREDENTIAL',
  'LOST_CREDENTIAL',
  'EXPIRED_CREDENTIAL',
  'INACTIVE_PERSONNEL',
  'INACTIVE_RECORD',
  'EXPIRED_ACCESS',
  'REVOKED_ACCESS',
  'NOT_YET_VALID',
  'OUTSIDE_PERMITTED_HOURS',
  'WRONG_LOCATION',
  'INVALID_PASS',
  'EXPIRED_PASS',
  'CANCELLED_PASS',
  'NOT_APPROVED',
  'ALREADY_USED',
  'UNREGISTERED_VEHICLE',
  'BLOCKED_VEHICLE',
  'MANUAL_REVIEW_REQUIRED',
  'NOT_FOUND',
] as const;
export type ResultCode = (typeof RESULT_CODES)[number];

export const RESULT_INFO: Record<ResultCode, { label: string; tone: Tone }> = {
  VERIFIED: { label: 'Verified', tone: 'success' },
  INVALID_CREDENTIAL: { label: 'Card Not Recognised', tone: 'danger' },
  INACTIVE_CREDENTIAL: { label: 'Inactive Card', tone: 'danger' },
  BLOCKED_CREDENTIAL: { label: 'Blocked Card', tone: 'danger' },
  LOST_CREDENTIAL: { label: 'Card Reported Lost', tone: 'danger' },
  EXPIRED_CREDENTIAL: { label: 'Expired Card', tone: 'danger' },
  INACTIVE_PERSONNEL: { label: 'Person Inactive', tone: 'danger' },
  INACTIVE_RECORD: { label: 'Inactive Record', tone: 'danger' },
  EXPIRED_ACCESS: { label: 'Access Expired', tone: 'danger' },
  REVOKED_ACCESS: { label: 'Access Revoked', tone: 'danger' },
  NOT_YET_VALID: { label: 'Not Yet Valid', tone: 'warning' },
  OUTSIDE_PERMITTED_HOURS: { label: 'Outside Permitted Hours', tone: 'warning' },
  WRONG_LOCATION: { label: 'Wrong Site', tone: 'danger' },
  INVALID_PASS: { label: 'Invalid Pass', tone: 'danger' },
  EXPIRED_PASS: { label: 'Expired Pass', tone: 'danger' },
  CANCELLED_PASS: { label: 'Cancelled Pass', tone: 'danger' },
  NOT_APPROVED: { label: 'Not Approved', tone: 'danger' },
  ALREADY_USED: { label: 'Already Used', tone: 'danger' },
  UNREGISTERED_VEHICLE: { label: 'Vehicle Not Registered', tone: 'warning' },
  BLOCKED_VEHICLE: { label: 'Blocked Vehicle', tone: 'danger' },
  MANUAL_REVIEW_REQUIRED: { label: 'Manual Review Required', tone: 'warning' },
  NOT_FOUND: { label: 'Record Not Found', tone: 'danger' },
};

/** Default result codes for which a guard may refer the case for manual review. */
export const DEFAULT_MANUAL_REVIEW_ELIGIBLE: ResultCode[] = [
  'MANUAL_REVIEW_REQUIRED',
  'OUTSIDE_PERMITTED_HOURS',
  'WRONG_LOCATION',
  'EXPIRED_ACCESS',
  'EXPIRED_CREDENTIAL',
  'INACTIVE_CREDENTIAL',
  'NOT_YET_VALID',
];

export const MANUAL_REVIEW_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'USED', 'EXPIRED'] as const;
export type ManualReviewStatus = (typeof MANUAL_REVIEW_STATUSES)[number];
export const MANUAL_REVIEW_INFO: Record<ManualReviewStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending decision', tone: 'warning' },
  APPROVED: { label: 'Approved for one movement', tone: 'info' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  USED: { label: 'Used', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
};

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export const ALERT_TYPES = [
  'INVALID_CREDENTIAL',
  'EXPIRED_CREDENTIAL',
  'BLOCKED_CREDENTIAL',
  'CANCELLED_PASS',
  'INVALID_QR',
  'WRONG_LOCATION',
  'REPEATED_FAILED_VERIFICATION',
  'VISITOR_OVERSTAY',
  'UNCLOSED_VISIT',
  'INCONSISTENT_EVENT',
  'INCOMPLETE_DELIVERY_ACK',
  'HELD_PARCEL_UNCOLLECTED',
  'UNRESOLVED_ADMIN_RECORD',
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export const ALERT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const ALERT_SEVERITY_TONE: Record<AlertSeverity, Tone> = {
  LOW: 'neutral',
  MEDIUM: 'warning',
  HIGH: 'danger',
  CRITICAL: 'danger',
};

export const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const ALERT_STATUS_INFO: Record<AlertStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'danger' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'warning' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
};

export const ALERT_TYPE_INFO: Record<AlertType, { label: string; defaultSeverity: AlertSeverity }> = {
  INVALID_CREDENTIAL: { label: 'Card not recognised', defaultSeverity: 'MEDIUM' },
  EXPIRED_CREDENTIAL: { label: 'Expired card', defaultSeverity: 'LOW' },
  BLOCKED_CREDENTIAL: { label: 'Blocked or lost card presented', defaultSeverity: 'HIGH' },
  CANCELLED_PASS: { label: 'Cancelled visitor pass presented', defaultSeverity: 'MEDIUM' },
  INVALID_QR: { label: 'Invalid QR code', defaultSeverity: 'MEDIUM' },
  WRONG_LOCATION: { label: 'Wrong site', defaultSeverity: 'MEDIUM' },
  REPEATED_FAILED_VERIFICATION: { label: 'Repeated failed checks', defaultSeverity: 'HIGH' },
  VISITOR_OVERSTAY: { label: 'Visitor overstay', defaultSeverity: 'MEDIUM' },
  UNCLOSED_VISIT: { label: 'Visit not closed', defaultSeverity: 'MEDIUM' },
  INCONSISTENT_EVENT: { label: 'Duplicate or inconsistent entry/exit', defaultSeverity: 'MEDIUM' },
  INCOMPLETE_DELIVERY_ACK: { label: 'Delivery receipt not confirmed', defaultSeverity: 'LOW' },
  HELD_PARCEL_UNCOLLECTED: { label: 'Parcel at the gate not collected', defaultSeverity: 'LOW' },
  UNRESOLVED_ADMIN_RECORD: { label: 'Unresolved exception', defaultSeverity: 'LOW' },
};

// ---------------------------------------------------------------------------
// Administrative exceptions
// ---------------------------------------------------------------------------

export const EXCEPTION_CATEGORIES = [
  'RECORD_DISCREPANCY',
  'MISSING_EXIT',
  'EVENT_CORRECTION',
  'MANUAL_REVIEW',
  'CREDENTIAL_ISSUE',
  'VISITOR_ISSUE',
  'DELIVERY_ISSUE',
  'OTHER',
] as const;
export type ExceptionCategory = (typeof EXCEPTION_CATEGORIES)[number];
export const EXCEPTION_CATEGORY_LABEL: Record<ExceptionCategory, string> = {
  RECORD_DISCREPANCY: 'Register discrepancy',
  MISSING_EXIT: 'Missing exit record',
  EVENT_CORRECTION: 'Entry/exit correction',
  MANUAL_REVIEW: 'Manual review follow-up',
  CREDENTIAL_ISSUE: 'Access card / tag issue',
  VISITOR_ISSUE: 'Visitor record issue',
  DELIVERY_ISSUE: 'Delivery record issue',
  OTHER: 'Other site office matter',
};

export const EXCEPTION_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED'] as const;
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];
export const EXCEPTION_STATUS_INFO: Record<ExceptionStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'danger' },
  UNDER_REVIEW: { label: 'Under Review', tone: 'warning' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
};
export const EXCEPTION_TRANSITIONS: Record<ExceptionStatus, ExceptionStatus[]> = {
  OPEN: ['UNDER_REVIEW', 'RESOLVED'],
  UNDER_REVIEW: ['RESOLVED', 'OPEN'],
  RESOLVED: [],
};

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

export const GATE_TYPES = ['MAIN', 'PEDESTRIAN', 'VEHICLE', 'SERVICE'] as const;
export type GateType = (typeof GATE_TYPES)[number];
export const GATE_TYPE_LABEL: Record<GateType, string> = {
  MAIN: 'Main gate / reception',
  PEDESTRIAN: 'Pedestrian gate',
  VEHICLE: 'Vehicle gate',
  SERVICE: 'Service / goods gate',
};

// ---------------------------------------------------------------------------
// Misc helpers shared by client & server
// ---------------------------------------------------------------------------

export function normalizePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const DEMO_BANNER_TEXT =
  'Demo mode — every site, unit, resident, visitor and record is synthetic, and all verification is simulated. Not connected to any real site, intercom or access-control hardware.';
