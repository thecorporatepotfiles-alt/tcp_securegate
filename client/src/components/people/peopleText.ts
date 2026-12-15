import { CREDENTIAL_STATUS_INFO, RESIDENT_RELATIONSHIPS, type CredentialStatus, type PersonType } from '../../../../shared/constants';
import { ownerTypeLabel, titleCase } from '../../lib/format';

/** Person type choices with a one-line explanation, for the people form. */
export const PERSON_TYPE_CHOICES: { value: PersonType; label: string; description: string }[] = [
  { value: 'RESIDENT', label: 'Resident', description: 'Lives in a flat or villa: owner, tenant or family member' },
  { value: 'EMPLOYEE', label: 'Employee', description: 'Works for a tenant company at an office or shop' },
  { value: 'SITE_STAFF', label: 'Site staff', description: 'Housekeeping, maintenance, security or the site office' },
];

/** Tabs of the people directory. */
export const PERSON_TYPE_TABS: { value: '' | PersonType; label: string }[] = [
  { value: '', label: 'Everyone' },
  { value: 'RESIDENT', label: 'Residents' },
  { value: 'EMPLOYEE', label: 'Employees' },
  { value: 'SITE_STAFF', label: 'Site staff' },
];

export const RESIDENT_RELATIONSHIP_CHOICES = RESIDENT_RELATIONSHIPS.map((r) => ({ value: r as string, label: r as string }));

/** Suggested roles for site staff (free text; the person's role on the site team). */
export const SITE_STAFF_ROLE_SUGGESTIONS = ['Supervisor', 'Housekeeping staff', 'Maintenance technician', 'Facility office staff', 'Gardener', 'Security supervisor'];

/** Suggested teams for site staff when the site has none recorded yet. */
export const SITE_STAFF_TEAM_SUGGESTIONS = ['Housekeeping', 'Maintenance', 'Security', 'Facility office', 'Landscaping'];

/** Member ID prefix letter used by the demo data: GMR-R-00100 (resident), OBP-E-00051 (employee), GMR-S-00011 (site staff). */
export function memberIdExample(siteCode: string | null | undefined, personType: PersonType): string {
  const letter = personType === 'RESIDENT' ? 'R' : personType === 'EMPLOYEE' ? 'E' : 'S';
  return `${siteCode || 'SITE'}-${letter}-10001`;
}

/** Holder of an access card or tag (credential holder type). */
export function cardHolderTypeLabel(holderType?: string | null): string {
  if (holderType === 'PERSONNEL') return 'Resident / employee / staff';
  if (holderType === 'CONTRACTOR') return 'Staff & vendors';
  return titleCase(holderType);
}

/**
 * Vehicle owner type. PERSONNEL covers residents, employees and site staff, so it reads
 * "Resident / employee / staff" here (the shared label omits site staff); the rest use the shared labels.
 */
export function vehicleOwnerTypeLabel(code?: string | null): string {
  return code === 'PERSONNEL' ? 'Resident / employee / staff' : ownerTypeLabel(code);
}

const CARD_HISTORY_LABEL: Record<string, string> = {
  ISSUED: 'Issued',
  ISSUED_AS_REPLACEMENT: 'Issued as a replacement',
  REACTIVATED: 'Reactivated',
  BLOCKED: 'Blocked',
  REPORTED_LOST: 'Reported lost',
  DEACTIVATED: 'Deactivated',
  REPLACED: 'Replaced by a new card',
  EXPIRED: 'Expired',
};
/** An access card history action, e.g. ISSUED_AS_REPLACEMENT → "Issued as a replacement". */
export const cardHistoryLabel = (action?: string | null) => (action ? (CARD_HISTORY_LABEL[action] ?? titleCase(action)) : '—');

/** An access card status as people read it ("Reported lost", "Replaced"), never the code. */
export const cardStatusLabel = (status?: string | null) => (status ? (CREDENTIAL_STATUS_INFO[status as CredentialStatus]?.label ?? titleCase(status)) : '—');

/** Filter selects: two to a row on phones, natural width from sm up. */
export const FILTER_SELECT = 'w-[calc(50%-0.25rem)] sm:w-auto';
/** The compact unit picker in a filter bar: full width on phones. */
export const FILTER_UNIT = 'w-full sm:w-auto';
