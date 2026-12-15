import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Car, Check, Clock, DoorOpen, Eye, MapPin, QrCode, X } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtTime } from '../../lib/format';
import { paths } from '../../lib/paths';
import { VISIT_DECISION_ROUTE_LABEL } from '../../../../shared/constants';
import { useAction } from '../toast';
import { Avatar, Badge, Button, Pill, cx } from '../ui';
import { HOME_KEY, isWorkplace, type HomePendingVisit, type HomeUpcomingVisit, type HomeVisit } from './homeTypes';
import { dayText, keepFocusNear, waitedText, windowText } from './homeFormat';
import { OptionalReasonDialog } from './OptionalReasonDialog';
import { OutlineButton } from './buttons';

const AT_GATE = ['ARRIVED', 'HOST_NOTIFIED', 'WAITING'];
export const isAtGate = (v: Pick<HomeVisit, 'status'>) => AT_GATE.includes(v.status);

const INVALIDATE = [[...HOME_KEY], ['visits'], ['notifications']];

/**
 * The gate a visitor is waiting at. My home does not carry it, so it is read from the visit's history
 * ("Arrived at Main Gate", "Walk-in registered at Main Gate for A-1204"), sharing the visit page's cache.
 */
function useArrivalGate(visitId: number, enabled: boolean): string | null {
  const q = useQuery({
    queryKey: ['visits', 'detail', visitId],
    queryFn: () => api.get<{ history?: { toStatus: string; reason: string | null }[] }>(`/visits/${visitId}`),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  const history = q.data?.history ?? [];
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.toStatus !== 'ARRIVED' || !h.reason) continue;
    const m = /\bat (.+?)(?: for \S+)?$/.exec(h.reason);
    if (m) return m[1];
  }
  return null;
}

/** Why this account cannot answer a request itself. */
function routeNote(v: HomePendingVisit): string | null {
  if (v.canDecide) return null;
  if (v.decisionRoute === 'UNIT') return 'Another host of your unit answers this one (you registered it).';
  if (v.decisionRoute === 'GATE') return 'The guard confirms this visit with your unit by intercom or phone at the gate.';
  if (v.decisionRoute) return VISIT_DECISION_ROUTE_LABEL[v.decisionRoute];
  return null;
}

/**
 * A visitor waiting for the unit's answer, with one-tap Approve and a Decline that asks for an
 * optional reason. Used for visitors at the gate and for requests registered in advance.
 */
