import {
  ALERT_SEVERITY_TONE,
  ALERT_STATUS_INFO,
  CREDENTIAL_STATUS_INFO,
  DELIVERY_STATUS_INFO,
  EXCEPTION_STATUS_INFO,
  MANUAL_REVIEW_INFO,
  REGISTER_CATEGORY_LABEL,
  RESULT_INFO,
  VEHICLE_AUTH_INFO,
  VISIT_STATUS_INFO,
  UNIT_STATUS_INFO,
  type AlertSeverity,
  type AlertStatus,
  type CredentialStatus,
  type DeliveryStatus,
  type ExceptionStatus,
  type ManualReviewStatus,
  type RegisterCategory,
  type ResultCode,
  type VehicleAuthStatus,
  type VisitStatus,
  type UnitStatus,
  type ApprovalMethod,
} from '../../../shared/constants';
import { ArrowDownLeft, ArrowUpRight, Building2 } from 'lucide-react';
import { Badge, Pill, cx } from './ui';
import {
  DELIVERY_STATE_INFO,
  approvalMethodLabel,
  deliveryState,
  personTypeLabel,
  siteKindLabel,
  titleCase,
  unitLabel,
  type DeliveryState,
} from '../lib/format';

export const VisitStatusBadge = ({ status }: { status: VisitStatus }) => <Badge tone={VISIT_STATUS_INFO[status]?.tone ?? 'neutral'}>{VISIT_STATUS_INFO[status]?.label ?? status}</Badge>;
/**
 * Delivery status. Pass `heldAtGate` and `collectedAt` (delivery rows carry both) to show
 * "Held at gate" and "Collected" for parcels left at the gate.
 */
export function DeliveryStatusBadge({ status, heldAtGate, collectedAt }: { status: DeliveryStatus; heldAtGate?: boolean | number | null; collectedAt?: string | null }) {
  const state: DeliveryState = deliveryState({ status, heldAtGate, collectedAt });
  const info = DELIVERY_STATE_INFO[state] ?? DELIVERY_STATUS_INFO[status];
  return <Badge tone={info?.tone ?? 'neutral'}>{info?.label ?? titleCase(status)}</Badge>;
}
export const CredentialStatusBadge = ({ status }: { status: CredentialStatus }) => <Badge tone={CREDENTIAL_STATUS_INFO[status]?.tone ?? 'neutral'}>{CREDENTIAL_STATUS_INFO[status]?.label ?? status}</Badge>;
export const AlertStatusBadge = ({ status }: { status: AlertStatus }) => <Badge tone={ALERT_STATUS_INFO[status]?.tone ?? 'neutral'}>{ALERT_STATUS_INFO[status]?.label ?? status}</Badge>;
export const SeverityBadge = ({ severity }: { severity: AlertSeverity }) => (
  <Badge tone={ALERT_SEVERITY_TONE[severity] ?? 'neutral'} icon={false} className="tracking-wide uppercase">
    {severity}
  </Badge>
);
export const ExceptionStatusBadge = ({ status }: { status: ExceptionStatus }) => <Badge tone={EXCEPTION_STATUS_INFO[status]?.tone ?? 'neutral'}>{EXCEPTION_STATUS_INFO[status]?.label ?? status}</Badge>;
export const ReviewStatusBadge = ({ status }: { status: ManualReviewStatus }) => <Badge tone={MANUAL_REVIEW_INFO[status]?.tone ?? 'neutral'}>{MANUAL_REVIEW_INFO[status]?.label ?? status}</Badge>;
export const ResultBadge = ({ result }: { result: ResultCode }) => <Badge tone={RESULT_INFO[result]?.tone ?? 'neutral'}>{RESULT_INFO[result]?.label ?? titleCase(result)}</Badge>;
export const VehicleAuthBadge = ({ status }: { status: VehicleAuthStatus }) => <Badge tone={VEHICLE_AUTH_INFO[status]?.tone ?? 'neutral'}>{VEHICLE_AUTH_INFO[status]?.label ?? status}</Badge>;

export function PersonStatusBadge({ status }: { status: 'ACTIVE' | 'INACTIVE' | 'CANCELLED' | string }) {
  return <Badge tone={status === 'ACTIVE' ? 'success' : status === 'CANCELLED' ? 'danger' : 'neutral'}>{titleCase(status)}</Badge>;
}

export function PresenceBadge({ state }: { state?: 'INSIDE' | 'OUTSIDE' | null }) {
  if (state === 'INSIDE') return <Badge tone="success">Inside</Badge>;
  if (state === 'OUTSIDE') return <Badge tone="neutral">Outside</Badge>;
  return <Badge tone="neutral" icon={false}>No movement</Badge>;
}

export function EventTypeBadge({ type, voided }: { type: 'ENTRY' | 'EXIT'; voided?: boolean | number }) {
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs font-semibold', voided ? 'text-ink-3 line-through' : type === 'ENTRY' ? 'text-ok' : 'text-info')}>
      {type === 'ENTRY' ? <ArrowDownLeft className="size-3.5" aria-hidden /> : <ArrowUpRight className="size-3.5" aria-hidden />}
      {type === 'ENTRY' ? 'Entry' : 'Exit'}
      {voided ? <span className="ml-1 font-normal no-underline">(voided)</span> : null}
    </span>
  );
}

export function CategoryPill({ category }: { category: RegisterCategory | string }) {
  return <Pill>{REGISTER_CATEGORY_LABEL[category as RegisterCategory] ?? titleCase(category)}</Pill>;
}

export function SimulatedTag({ children = 'Simulated' }: { children?: string }) {
  return (
    <span className="inline-flex items-center rounded-md border border-dashed border-gold-500/60 bg-gold-100 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-gold-600 uppercase">
      {children}
    </span>
  );
}

export const UnitStatusBadge = ({ status }: { status: UnitStatus | string }) => (
  <Badge tone={UNIT_STATUS_INFO[status as UnitStatus]?.tone ?? 'neutral'}>{UNIT_STATUS_INFO[status as UnitStatus]?.label ?? titleCase(status)}</Badge>
);

/** Resident, Employee or Site staff. */
export function PersonTypePill({ type }: { type?: string | null }) {
  if (!type) return null;
  return <Pill className="whitespace-nowrap">{personTypeLabel(type)}</Pill>;
}

/** How a visit was approved; intercom confirmations are called out because they carry a named confirmer. */
export function ApprovalMethodBadge({ method }: { method?: ApprovalMethod | string | null }) {
  if (!method) return null;
  return (
    <Badge tone={method === 'INTERCOM' ? 'warning' : 'info'} icon={false}>
      {approvalMethodLabel(method)}
    </Badge>
  );
}

/** "Management office", or the site type ("Residential", "Commercial", "Mixed use"). */
export function SiteTypePill({ kind, siteType }: { kind?: string | null; siteType?: string | null }) {
  return <Pill className="whitespace-nowrap">{siteKindLabel(kind, siteType)}</Pill>;
}

/** A unit by code plus occupant, e.g. "A-1204 · Mehta family". Renders nothing without a code. */
export function UnitChip({ code, occupant, className }: { code?: string | null; occupant?: string | null; className?: string }) {
  if (!code) return null;
  return (
    <span className={cx('inline-flex max-w-full min-w-0 items-center gap-1.5 text-[13px] text-ink-2', className)} title={unitLabel(code, occupant)}>
      <Building2 className="size-3.5 shrink-0 text-ink-3" aria-hidden />
      <span className="font-semibold whitespace-nowrap text-ink">{code}</span>
      {occupant && <span className="truncate">· {occupant}</span>}
    </span>
  );
}
