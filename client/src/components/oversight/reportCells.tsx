import type { ReactNode } from 'react';
import {
  VERIFICATION_METHOD_LABEL,
  ALERT_STATUS_INFO,
  ALERT_TYPE_INFO,
  CREDENTIAL_STATUS_INFO,
  DELIVERY_STATUS_INFO,
  EXCEPTION_CATEGORY_LABEL,
  EXCEPTION_STATUS_INFO,
  REGISTER_CATEGORY_LABEL,
  RESULT_INFO,
  ROLE_INFO,
  VISIT_STATUS_INFO,
  APPROVAL_METHOD_LABEL,
  CONTRACTOR_CATEGORY_LABEL,
  DEFAULT_DELIVERY_CATEGORIES,
  DEFAULT_VEHICLE_CATEGORIES,
  GATE_MODE_LABEL,
  GATE_TYPE_LABEL,
  LOCATION_KIND_LABEL,
  PERSON_TYPE_LABEL,
  SITE_TYPE_LABEL,
  UNIT_STATUS_INFO,
  UNIT_TYPE_LABEL,
  VEHICLE_AUTH_INFO,
  VEHICLE_OWNER_TYPE_LABEL,
  type Tone,
} from '../../../../shared/constants';
import { fmtDate, fmtDateTime, subjectOrgText, subjectRefText, titleCase } from '../../lib/format';
import { Badge, Pill } from '../ui';
import { EventTypeBadge } from '../status';
import { OutcomeBadge } from './OutcomeBadge';

export interface ReportColumn {
  key: string;
  label: string;
  type?: 'datetime' | 'date' | 'text' | 'number' | 'status' | 'bool';
}

const AUDIT_OUTCOME: Record<string, { label: string; tone: Tone }> = {
  SUCCESS: { label: 'Success', tone: 'success' },
  DENIED: { label: 'Denied', tone: 'danger' },
  FAILURE: { label: 'Failure', tone: 'warning' },
};

const CREDENTIAL_ACTION: Record<string, string> = {
  ISSUED: 'Issued',
  ISSUED_AS_REPLACEMENT: 'Issued as replacement',
  BLOCKED: 'Blocked',
  REPORTED_LOST: 'Reported lost',
  DEACTIVATED: 'Deactivated',
  REACTIVATED: 'Reactivated',
  REPLACED: 'Replaced',
  EXPIRED: 'Expired',
};

/** Labels that depend on the column: the same code can mean different things (e.g. AUTHORIZED, OTHER, PERSONNEL). */
const COLUMN_LABELS: Record<string, Record<string, string>> = {
  mode: GATE_MODE_LABEL,
  gateType: GATE_TYPE_LABEL,
  ownerType: VEHICLE_OWNER_TYPE_LABEL,
  personType: PERSON_TYPE_LABEL,
  unitType: UNIT_TYPE_LABEL,
  siteType: SITE_TYPE_LABEL,
  approvalMethod: APPROVAL_METHOD_LABEL,
  kind: LOCATION_KIND_LABEL,
};
const DELIVERY_CATEGORY = Object.fromEntries(DEFAULT_DELIVERY_CATEGORIES.map((c) => [c.code, c.label]));
const VEHICLE_CATEGORY = Object.fromEntries(DEFAULT_VEHICLE_CATEGORIES.map((c) => [c.code, c.label]));
/** Codes with one meaning wherever they appear, checked after the status maps. */
const OTHER_LABELS: Record<string, string>[] = [PERSON_TYPE_LABEL, UNIT_TYPE_LABEL, SITE_TYPE_LABEL, APPROVAL_METHOD_LABEL, CONTRACTOR_CATEGORY_LABEL, DELIVERY_CATEGORY, VEHICLE_CATEGORY, VEHICLE_OWNER_TYPE_LABEL, GATE_TYPE_LABEL];

