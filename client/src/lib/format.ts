import {
  APPROVAL_METHOD_LABEL,
  CONTRACTOR_CATEGORY_LABEL,
  CREDENTIAL_TYPE_LABEL,
  DEFAULT_DELIVERY_CATEGORIES,
  DEFAULT_VEHICLE_CATEGORIES,
  DELIVERY_STATUS_INFO,
  GATE_TYPE_LABEL,
  LOCATION_KIND_LABEL,
  PERSON_TYPE_LABEL,
  REGISTER_CATEGORY_LABEL,
  SITE_TYPE_LABEL,
  TEMP_HOLDER_TYPE_LABEL,
  UNIT_STATUS_INFO,
  UNIT_TYPE_LABEL,
  VEHICLE_OWNER_TYPE_LABEL,
  type DeliveryStatus,
  type SiteType,
  type Tone,
} from '../../../shared/constants';

let zone = 'Asia/Kolkata';
export function setTimezone(tz: string) {
  zone = tz;
}
export function timezone() {
  return zone;
}

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, opts: Intl.DateTimeFormatOptions) {
  const k = `${zone}|${key}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { timeZone: zone, ...opts });
    cache.set(k, f);
  }
  return f;
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return fmt('dt', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

export function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  return fmt('t', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function fmtDate(value?: string | null): string {
  if (!value) return '—';
  // Plain calendar dates (YYYY-MM-DD) are shown without time-zone shifting.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  return fmt('d', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
}

export function fmtRelative(iso?: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const abs = Math.abs(diff);
  const m = Math.round(abs / 60000);
  const suffix = diff >= 0 ? 'ago' : 'from now';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ${suffix}`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ${suffix}`;
  const d = Math.round(h / 24);
  return `${d} d ${suffix}`;
}

/** Today's date (YYYY-MM-DD) in the sites' time zone. */
export function todayLocal(): string {
  const parts = fmt('ymd', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Current HH:MM in the sites' time zone. */
export function nowLocalTime(offsetMinutes = 0): string {
  const parts = fmt('hm', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(Date.now() + offsetMinutes * 60000));
  return `${parts.find((p) => p.type === 'hour')?.value}:${parts.find((p) => p.type === 'minute')?.value}`;
}

export function addDaysStr(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Convert a local date + HH:MM in the sites' time zone to an ISO instant. */
export function zonedIso(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = (t: number) => {
    const p = fmt('off', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
    const g = (k: string) => Number(p.find((x) => x.type === k)?.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - Math.floor(t / 60000) * 60000;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t).toISOString();
}

export function compact(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}K`;
  return n.toLocaleString('en-IN');
}