export function PendingVisitCard({ visit, unitType }: { visit: HomePendingVisit; unitType?: string }) {
  const atGate = isAtGate(visit);
  const gate = useArrivalGate(visit.id, atGate);
  const [declining, setDeclining] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  // The section the card sits in, captured before an action: by the time it succeeds the card is gone.
  const sectionRef = useRef<Element | null>(null);
  const remember = () => {
    sectionRef.current = cardRef.current?.closest('section') ?? null;
  };
  const workplaceUnit = isWorkplace(unitType);
  const approve = useAction(() => api.post<{ pass?: unknown }>(`/visits/${visit.id}/approve`, {}), {
    success: (res) =>
      atGate
        ? `${visit.visitorName} approved. ${workplaceUnit ? 'Reception' : 'The guard'} can let them in.`
        : res?.pass
          ? `${visit.visitorName} approved. The pass is ready to share.`
          : `${visit.visitorName} approved. The pass is issued after the ID check.`,
    invalidate: INVALIDATE,
    onSuccess: () => keepFocusNear(sectionRef.current, '#waiting h2'),
  });
  const decline = useAction((reason: string) => api.post(`/visits/${visit.id}/reject`, { reason }), {
    success: `${visit.visitorName} declined. The gate has been told.`,
    invalidate: INVALIDATE,
    onSuccess: () => {
      setDeclining(false);
      keepFocusNear(sectionRef.current, '#waiting h2');
    },
  });
  const acknowledge = useAction(() => api.post(`/visits/${visit.id}/acknowledge`), { success: 'The gate knows you have seen this request', invalidate: INVALIDATE });
  const busy = approve.isPending || decline.isPending;
  const note = routeNote(visit);
  const workplace = isWorkplace(unitType);

  return (
    <article ref={cardRef} className={cx('rounded-xl border bg-card p-4 shadow-[var(--shadow-card)]', atGate ? 'border-gold-300' : 'border-line')} aria-label={`${visit.visitorName}, ${visit.purpose ?? 'visitor'}`}>
      <div className="flex items-start gap-3">
        <Avatar name={visit.visitorName} size={42} tone="gold" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link to={paths.visit(visit.id)} className="text-[15px] leading-snug font-semibold text-ink hover:underline">
              {visit.visitorName}
            </Link>
            {visit.source === 'WALK_IN' && <Pill>Walk-in</Pill>}
          </div>
          {visit.visitorCompany && <div className="text-[13px] text-ink-3">{visit.visitorCompany}</div>}
          <div className="mt-1 text-sm text-ink-2">{visit.purpose ?? '—'}</div>
          <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
            {atGate ? (
              <li className="flex items-start gap-1.5 font-medium text-warn">
                <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>
                  {gate ? `At ${gate}` : 'At the gate'} · since {fmtTime(visit.arrivedAt)} <span className="whitespace-nowrap">({waitedText(visit.arrivedAt)})</span>
                </span>
              </li>
            ) : (
              <li className="flex items-start gap-1.5">
                <Clock className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
                <span>
                  {dayText(visit.visitDate)} · {windowText(visit.expectedArrival, visit.expectedDeparture)}
                </span>
              </li>
            )}
            {visit.vehicleRegistration && (
              <li className="flex items-start gap-1.5">
                <Car className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />
                <span className="font-mono text-[12px] tracking-wide">{visit.vehicleRegistration}</span>
              </li>
            )}
            {visit.createdByName && (
              <li className="text-ink-3">
                {visit.source === 'WALK_IN' ? 'Recorded at the gate by' : 'Registered by'} {visit.createdByName}
              </li>
            )}
          </ul>
        </div>
      </div>
      {visit.canDecide ? (
        <div className="mt-3.5 grid grid-cols-2 gap-2 sm:max-w-md">
          <Button variant="primary" size="lg" icon={<Check className="size-5" />} loading={approve.isPending} disabled={busy} onClick={() => {
              remember();
              approve.mutate(undefined);
            }}
            aria-label={`Approve ${visit.visitorName}`}
          >
            Approve
          </Button>
          <OutlineButton tone="danger" icon={<X className="size-5" />} disabled={busy} onClick={() => {
              remember();
              setDeclining(true);
            }}
            aria-label={`Decline ${visit.visitorName}`}
          >
            Decline
          </OutlineButton>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2 text-[13px] text-ink-2">
          <span className="min-w-0">{note ?? 'Awaiting a decision.'}</span>
          {visit.canAcknowledge && (
            <Button size="sm" icon={<Eye className="size-4" />} loading={acknowledge.isPending} onClick={() => acknowledge.mutate(undefined)}>
              I’ve seen it
            </Button>
          )}
        </div>
      )}
      <OptionalReasonDialog
        open={declining}
        onClose={() => setDeclining(false)}
        title={`Decline ${visit.visitorName}?`}
        description={atGate ? 'The guard is told at once and does not let the visitor in.' : 'No pass is issued. The visitor is turned away if they come.'}
        quickReasons={workplace ? ['Not expecting this visitor', 'Meeting cancelled', 'Please reschedule'] : ['Not expecting this visitor', 'Nobody is home', 'Please come another time']}
        fallback="Declined by the unit"
        confirmLabel="Decline visitor"
        loading={decline.isPending}
        onConfirm={(reason) => decline.mutate(reason)}
      />
    </article>
  );
}

/** An approved visit in the next days, with its pass. */
export function UpcomingVisitRow({ visit, onShowPass }: { visit: HomeUpcomingVisit; onShowPass: (v: HomeUpcomingVisit) => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Avatar name={visit.visitorName} size={36} />
      <div className="min-w-0 flex-1">
        <Link to={paths.visit(visit.id)} className="block truncate text-sm font-semibold text-ink hover:underline">
          {visit.visitorName}
        </Link>
        <div className="truncate text-[13px] text-ink-2">
          {dayText(visit.visitDate)} · {windowText(visit.expectedArrival, visit.expectedDeparture)}
        </div>
        <div className="text-xs break-words text-ink-3">{[visit.purpose, visit.visitorCompany].filter(Boolean).join(' · ') || '—'}</div>
      </div>
      {visit.hasPass ? (
        <Button size="sm" icon={<QrCode className="size-4" />} onClick={() => onShowPass(visit)} aria-label={`Show pass for ${visit.visitorName}`}>
          Pass
        </Button>
      ) : (
        <span className="shrink-0 text-right text-xs text-ink-3">Pass after
          <br />
          ID check
        </span>
      )}
    </li>
  );
}

/** A visitor recorded inside the site for this unit. */
export function InsideVisitRow({ visit }: { visit: HomeVisit }) {
  const overdue = visit.status === 'OVERDUE';
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className={cx('rounded-full p-2', overdue ? 'bg-bad-bg text-bad' : 'bg-ok-bg text-ok')} aria-hidden>
        <DoorOpen className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <Link to={paths.visit(visit.id)} className="block truncate text-sm font-semibold text-ink hover:underline">
          {visit.visitorName}
        </Link>
        <div className="truncate text-[13px] text-ink-2">
          In since {fmtTime(visit.enteredAt)} · leaving by {fmtTime(visit.expectedDeparture)}
        </div>
        {visit.purpose && <div className="truncate text-xs text-ink-3">{visit.purpose}</div>}
      </div>
      {overdue ? <Badge tone="danger">Overdue</Badge> : <Badge tone="success">Inside</Badge>}
    </li>
  );
}