/** Human label + tone for a status-like code, whatever report it comes from (reportKey narrows ambiguous codes). */
export function codeInfo(code: string, columnKey?: string, reportKey?: string): { label: string; tone?: Tone } {
  if (columnKey && COLUMN_LABELS[columnKey]?.[code]) return { label: COLUMN_LABELS[columnKey][code] };
  if (columnKey === 'authorizationStatus' && code in VEHICLE_AUTH_INFO) return VEHICLE_AUTH_INFO[code as keyof typeof VEHICLE_AUTH_INFO];
  if (columnKey === 'status' && reportKey?.startsWith('vehicle') && code in VEHICLE_AUTH_INFO) return VEHICLE_AUTH_INFO[code as keyof typeof VEHICLE_AUTH_INFO];
  if (columnKey === 'category' && reportKey?.startsWith('deliver') && DELIVERY_CATEGORY[code]) return { label: DELIVERY_CATEGORY[code] };
  if (columnKey === 'category' && reportKey?.startsWith('vehicle') && VEHICLE_CATEGORY[code]) return { label: VEHICLE_CATEGORY[code] };
  if (columnKey === 'outcome' && AUDIT_OUTCOME[code]) return AUDIT_OUTCOME[code];
  if (columnKey === 'action' && CREDENTIAL_ACTION[code]) return { label: CREDENTIAL_ACTION[code] };
  if (columnKey === 'actorRole' && code in ROLE_INFO) return { label: ROLE_INFO[code as keyof typeof ROLE_INFO].name };
  if (code in RESULT_INFO) return RESULT_INFO[code as keyof typeof RESULT_INFO];
  if (columnKey === 'category' && code in EXCEPTION_CATEGORY_LABEL) return { label: EXCEPTION_CATEGORY_LABEL[code as keyof typeof EXCEPTION_CATEGORY_LABEL] };
  if (code in REGISTER_CATEGORY_LABEL) return { label: REGISTER_CATEGORY_LABEL[code as keyof typeof REGISTER_CATEGORY_LABEL] };
  if (code in VISIT_STATUS_INFO) return VISIT_STATUS_INFO[code as keyof typeof VISIT_STATUS_INFO];
  if (code in DELIVERY_STATUS_INFO) return DELIVERY_STATUS_INFO[code as keyof typeof DELIVERY_STATUS_INFO];
  if (code in EXCEPTION_STATUS_INFO) return EXCEPTION_STATUS_INFO[code as keyof typeof EXCEPTION_STATUS_INFO];
  if (code in ALERT_STATUS_INFO) return ALERT_STATUS_INFO[code as keyof typeof ALERT_STATUS_INFO];
  if (code in CREDENTIAL_STATUS_INFO) return CREDENTIAL_STATUS_INFO[code as keyof typeof CREDENTIAL_STATUS_INFO];
  if (code in AUDIT_OUTCOME) return AUDIT_OUTCOME[code];
  if (code in CREDENTIAL_ACTION) return { label: CREDENTIAL_ACTION[code] };
  if (code === 'REVOKED') return { label: 'Revoked', tone: 'danger' };
  if (code === 'PRE_REGISTERED') return { label: 'Pre-registered' };
  if (code === 'WALK_IN') return { label: 'Walk-in' };
  if (code in UNIT_STATUS_INFO) return UNIT_STATUS_INFO[code as keyof typeof UNIT_STATUS_INFO];
  for (const map of OTHER_LABELS) if (map[code]) return { label: map[code] };
  return { label: titleCase(code) };
}

/** A code inside audit metadata, shown by its label: type → alert type, method → approval or verification method. */
function metadataCode(key: string, code: string): string {
  if (key === 'type' && code in ALERT_TYPE_INFO) return ALERT_TYPE_INFO[code as keyof typeof ALERT_TYPE_INFO].label;
  if (key === 'method' || key === 'approvalMethod') {
    const label = APPROVAL_METHOD_LABEL[code as keyof typeof APPROVAL_METHOD_LABEL] ?? VERIFICATION_METHOD_LABEL[code as keyof typeof VERIFICATION_METHOD_LABEL];
    if (label) return label;
  }
  return codeInfo(code, key).label;
}