export function titleCase(code?: string | null): string {
  if (!code) return '—';
  return code
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function initials(name?: string | null): string {
  if (!name) return '?';
  const parts = name
    .replace(/^(Mr|Mrs|Ms|Dr)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

// ---------------------------------------------------------------------------
// Labels for internal codes. The interface never shows a raw code: every helper
// falls back to a title-cased code, and accepts null/undefined (shown as '—').
// ---------------------------------------------------------------------------

function fromMap(map: Record<string, string>, code?: string | null): string {
  if (!code) return '—';
  return map[code] ?? titleCase(code);
}

/** RESIDENT → "Resident", EMPLOYEE → "Employee", SITE_STAFF → "Site staff". */
export const personTypeLabel = (code?: string | null) => fromMap(PERSON_TYPE_LABEL, code);
/** FLAT → "Flat", VILLA → "Villa", OFFICE → "Office", SHOP → "Shop". */
export const unitTypeLabel = (code?: string | null) => fromMap(UNIT_TYPE_LABEL, code);
/** RESIDENTIAL → "Residential", COMMERCIAL → "Commercial", MIXED → "Mixed use". */
export const siteTypeLabel = (code?: string | null) => fromMap(SITE_TYPE_LABEL, code);
/** OCCUPIED → "Occupied", VACANT → "Vacant". */
export const unitStatusLabel = (code?: string | null) => (code ? (UNIT_STATUS_INFO[code as keyof typeof UNIT_STATUS_INFO]?.label ?? titleCase(code)) : '—');
/** Staff & vendors category: SERVICE → "Daily help / service staff", VENDOR → "Vendor", CONTRACTOR → "Contractor". */
export const staffCategoryLabel = (code?: string | null) => fromMap(CONTRACTOR_CATEGORY_LABEL, code);
/** Vehicle owner type: PERSONNEL → "Resident / employee", ESTABLISHMENT → "Site / management", ... */
export const ownerTypeLabel = (code?: string | null) => fromMap(VEHICLE_OWNER_TYPE_LABEL, code);
/** How a visit was approved: HOST, AUTO_HOST_INVITE, INTERCOM or STAFF. */
export const approvalMethodLabel = (code?: string | null) => fromMap(APPROVAL_METHOD_LABEL, code);
/** Register / presence category: PERSONNEL → "Resident / employee / staff", SERVICE → "Daily help / service", ... */
export const registerCategoryLabel = (code?: string | null) => fromMap(REGISTER_CATEGORY_LABEL, code);
/** Gate type: MAIN → "Main gate / reception", SERVICE → "Service / goods gate", ... */
export const gateTypeLabel = (code?: string | null) => fromMap(GATE_TYPE_LABEL, code);
/** Access card / tag type. */
export const credentialTypeLabel = (code?: string | null) => fromMap(CREDENTIAL_TYPE_LABEL, code);
/** Temporary pass holder: PERSONNEL → "Resident / employee / staff", CONTRACTOR → "Staff & vendors", INDIVIDUAL. */
export const tempHolderTypeLabel = (code?: string | null) => fromMap(TEMP_HOLDER_TYPE_LABEL, code);

const PERMISSION_LABEL: Record<string, string> = {
  'dashboard.view': 'Dashboard',
  'presence.view': 'Who is inside',
  'events.view': 'Gate register',
  'events.correct': 'Register corrections',
  'gate.operate': 'Gate screen',
  'gate.manual_review': 'Manual reviews',
  'units.view': 'View units',
  'units.manage': 'Manage units',
  'personnel.view': 'View people',
  'personnel.manage': 'Manage people',
  'credentials.view': 'View access cards',
  'credentials.manage': 'Manage access cards',
  'visitors.view': 'Own visitors',
  'visitors.view_all': 'All visitors',
  'visitors.create': 'Invite visitors',
  'visitors.approve': 'Approve visitors',
  'visitors.security_check': 'Visitor ID check',
  'visitors.manage': 'Manage visits',
  'contractors.view': 'View staff & vendors',
  'contractors.manage': 'Manage staff & vendors',
  'temp_access.view': 'View temporary passes',
  'temp_access.manage': 'Issue temporary passes',
  'vehicles.view': 'View vehicles',
  'vehicles.manage': 'Manage vehicles',
  'deliveries.view': 'View deliveries',
  'deliveries.manage': 'Manage deliveries',
  'deliveries.authorize': 'Authorize deliveries',
  'deliveries.acknowledge': 'Own deliveries',
  'alerts.view': 'View alerts',
  'alerts.acknowledge': 'Acknowledge alerts',
  'alerts.resolve': 'Resolve alerts',
  'exceptions.view': 'View exceptions',
  'exceptions.manage': 'Manage exceptions',
  'handover.manage': 'Shift handovers',
  'reports.view': 'Reports',
  'reports.export': 'Export reports',
  'audit.view': 'Audit trail',
  'users.manage': 'Manage users',
  'roles.manage': 'Configure roles',
  'locations.manage': 'Sites & gates',
  'settings.manage': 'Workflow settings',
  'demo.reset': 'Reset demo data',
};
/** A short readable name for a permission code ("personnel.view" → "View people"); the code itself is never shown. */
export function permissionLabel(code: string): string {
  return PERMISSION_LABEL[code] ?? titleCase(code.replace(/[._]/g, ' '));
}

/** True when two labels read the same (ignoring case and surrounding spaces), e.g. "Employee" and "employee". */
export function sameText(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** "Resident · Spouse", or just "Employee" when the relationship only repeats the type. */
export function personSubline(personType?: string | null, relationship?: string | null): string {
  const type = personType ? personTypeLabel(personType) : null;
  return [type, relationship && !sameText(relationship, type) ? relationship : null].filter(Boolean).join(' · ');
}

/** "Management office" for kind HQ; otherwise the site type ("Residential", "Commercial", "Mixed use") or "Site". */
export function siteKindLabel(kind?: string | null, siteType?: SiteType | string | null): string {
  if (kind === 'HQ') return LOCATION_KIND_LABEL.HQ;
  return siteType ? siteTypeLabel(siteType) : LOCATION_KIND_LABEL.LOCATION;
}

/** A configured category label: the site's own list first (Me.options), then the shipped defaults. */
export function categoryLabel(code: string | null | undefined, options?: { code: string; label: string }[]): string {
  if (!code) return '—';
  return options?.find((o) => o.code === code)?.label ?? titleCase(code);
}
export const deliveryCategoryLabel = (code?: string | null, options?: { code: string; label: string }[]) => categoryLabel(code, options ?? DEFAULT_DELIVERY_CATEGORIES);
export const vehicleCategoryLabel = (code?: string | null, options?: { code: string; label: string }[]) => categoryLabel(code, options ?? DEFAULT_VEHICLE_CATEGORIES);

const SUBJECT_TYPE_LABEL: Record<string, string> = {
  PERSONNEL: 'Resident / employee / staff',
  VISITOR: 'Visitor',
  CONTRACTOR: 'Staff & vendors',
  TEMPORARY: 'Temporary pass',
  DELIVERY: 'Delivery',
  VEHICLE: 'Vehicle',
};
/** Movement subject type: PERSONNEL → "Resident / employee / staff", CONTRACTOR → "Staff & vendors", ... */
export const subjectTypeLabel = (code?: string | null) => fromMap(SUBJECT_TYPE_LABEL, code);

/**
 * A movement subject's "Unit / company / team" text, as sent by the server (subjectOrganization).
 * For a vehicle with no owner name the server falls back to the owner-type code (e.g. PERSONNEL), so show its label.
 */
export function subjectOrgText(subjectType: string | null | undefined, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (subjectType === 'VEHICLE' && value in VEHICLE_OWNER_TYPE_LABEL) return VEHICLE_OWNER_TYPE_LABEL[value as keyof typeof VEHICLE_OWNER_TYPE_LABEL];
  return value;
}

/**
 * A movement subject's reference, as sent by the server (subjectReference).
 * For a vehicle with no make/model the server falls back to the vehicle category code (e.g. TWO_WHEELER), so show its label.
 */
export function subjectRefText(
  subjectType: string | null | undefined,
  value: string | null | undefined,
  vehicleCategories?: { code: string; label: string }[],
): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (subjectType === 'VEHICLE') {
    const match = (vehicleCategories ?? DEFAULT_VEHICLE_CATEGORIES).find((c) => c.code === value) ?? DEFAULT_VEHICLE_CATEGORIES.find((c) => c.code === value);
    if (match) return match.label;
  }
  return value;
}

/** A unit shown by code plus occupant: "A-1204 · Mehta family", or just the code when there is no occupant. */
export function unitLabel(code?: string | null, occupant?: string | null): string {
  if (!code) return occupant ?? '—';
  return occupant ? `${code} · ${occupant}` : code;
}

/** Shorter site name for tight spaces (charts, chips): drops the "(Demo)" marker. */
export function shortSiteName(name?: string | null): string {
  return (name ?? '').replace(/\s*\(Demo\)\s*$/, '') || '—';
}

// ---------------------------------------------------------------------------
// Delivery states shown to people. A parcel held at the gate keeps its server
// status (RECEIVED or DEPARTED once the courier has left); the interface shows
// "Held at gate" until it is collected, then "Collected".
// ---------------------------------------------------------------------------

export type DeliveryState = DeliveryStatus | 'HELD_AT_GATE' | 'COLLECTED';

export const DELIVERY_STATE_INFO: Record<DeliveryState, { label: string; tone: Tone; description: string }> = {
  ...DELIVERY_STATUS_INFO,
  HELD_AT_GATE: { label: 'Held at gate', tone: 'warning', description: 'Left at the gate for the unit to collect' },
  COLLECTED: { label: 'Collected', tone: 'success', description: 'Collected from the gate by the unit' },
};

/** The state to show for a delivery row: held and collected parcels first, then the server status. */
export function deliveryState(d: { status: DeliveryStatus | string; heldAtGate?: boolean | number | null; collectedAt?: string | null }): DeliveryState {
  if (d.collectedAt) return 'COLLECTED';
  if (d.heldAtGate && ['RECEIVED', 'DEPARTED'].includes(d.status)) return 'HELD_AT_GATE';
  return d.status as DeliveryStatus;
}
