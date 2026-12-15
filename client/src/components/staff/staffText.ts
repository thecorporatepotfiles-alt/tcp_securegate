import { CONTRACTOR_CATEGORIES, type ContractorCategory } from '../../../../shared/constants';

/** Short names for the three kinds of staff & vendors (the internal code SERVICE is daily help). */
export const STAFF_KIND: Record<ContractorCategory, { label: string; plural: string; hint: string; examples: string }> = {
  SERVICE: { label: 'Daily help', plural: 'Daily help', hint: 'Works in homes or offices on set days', examples: 'Maid, cook, driver, nanny' },
  VENDOR: { label: 'Vendor', plural: 'Vendors', hint: 'Comes when called for a job', examples: 'Plumber, electrician, pest control' },
  CONTRACTOR: { label: 'Contractor', plural: 'Contractors', hint: 'Works for the site under a contract', examples: 'Housekeeping, lift maintenance, interiors' },
};

export const STAFF_KIND_ORDER: ContractorCategory[] = ['SERVICE', 'VENDOR', 'CONTRACTOR'];

export const staffKindLabel = (code?: string | null) => (code && code in STAFF_KIND ? STAFF_KIND[code as ContractorCategory].label : '—');

export const STAFF_KIND_OPTIONS = STAFF_KIND_ORDER.filter((c) => CONTRACTOR_CATEGORIES.includes(c)).map((c) => ({ value: c, label: STAFF_KIND[c].label }));

/** Agency / company categories read as what they supply. */
export const AGENCY_KIND_OPTIONS = STAFF_KIND_ORDER.map((c) => ({ value: c, label: c === 'SERVICE' ? 'Daily help / service agency' : c === 'VENDOR' ? 'Vendor' : 'Contractor' }));
export const agencyKindLabel = (code?: string | null) => AGENCY_KIND_OPTIONS.find((o) => o.value === code)?.label ?? '—';
