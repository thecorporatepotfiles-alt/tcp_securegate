import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Ban, CheckCircle2, Clock, Hand, Phone, ShieldCheck, UserCheck, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { approvalMethodLabel, fmtDate, fmtDateTime, fmtTime } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, UnitLookup } from '../lib/types';
import { VISIT_STATUS_INFO, type Tone, type VisitStatus } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Avatar, Badge, Button, Card, CardHeader, DataTable, EmptyState, ErrorState, KeyValue, Notice, PageHeader, Pill, Spinner, Timeline, cx } from '../components/ui';
import { ApprovalMethodBadge, UnitChip, VisitStatusBadge } from '../components/status';
import { MovementTable } from '../components/MovementTable';
import { ReasonModal } from '../components/visitors/ReasonModal';
import { PassCard, PassPrintStyle } from '../components/visitors/PassCard';
import { decisionRouteDetail, decisionRouteTitle } from '../components/visitors/visitText';
import { keepCodes } from '../components/visitors/keepCodes';

type ActionKind = 'approve' | 'reject' | 'security' | 'cancel' | null;

const PASS_TONE: Record<string, Tone> = { ACTIVE: 'success', USED: 'neutral', EXPIRED: 'neutral', REVOKED: 'danger' };
const PASS_LABEL: Record<string, string> = { ACTIVE: 'Active', USED: 'Used', EXPIRED: 'Expired', REVOKED: 'Cancelled' };