/** Compact, readable rendering of an audit metadata JSON blob. */
export function MetadataSummary({ raw }: { raw: unknown }) {
  if (raw == null || raw === '') return <span className="text-ink-3">—</span>;
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return <span className="text-xs text-ink-2">{raw}</span>;
    }
  }
  if (typeof data !== 'object' || data === null) return <span className="text-xs text-ink-2">{String(data)}</span>;
  const entries = Object.entries(data as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (entries.length === 0) return <span className="text-ink-3">—</span>;
  const show = (v: unknown, key = ''): string => {
    if (Array.isArray(v)) return v.length ? v.map((x) => show(x, key)).join(', ') : 'none';
    if (typeof v === 'string' && /^[A-Z][A-Z0-9_]+$/.test(v)) return metadataCode(key, v);
    if (typeof v === 'object' && v) {
      return Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== null && x !== undefined && x !== '')
        .map(([k, x]) => `${k}: ${show(x, k)}`)
        .join('; ');
    }
    return String(v);
  };
  return (
    <dl className="flex max-w-md flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {entries.slice(0, 6).map(([k, v]) => (
        <div key={k} className="flex min-w-0 gap-1">
          <dt className="text-ink-3">{k}:</dt>
          <dd className="truncate text-ink-2" title={show(v, k)}>
            {show(v, k)}
          </dd>
        </div>
      ))}
      {entries.length > 6 && <span className="text-ink-3">+{entries.length - 6} more</span>}
    </dl>
  );
}

const SHORT_METHOD: Record<string, string> = {
  CREDENTIAL: 'Card number',
  MOCK_READER: 'Card reader (simulated)',
  QR: 'QR (simulated)',
  REFERENCE: 'Manual reference',
  PLATE: 'Plate lookup',
  ADMIN_CORRECTION: 'Correction',
};
const REFERENCE_KEYS = new Set(['reference', 'subjectReference', 'entityRef', 'inputDisplay', 'credentialNumber', 'holderReference', 'relatedReference']);
const LONG_TEXT_KEYS = new Set(['description', 'purpose', 'reason', 'detail', 'resolutionNote', 'title', 'destination']);

export function methodLabel(code: string): string {
  return SHORT_METHOD[code] ?? VERIFICATION_METHOD_LABEL[code as keyof typeof VERIFICATION_METHOD_LABEL] ?? code;
}

/**
 * One report cell. Pass the whole row when you have it: movement rows carry subjectType, which tells a vehicle's
 * owner-type or category fallback (e.g. PERSONNEL, TWO_WHEELER) apart from free text, so it can be shown as a label.
 */
export function renderReportCell(col: ReportColumn, value: unknown, reportKey?: string, row?: Record<string, unknown>): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-ink-3">—</span>;
  if (col.key === 'metadata') return <MetadataSummary raw={value} />;
  switch (col.type) {
    case 'datetime':
      return <span className="whitespace-nowrap">{fmtDateTime(String(value))}</span>;
    case 'date':
      return <span className="whitespace-nowrap">{fmtDate(String(value))}</span>;
    case 'number':
      return <span className="tabular-nums">{Number(value).toLocaleString('en-IN')}</span>;
    case 'bool':
      return Number(value) ? <Badge tone="neutral">Yes</Badge> : <span className="text-ink-3">—</span>;
    case 'status': {
      const code = String(value);
      if (col.key === 'eventType' && (code === 'ENTRY' || code === 'EXIT')) return <EventTypeBadge type={code} />;
      if (col.key === 'outcome' && ['RECORDED', 'RECORDED_AFTER_REVIEW', 'CORRECTION_ENTRY'].includes(code)) return <OutcomeBadge outcome={code} />;
      const info = codeInfo(code, col.key, reportKey);
      return info.tone ? <Badge tone={info.tone}>{info.label}</Badge> : <Pill className="whitespace-nowrap">{info.label}</Pill>;
    }
    default: {
      const text = String(value);
      const subjectType = typeof row?.subjectType === 'string' ? row.subjectType : null;
      if (col.key === 'subjectOrganization') return <span className="whitespace-nowrap">{subjectOrgText(subjectType, text)}</span>;
      if (col.key === 'subjectReference') {
        const label = subjectRefText(subjectType, text);
        if (label !== text) return <span className="whitespace-nowrap">{label}</span>;
      }
      if (col.key === 'method' || col.key === 'verificationMethod') return <span className="whitespace-nowrap" title={VERIFICATION_METHOD_LABEL[text as keyof typeof VERIFICATION_METHOD_LABEL]}>{methodLabel(text)}</span>;
      if (REFERENCE_KEYS.has(col.key)) return <span className="font-mono text-xs whitespace-nowrap text-ink-2">{text}</span>;
      if (LONG_TEXT_KEYS.has(col.key)) return <span className="block max-w-xs min-w-[180px] break-words">{text}</span>;
      return <span className="whitespace-nowrap">{text}</span>;
    }
  }
}
