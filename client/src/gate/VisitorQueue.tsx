import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, PhoneCall, ScanLine } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { fmtTime } from '../lib/format';
import { ApprovalMethodBadge } from '../components/status';
import { useToast } from '../components/toast';
import { Badge, cx } from '../components/ui';
import { useGateId } from './GateContext';
import { useGateHome } from './GateHome';
import { IntercomConfirm } from './IntercomConfirm';
import { EmptyGate, GateButton, GateError, GateNote, GateSpinner, GateTabs, GateTag, ScreenHeader, focusAfterRefresh } from './gateUi';
import { AT_GATE_UNDECIDED, decisionText, gateVisitStatus, visitUnitLabel, visitVerifyLink, type GateVisit } from './gateTypes';

type Filter = 'all' | 'waiting' | 'expected' | 'inside';
const FILTERS: { value: Filter; label: string; statuses: string[] | null }[] = [
  { value: 'all', label: 'All', statuses: null },
  { value: 'waiting', label: 'Waiting at the gate', statuses: AT_GATE_UNDECIDED },
  { value: 'expected', label: 'Expected / approved', statuses: ['EXPECTED', 'APPROVED'] },
  { value: 'inside', label: 'Inside', statuses: ['INSIDE', 'OVERDUE'] },
];

/**
 * Today's visitors at this gate's site. A walk-in waits for its unit ("Waiting for A-1204 · Mehta
 * family"): the unit's app accounts approve in the app, or the guard confirms with the unit by
 * intercom, naming who confirmed. Approved visitors are verified by reference before entry.
 */
