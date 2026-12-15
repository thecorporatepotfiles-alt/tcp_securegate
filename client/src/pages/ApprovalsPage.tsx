import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useMe } from '../lib/auth';
import { fmtDate, fmtRelative, fmtTime } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { useAction } from '../components/toast';
import { Avatar, Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Pagination, Pill, Spinner } from '../components/ui';
import { UnitChip, VisitStatusBadge } from '../components/status';
import { ReasonModal } from '../components/visitors/ReasonModal';
import { decisionRouteShort } from '../components/visitors/visitText';
import { keepCodes } from '../components/visitors/keepCodes';

export default function ApprovalsPage() {
  const me = useMe();
  const isHost = !!me.user.unitId;
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const q = useQuery({
    queryKey: ['visits', 'approvals', page],
    queryFn: () => api.get<Page<Row>>('/visits', { approvalQueue: true, page, pageSize, sort: 'expectedArrival', dir: 'asc' }),
    refetchInterval: 20_000,
  });
  // Visits this account registered: whether it may decide them depends on the self-approval setting, which
  // only the server knows, so their permissions come from the detail (shared with the visit page's cache).
  const ownRows = (q.data?.items ?? []).filter((r) => r.createdById === me.user.id);
  const ownDetails = useQueries({
    queries: ownRows.map((r) => ({
      queryKey: ['visits', 'detail', r.id],
      queryFn: () => api.get<Row>(`/visits/${r.id}`),
      staleTime: 15_000,
    })),
  });
  const ownCanApprove = new Map<number, boolean | undefined>(
    ownRows.map((r, i) => {
      const d = ownDetails[i];
      return [r.id, d?.data ? !!d.data.permissions?.canApprove : d?.isError ? false : undefined];
    }),
  );
  const [target, setTarget] = useState<{ row: Row; kind: 'approve' | 'reject' } | null>(null);
  const invalidate = [['visits'], ['me', 'home'], ['notifications']];
  const approve = useAction((v: { id: number; note: string }) => api.post(`/visits/${v.id}/approve`, { reason: v.note || undefined }), {
    success: 'Visit approved. The pass is ready.',
    invalidate,
    onSuccess: () => setTarget(null),
  });
  const reject = useAction((v: { id: number; reason: string }) => api.post(`/visits/${v.id}/reject`, { reason: v.reason }), {
    success: 'Visit declined',
    invalidate,
    onSuccess: () => setTarget(null),
  });

  return (
    <>
      <PageHeader
        title="Visitor approvals"
        subtitle={
          isHost
            ? 'Visitors waiting for your unit’s answer. Any host of the unit can approve or decline; the decision is recorded with your name and the time.'
            : 'Visits assigned to you or waiting for your unit. Each decision is recorded with your name, the time and any note.'
        }
      />
      <p className="mb-4 text-sm text-ink-2">
        Approving issues the visitor’s QR pass (after the ID check, where the site requires one). The gate still checks the pass and records the entry.
      </p>
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data!.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardCheck className="size-5" />}
            title="Nothing waiting for your decision"
            description="New visitors for you appear here and in your notifications. Visits for units without an app account are confirmed by intercom at the gate."
            action={<ButtonLink to={paths.visitors}>{isHost ? 'My visitors' : 'All visitors'}</ButtonLink>}
          />
        </Card>
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {q.data!.items.map((r) => {
              const route = decisionRouteShort(r.decisionRoute, r);
              return (
                <li key={r.id} className="flex flex-col gap-4 p-4 sm:p-5 md:flex-row md:items-center">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <Avatar name={r.visitorName} size={40} tone="gold" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={paths.visit(r.id)} className="font-semibold break-words text-ink hover:text-forest-700">
                          {r.visitorName}
                        </Link>
                        <VisitStatusBadge status={r.status} />
                        {r.source === 'WALK_IN' && <Pill>At the gate</Pill>}
                        {r.requiresSecurityCheck ? <Pill>ID check</Pill> : null}
                      </div>
                      {r.hostUnitCode && !isHost && (
                        <div className="mt-1">
                          <UnitChip code={r.hostUnitCode} occupant={r.hostUnitOccupant} />
                        </div>
                      )}
                      <div className="mt-0.5 text-sm break-words text-ink-2">
                        {[r.visitorCompany, r.purpose].filter(Boolean).join(' · ') || 'Individual'}
                      </div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        {fmtDate(r.visitDate)} {fmtTime(r.expectedArrival)}–{fmtTime(r.expectedDeparture)} · registered by {r.createdByName} {fmtRelative(r.createdAt)}
                        {route && !isHost ? ` · ${route}` : ''}
                      </div>
                    </div>
                  </div>
                  {r.createdById === me.user.id && ownCanApprove.get(r.id) !== true ? (
                    <p className="text-xs text-ink-3 md:max-w-[240px] md:shrink-0">
                      {ownCanApprove.get(r.id) === undefined
                        ? 'Checking who decides…'
                        : r.decisionRoute === 'APPROVER'
                          ? `You registered this visit, so ${r.approvingOfficerName ?? 'the assigned approver'} decides.`
                          : keepCodes(`You registered this visit, so another host of ${r.hostUnitCode ?? 'the unit'} decides.`, r.hostUnitCode)}
                    </p>
                  ) : (
                    // Same order as every other decision surface: the positive action first.
                    <div className="grid grid-cols-2 gap-2 md:flex md:shrink-0">
                      <Button variant="primary" icon={<CheckCircle2 className="size-4" />} onClick={() => setTarget({ row: r, kind: 'approve' })} aria-label={`Approve ${r.visitorName}`}>
                        Approve
                      </Button>
                      <Button variant="danger" icon={<XCircle className="size-4" />} onClick={() => setTarget({ row: r, kind: 'reject' })} aria-label={`Decline ${r.visitorName}`}>
                        Decline
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination page={page} pageSize={pageSize} total={q.data!.total} onPage={setPage} />
        </Card>
      )}
      <ReasonModal
        open={target?.kind === 'approve'}
        onClose={() => setTarget(null)}
        title="Approve visit"
        description={target ? `${target.row.visitorName}${target.row.hostUnitCode ? ` · ${target.row.hostUnitCode}` : ''} · ${target.row.reference}` : undefined}
        label="Note"
        placeholder="Optional. Recorded with the decision."
        required={false}
        confirmLabel="Approve"
        loading={approve.isPending}
        onConfirm={(note) => target && approve.mutate({ id: target.row.id, note })}
      />
      <ReasonModal
        open={target?.kind === 'reject'}
        onClose={() => setTarget(null)}
        title="Decline visit"
        description={target ? `${target.row.visitorName} · ${target.row.reference}` : undefined}
        placeholder="e.g. Not expecting anyone today"
        confirmLabel="Decline visit"
        variant="danger"
        loading={reject.isPending}
        onConfirm={(reason) => target && reject.mutate({ id: target.row.id, reason })}
      />
    </>
  );
}