export default function VisitorDetailPage() {
  const id = Number(useParams().id);
  const { me, can } = useAuth();
  const key = ['visits', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Row>(`/visits/${id}`), refetchInterval: 30_000 });
  const [action, setAction] = useState<ActionKind>(null);
  const v = q.data;
  const showPass = !!v?.permissions?.canViewPass && (v?.passes ?? []).some((p: Row) => ['ACTIVE', 'USED', 'EXPIRED'].includes(p.status));
  const pass = useQuery({ queryKey: ['visits', 'pass', id], queryFn: () => api.get<Row>(`/visits/${id}/pass`), enabled: showPass });
  // Staff who can search units learn the unit's host accounts: a visit host who is not one of them is the site office.
  const unitHosts = useQuery({
    queryKey: ['lookup', 'units', v?.locationId ?? null, v?.hostUnitCode ?? ''],
    queryFn: () => api.get<UnitLookup[]>('/lookups/units', { locationId: v!.locationId, q: v!.hostUnitCode }),
    enabled: !!v?.hostUnitId && !!v?.hostUnitCode && !me?.user.unitId && can('units.view'),
    select: (rows: UnitLookup[]) => rows.find((u) => u.id === v?.hostUnitId)?.hosts ?? null,
    retry: false,
    staleTime: 60_000,
  });

  const invalidate = [key, ['visits'], ['visits', 'pass', id], ['me', 'home'], ['notifications']];
  const done = { invalidate, onSuccess: () => setAction(null) };
  const approve = useAction((note: string) => api.post(`/visits/${id}/approve`, { reason: note || undefined }), { success: 'Visit approved. The pass is ready.', ...done });
  const reject = useAction((reason: string) => api.post(`/visits/${id}/reject`, { reason }), { success: 'Visit declined', ...done });
  const security = useAction((note: string) => api.post(`/visits/${id}/security-check`, { note }), { success: 'ID check recorded; pass issued', ...done });
  const cancel = useAction((reason: string) => api.post(`/visits/${id}/cancel`, { reason }), { success: 'Visit cancelled and pass revoked', ...done });
  const acknowledge = useAction(() => api.post(`/visits/${id}/acknowledge`), { success: 'Marked as seen', invalidate });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !v) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const perms = v.permissions as Record<string, boolean>;
  const status = v.status as VisitStatus;
  const awaitingCheck = status === 'APPROVED' && !!v.requiresSecurityCheck && !v.securityCheckedAt;
  const isHost = !!me?.user.unitId;
  const ownUnit = isHost && v.hostUnitId != null && v.hostUnitId === me?.user.unitId;
  // A host may open its own unit; staff need units.view.
  const unitHref = v.hostUnitId && (can('units.view') || ownUnit) ? paths.unit(v.hostUnitId) : null;
  const routeTitle = decisionRouteTitle(v.decisionRoute, v);
  // The unit's own hosts read the intercom route as what happens to them; everyone else gets the general rule.
  const routeDetail =
    v.decisionRoute === 'GATE' && ownUnit
      ? 'Nobody else at your unit approves visitors in the app. When the visitor is at the gate, the guard confirms the visit with you by intercom or phone, and the pass is issued then.'
      : decisionRouteDetail(v.decisionRoute, v);
  // A creator who may not decide their own visit is told who does — except on the intercom route, where nobody decides in the app.
  const selfBlockedText =
    perms.selfApprovalBlocked && v.decisionRoute !== 'GATE'
      ? v.decisionRoute === 'APPROVER'
        ? `You registered this visit, so ${v.approvingOfficerName ?? 'the assigned approver'} approves or declines it.`
        : `You registered this visit, so another host of ${v.hostUnitCode ?? 'the unit'} approves or declines it.`
      : null;
  // The intercom reason repeats the confirmer's name; only a note the guard added is worth showing.
  const approvalNote =
    v.approval?.reason && v.approvalMethod !== 'AUTO_HOST_INVITE'
      ? v.approvalMethod === 'INTERCOM'
        ? String(v.approval.reason)
            .replace(/^Confirmed by intercom \/ phone with [^:]*:?\s*/, '')
            .trim() || null
        : v.approval.reason
      : null;
  // For a unit without an app account the visit's host is the site office: say so rather than show a bare name.
  const hostIsSiteOffice = !!v.hostUnitId && unitHosts.data != null && !unitHosts.data.some((h) => h.userId === v.hostUserId);
  const unitText = v.hostUnitCode ? (
    unitHref ? (
      <Link to={unitHref} className="hover:underline">
        <UnitChip code={v.hostUnitCode} occupant={v.hostUnitOccupant} />
      </Link>
    ) : (
      <UnitChip code={v.hostUnitCode} occupant={v.hostUnitOccupant} />
    )
  ) : null;
  // The approver line: who decides now, or who decided.
  const approverValue = v.approval
    ? v.approval.reviewer
    : v.decisionRoute === 'GATE'
      ? 'Intercom at the gate'
      : v.decisionRoute === 'UNIT'
        ? `Any host of ${v.hostUnitCode ?? 'the unit'}`
        : v.approvingOfficerName;
  const backTo = { to: paths.visitors, label: isHost ? 'My visitors' : 'Visitors' };
  const atGate = status === 'HOST_NOTIFIED' || status === 'WAITING' || status === 'ARRIVED';

  return (
    <>
      <PassPrintStyle />
      <PageHeader
        back={backTo}
        eyebrow={`Visit ${v.reference}${v.source === 'WALK_IN' ? ' · Walk-in' : ''}`}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={v.visitorName} size={44} tone="gold" />
            <span className="min-w-0 break-words">{v.visitorName}</span>
            <VisitStatusBadge status={status} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {v.hostUnitCode && <UnitChip code={v.hostUnitCode} occupant={v.hostUnitOccupant} />}
            {v.hostUnitCode && <span aria-hidden className="text-ink-3">·</span>}
            <span>{v.visitorCompany ?? 'Individual visitor'}</span>
          </span>
        }
        actions={
          <>
            {perms.canAcknowledge && !perms.canApprove && (
              <Button icon={<Hand className="size-4" />} loading={acknowledge.isPending} onClick={() => acknowledge.mutate(undefined)}>
                {ownUnit ? 'Mark as seen' : 'Acknowledge arrival'}
              </Button>
            )}
            {perms.canSecurityCheck && (
              <Button variant="primary" icon={<ShieldCheck className="size-4" />} onClick={() => setAction('security')}>
                Record ID check
              </Button>
            )}
            {perms.canCancel && (
              <Button icon={<Ban className="size-4" />} onClick={() => setAction('cancel')}>
                Cancel visit
              </Button>
            )}
          </>
        }
      />

      <div className="no-print mb-5 grid gap-3">
        {perms.canApprove ? (
          <Card className="border-forest-200">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink">{ownUnit ? 'Waiting for your answer' : (keepCodes(routeTitle, v.hostUnitCode) ?? 'Waiting for your decision')}</h2>
                <p className="mt-0.5 text-sm text-ink-2">
                  {atGate ? `${v.visitorName} is at the gate${v.arrivedAt ? ` since ${fmtTime(v.arrivedAt)}` : ''}. ` : `${fmtDate(v.visitDate)}, ${fmtTime(v.expectedArrival)}–${fmtTime(v.expectedDeparture)}. `}
                  {keepCodes(ownUnit ? `Any host of ${v.hostUnitCode ?? 'your unit'} can approve or decline.` : routeDetail, v.hostUnitCode)}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 md:flex md:shrink-0">
                <Button variant="primary" size="lg" icon={<CheckCircle2 className="size-4" />} onClick={() => setAction('approve')}>
                  Approve
                </Button>
                <Button variant="danger" size="lg" icon={<XCircle className="size-4" />} onClick={() => setAction('reject')}>
                  Decline
                </Button>
              </div>
            </div>
          </Card>
        ) : (
          routeTitle && (
            <Notice tone={v.decisionRoute === 'GATE' ? 'warning' : 'info'} title={keepCodes(routeTitle, v.hostUnitCode)}>
              {keepCodes(routeDetail, v.hostUnitCode)}
              {atGate ? <span className="block">The visitor is at the gate{v.arrivedAt ? ` since ${fmtTime(v.arrivedAt)}` : ''}.</span> : null}
            </Notice>
          )
        )}
        {selfBlockedText && (
          <Notice tone="info" title="Someone else decides this one">
            {keepCodes(selfBlockedText, v.hostUnitCode)}
          </Notice>
        )}
        {awaitingCheck && (
          <Notice tone="warning" title="ID check pending">
            The visit is approved, but the pass is issued only after someone at the site records the ID check.
          </Notice>
        )}
        {status === 'OVERDUE' && (
          <Notice tone="danger" title="Overdue">
            The visitor is recorded inside after the expected departure ({fmtDateTime(v.expectedDeparture)}). The gate can still record the exit.
          </Notice>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="no-print grid min-w-0 content-start gap-5">
          <Card>
            <CardHeader title="Visit details" />
            <KeyValue
              items={[
                { label: 'Unit', value: unitText, hidden: !v.hostUnitCode },
                { label: 'Date', value: fmtDate(v.visitDate) },
                { label: 'Expected', value: `${fmtTime(v.expectedArrival)} – ${fmtTime(v.expectedDeparture)}` },
                { label: 'Purpose', value: v.purpose },
                { label: 'Destination', value: v.destination },
                {
                  label: hostIsSiteOffice ? 'Host (site office)' : 'Host',
                  value: hostIsSiteOffice
                    ? `${v.hostName} · the unit has no app account`
                    : `${v.hostName}${!v.hostUnitCode && v.hostDepartment ? ` · ${v.hostDepartment}` : ''}`,
                },
                { label: 'Site', value: v.locationName },
                { label: 'Registered by', value: `${v.createdByName} · ${fmtDateTime(v.createdAt)}` },
                { label: 'Visitor contact', value: [v.visitorPhone, v.visitorEmail].filter(Boolean).join(' · ') || '—' },
                { label: 'Vehicle', value: v.vehicleRegistration ? <Pill className="font-mono">{v.vehicleRegistration}</Pill> : 'None' },
                { label: 'At the gate', value: fmtDateTime(v.arrivedAt), hidden: !v.arrivedAt },
                { label: 'Seen by the unit', value: fmtDateTime(v.hostAcknowledgedAt), hidden: !v.hostAcknowledgedAt },
                { label: 'Entered', value: fmtDateTime(v.enteredAt), hidden: !v.enteredAt },
                { label: 'Left', value: fmtDateTime(v.exitedAt), hidden: !v.exitedAt },
                { label: 'Cancellation reason', value: v.cancelledReason, hidden: !v.cancelledReason },
                { label: 'Note for the gate', value: v.notes, hidden: !v.notes },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="Approval" subtitle="Visit registered → approved by the unit (or confirmed by intercom) → pass → checked at the gate → entry recorded" />
            {v.approval ? (
              <div className="flex items-start gap-3">
                {v.approval.decision === 'APPROVED' ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" aria-hidden /> : <XCircle className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden />}
                <div className="min-w-0 text-sm">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {v.approval.decision === 'APPROVED'
                      ? v.approvalMethod === 'INTERCOM'
                        ? `Confirmed by intercom with ${v.intercomConfirmedBy ?? 'the unit'}`
                        : v.approvalMethod === 'AUTO_HOST_INVITE'
                          ? `Approved automatically: invited by ${v.approval.reviewer}`
                          : `Approved by ${v.approval.reviewer}`
                      : `Declined by ${v.approval.reviewer}`}
                    <ApprovalMethodBadge method={v.approvalMethod} />
                  </div>
                  <div className="text-xs text-ink-3">
                    {fmtDateTime(v.approval.createdAt)}
                    {v.approvalMethod === 'INTERCOM' ? ` · recorded at the gate by ${v.approval.reviewer}` : ''}
                  </div>
                  {approvalNote && <div className="mt-1 break-words text-ink-2">“{approvalNote}”</div>}
                </div>
              </div>
            ) : ['CANCELLED', 'EXPIRED'].includes(status) ? (
              <p className="text-sm text-ink-3">No decision was recorded before the visit was {status === 'CANCELLED' ? 'cancelled' : 'expired'}.</p>
            ) : routeTitle ? (
              <p className="flex items-center gap-2 text-sm font-medium text-ink">
                {v.decisionRoute === 'GATE' ? <Phone className="size-4 shrink-0 text-warn" aria-hidden /> : <Clock className="size-4 shrink-0 text-gold-600" aria-hidden />}
                No decision yet: {routeTitle.charAt(0).toLowerCase() + routeTitle.slice(1)}.
              </p>
            ) : (
              <p className="flex items-center gap-2 text-sm text-ink-2">
                <UserCheck className="size-4 text-ink-3" aria-hidden /> {approvalMethodLabel(v.approvalMethod)}
              </p>
            )}
            <div className="mt-4 grid gap-x-6 gap-y-3 border-t border-line pt-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-ink-3">{v.approvalMethod === 'INTERCOM' ? 'Recorded at the gate by' : v.approval ? 'Decided by' : 'Decides'}</div>
                <div className="break-words text-ink">{approverValue ?? '—'}</div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-ink-3">How</div>
                <div className="text-ink">{v.approvalMethod ? approvalMethodLabel(v.approvalMethod) : v.decisionRoute === 'GATE' ? 'Intercom or phone, at the gate' : 'In the app'}</div>
              </div>
              {v.intercomConfirmedBy && (
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink-3">Confirmed by (intercom)</div>
                  <div className="break-words text-ink">{v.intercomConfirmedBy}</div>
                </div>
              )}
              {v.requiresSecurityCheck ? (
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink-3">ID check</div>
                  <div className="text-ink">
                    {v.securityCheckedAt ? (
                      <>
                        Recorded by {v.securityCheckedBy} · {fmtDateTime(v.securityCheckedAt)}
                        {v.securityCheckNote ? ` — ${v.securityCheckNote}` : ''}
                      </>
                    ) : (
                      <span className="text-warn">Pending</span>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </Card>

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Entries and exits" subtitle="Recorded at the gate for this visit" />
            </div>
            <MovementTable events={v.events} />
          </Card>

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Passes" subtitle="Declined, cancelled and expired visits never carry a valid pass" />
            </div>
            <DataTable<Row>
              dense
              rows={v.passes as Row[]}
              rowKey={(p) => p.id}
              empty={<EmptyState title="No pass issued" description={awaitingCheck ? 'Issued after the ID check.' : 'A pass is issued when the visit is approved.'} />}
              columns={[
                { key: 'passNumber', header: 'Pass', render: (p) => <span className="font-mono text-xs">{p.passNumber}</span> },
                { key: 'status', header: 'Status', render: (p) => <Badge tone={PASS_TONE[p.status]}>{PASS_LABEL[p.status] ?? p.status}</Badge> },
                { key: 'valid', header: 'Valid', hideBelow: 'md', render: (p) => <span className="text-xs">{fmtDateTime(p.validFrom)} → {fmtDateTime(p.validUntil)}</span> },
                { key: 'issued', header: 'Issued', hideBelow: 'lg', render: (p) => <span className="text-xs">{fmtDateTime(p.issuedAt)}{p.issuedBy ? ` · ${p.issuedBy}` : ''}</span> },
                { key: 'use', header: 'Use', hideBelow: 'sm', render: (p) => <span className="text-xs text-ink-2">{p.revokedReason ?? (p.exitUsedAt ? 'Entry and exit recorded' : p.entryUsedAt ? 'Entry recorded' : p.singleUse ? 'Single use' : 'Multi-use')}</span> },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="Status history" />
            <Timeline
              items={(v.history as Row[]).map((h, i) => ({
                id: i,
                title:
                  h.fromStatus && h.fromStatus !== h.toStatus
                    ? `${VISIT_STATUS_INFO[h.fromStatus as VisitStatus]?.label ?? h.fromStatus} → ${VISIT_STATUS_INFO[h.toStatus as VisitStatus]?.label ?? h.toStatus}`
                    : (h.reason ?? VISIT_STATUS_INFO[h.toStatus as VisitStatus]?.label),
                meta: `${fmtDateTime(h.createdAt)} · ${h.actor}`,
                body: h.fromStatus && h.fromStatus !== h.toStatus ? h.reason : undefined,
                tone: VISIT_STATUS_INFO[h.toStatus as VisitStatus]?.tone,
              }))}
            />
          </Card>
        </div>

        <div className={cx('min-w-0 content-start gap-5 lg:order-none lg:grid', showPass ? 'order-first grid' : 'hidden')}>
          {showPass ? (
            pass.isLoading ? (
              <Card>
                <Spinner label="Loading pass…" />
              </Card>
            ) : pass.isError || !pass.data ? (
              <ErrorState error={pass.error} onRetry={() => pass.refetch()} />
            ) : (
              <PassCard
                kind="Visitor pass"
                title={pass.data.visitorName}
                reference={pass.data.passNumber}
                qrSvg={pass.data.qrSvg}
                token={pass.data.token}
                status={<Badge tone={PASS_TONE[pass.data.status]}>{PASS_LABEL[pass.data.status] ?? pass.data.status}</Badge>}
                validFrom={pass.data.validFrom}
                validUntil={pass.data.validUntil}
                lines={[
                  { label: 'Visiting', value: v.hostUnitCode ? `${v.hostUnitCode}${v.hostUnitOccupant ? ` · ${v.hostUnitOccupant}` : ''}` : pass.data.hostName },
                  { label: 'Company', value: pass.data.visitorCompany ?? 'Individual' },
                  { label: 'Site', value: pass.data.locationName },
                  { label: 'Destination', value: pass.data.destination },
                  { label: 'Visit ref', value: pass.data.visitReference },
                ]}
              />
            )
          ) : (
            <Card className="no-print">
              <CardHeader title="Pass" />
              <p className="text-sm text-ink-2">
                {v.passes.length === 0
                  ? status === 'REJECTED' || status === 'CANCELLED' || status === 'EXPIRED'
                    ? 'There is no valid pass for this visit.'
                    : awaitingCheck
                      ? 'The pass is issued after the ID check is recorded.'
                      : v.decisionRoute === 'GATE'
                        ? 'The pass is issued when the guard records the intercom confirmation.'
                        : 'A pass is issued as soon as the visit is approved.'
                  : perms.canViewPass
                    ? 'The pass for this visit has been cancelled and can no longer be used.'
                    : 'Only the unit’s hosts, the person who registered the visit, the approver or the site office can show the pass.'}
              </p>
            </Card>
          )}
        </div>
      </div>

      <ReasonModal
        open={action === 'approve'}
        onClose={() => setAction(null)}
        title="Approve visit"
        description={`${v.visitorName}${v.hostUnitCode ? ` · ${v.hostUnitCode}` : ''} · ${fmtDate(v.visitDate)} ${fmtTime(v.expectedArrival)}–${fmtTime(v.expectedDeparture)}`}
        label="Note"
        placeholder="Optional. Recorded with the decision."
        required={false}
        confirmLabel="Approve"
        loading={approve.isPending}
        warning={v.requiresSecurityCheck ? 'An ID check is required before the pass is issued.' : undefined}
        onConfirm={(t) => approve.mutate(t)}
      />
      <ReasonModal
        open={action === 'reject'}
        onClose={() => setAction(null)}
        title="Decline visit"
        description={`${v.visitorName} · ${v.reference}`}
        placeholder="e.g. Not expecting anyone today"
        confirmLabel="Decline visit"
        variant="danger"
        loading={reject.isPending}
        onConfirm={(t) => reject.mutate(t)}
      />
      <ReasonModal
        open={action === 'security'}
        onClose={() => setAction(null)}
        title="Record ID check"
        description="Records that the site’s ID check was done. It does not check anything itself."
        label="Note"
        placeholder="e.g. Photo ID seen at reception"
        confirmLabel="Record and issue pass"
        loading={security.isPending}
        onConfirm={(t) => security.mutate(t)}
      />
      <ReasonModal
        open={action === 'cancel'}
        onClose={() => setAction(null)}
        title="Cancel visit"
        description={`${v.visitorName} · ${v.reference}`}
        placeholder="e.g. Plans changed"
        confirmLabel="Cancel visit"
        variant="danger"
        loading={cancel.isPending}
        warning="Any active pass is revoked at once and will be refused at the gate."
        onConfirm={(t) => cancel.mutate(t)}
      />
    </>
  );
}