export function VisitorQueue() {
  const gateId = useGateId();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const home = useGateHome(gateId);
  const intercomAllowed = home.data?.options?.allowIntercomConfirmation !== false;
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intercomFor, setIntercomFor] = useState<number | null>(null);
  const triggers = useRef(new Map<number, HTMLButtonElement>());
  const items = useRef(new Map<number, HTMLLIElement>());
  const restoreFocusTo = useRef<number | null>(null);
  const q = useQuery({ queryKey: ['gate', gateId, 'visitors'], queryFn: () => api.get<GateVisit[]>(`/gate/${gateId}/visitors`), refetchInterval: 15_000 });

  // Closing the intercom form returns focus to the button that opened it.
  useEffect(() => {
    if (intercomFor == null && restoreFocusTo.current != null) {
      triggers.current.get(restoreFocusTo.current)?.focus();
      restoreFocusTo.current = null;
    }
  }, [intercomFor]);

  const arrive = async (v: GateVisit) => {
    setBusy(v.id);
    setError(null);
    try {
      await api.post(`/gate/visits/${v.id}/arrive`, { gateId });
      toast.success(`Arrival recorded for ${v.visitorName}; ${v.hostUnitCode ? `${v.hostUnitCode} notified` : 'host notified'}`);
      focusAfterRefresh(items.current.get(v.id) ?? null, qc.invalidateQueries({ queryKey: ['gate', gateId] }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const all = q.data ?? [];
  const current = FILTERS.find((x) => x.value === filter)!;
  const rows = all.filter((v) => !current.statuses || current.statuses.includes(v.status));

  return (
    <>
      <ScreenHeader title="Visitor queue" subtitle="Today’s visitors at this site. Refreshes every 15 seconds." />
      <GateTabs
        label="Show visitors"
        layout="scroll"
        value={filter}
        onChange={setFilter}
        tabs={FILTERS.map((f) => ({ value: f.value, label: f.label, count: q.data ? all.filter((v) => !f.statuses || f.statuses.includes(v.status)).length : null }))}
      >
        {error && (
          <div className="mb-3">
            <GateError>{error}</GateError>
          </div>
        )}
        {q.isLoading ? (
          <GateSpinner />
        ) : q.isError ? (
          <GateError>{errorMessage(q.error)}</GateError>
        ) : rows.length === 0 ? (
          <EmptyGate title="No visitors in this view">Visitors invited for today and walk-ins waiting for their unit appear here.</EmptyGate>
        ) : (
          <ul className="space-y-3">
            {rows.map((v) => {
              const unit = visitUnitLabel(v);
              const waiting = AT_GATE_UNDECIDED.includes(v.status);
              const gateRoute = v.decisionRoute === 'GATE';
              const canIntercom = waiting && intercomAllowed;
              const decision = decisionText(v);
              const status = gateVisitStatus(v);
              return (
                <li
                  key={v.id}
                  ref={(el) => {
                    if (el) items.current.set(v.id, el);
                    else items.current.delete(v.id);
                  }}
                  tabIndex={-1}
                  className={cx('rounded-2xl border bg-forest-900 p-4 outline-none focus-visible:ring-2 focus-visible:ring-gold-400', waiting && gateRoute ? 'border-gold-400/50' : 'border-white/10')}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-semibold break-words text-white">{v.visitorName}</span>
                    <Badge tone={status.tone}>{status.label}</Badge>
                    {v.source === 'WALK_IN' && <GateTag>Walk-in</GateTag>}
                    {v.approvalMethod && !waiting && <ApprovalMethodBadge method={v.approvalMethod} />}
                  </div>
                  {unit && (
                    <div className={cx('mt-1.5 flex items-start gap-1.5 text-[15px] font-semibold', waiting ? 'text-gold-300' : 'text-white')}>
                      <Building2 className="mt-0.5 size-4 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">{waiting ? `Waiting for ${unit}` : `For ${unit}`}</span>
                    </div>
                  )}
                  <div className="mt-1 text-sm break-words text-forest-200/80">
                    {[v.visitorCompany, v.purpose, v.unitHostCount > 0 || !v.hostUnitCode ? `Host ${v.hostName}` : null, !v.hostUnitCode ? v.destination : null].filter(Boolean).join(' · ')}
                  </div>
                  <div className="mt-0.5 font-mono text-xs break-words text-forest-200/70">
                    {v.reference} · expected {fmtTime(v.expectedArrival)}–{fmtTime(v.expectedDeparture)}
                    {v.arrivedAt ? ` · arrived ${fmtTime(v.arrivedAt)}` : ''}
                  </div>
                  {v.approvalMethod === 'INTERCOM' && v.intercomConfirmedBy && <div className="mt-1 text-sm text-forest-200/90">Confirmed by intercom with {v.intercomConfirmedBy}.</div>}
                  {decision && (
                    <p className={cx('mt-2 text-sm', gateRoute && waiting ? 'text-gold-200' : waiting ? 'text-gold-300' : 'text-forest-200/80')}>
                      {decision}
                      {waiting && ' Entry is not permitted yet.'}
                    </p>
                  )}
                  {waiting && gateRoute && !intercomAllowed && <p className="mt-1 text-sm text-forest-200/80">Confirmation by intercom is turned off. Ask the site office to approve the visit.</p>}

                  {intercomFor === v.id && canIntercom ? (
                    <div className="mt-3">
                      <IntercomConfirm
                        visit={v}
                        gateId={gateId}
                        onCancel={() => {
                          restoreFocusTo.current = v.id;
                          setIntercomFor(null);
                        }}
                        onDone={(r) => {
                          setIntercomFor(null);
                          toast.success(`${r.visitorName} approved by intercom with ${r.intercomConfirmedBy ?? 'the unit'}${r.passNumber ? ` · pass ${r.passNumber}` : ''}`);
                          focusAfterRefresh(items.current.get(v.id) ?? null, qc.invalidateQueries({ queryKey: ['gate', gateId] }));
                        }}
                      />
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {/* Arrival is recorded once: an approved visit that has arrived (every walk-in) only needs verifying. */}
                      {(v.status === 'EXPECTED' || (v.status === 'APPROVED' && !v.arrivedAt)) && (
                        <GateButton loading={busy === v.id} onClick={() => arrive(v)}>
                          {v.status === 'APPROVED' ? 'Mark arrived & notify unit' : 'Mark arrived & ask the unit'}
                        </GateButton>
                      )}
                      {canIntercom && (
                        <GateButton
                          ref={(el) => {
                            if (el) triggers.current.set(v.id, el);
                            else triggers.current.delete(v.id);
                          }}
                          variant={gateRoute ? 'gold' : 'solid'}
                          icon={<PhoneCall className={cx('size-5', !gateRoute && 'text-gold-400')} aria-hidden />}
                          onClick={() => setIntercomFor(v.id)}
                          aria-label={`Confirm by intercom: ${v.visitorName}`}
                        >
                          Confirm by intercom
                        </GateButton>
                      )}
                      {v.status === 'APPROVED' && (
                        <GateButton variant="success" icon={<ScanLine className="size-5" aria-hidden />} onClick={() => navigate(visitVerifyLink(v.reference, 'ENTRY'))}>
                          Verify &amp; record entry
                        </GateButton>
                      )}
                      {(v.status === 'INSIDE' || v.status === 'OVERDUE') && (
                        <GateButton variant="info" onClick={() => navigate(visitVerifyLink(v.reference, 'EXIT'))}>
                          Verify &amp; record exit
                        </GateButton>
                      )}
                      {v.status === 'APPROVED' && v.arrivedAt && <span className="text-sm text-forest-200/70">At the gate: verify by reference to admit.</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </GateTabs>
      <div className="mt-5">
        <GateNote>
          {intercomAllowed
            ? 'Approval comes from the unit in the app, or from the unit by intercom or phone, recorded with the name of the person who confirmed. Every confirmation is in the audit trail.'
            : 'Approval comes from the unit (or the site office) in the app. Confirmation by intercom is turned off for this organization.'}
        </GateNote>
      </div>
    </>
  );
}
