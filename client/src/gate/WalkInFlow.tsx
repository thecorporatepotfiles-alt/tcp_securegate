import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, CheckCircle2, PhoneCall, ScanLine, UserPlus, XCircle } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useMe } from '../lib/auth';
import { nowLocalTime, unitLabel } from '../lib/format';
import type { Row, UnitLookup } from '../lib/types';
import { Badge, cx } from '../components/ui';
import { useGate, useGateId } from './GateContext';
import { useGateHome } from './GateHome';
import { GateUnitPicker } from './GateUnitPicker';
import { IntercomConfirm } from './IntercomConfirm';
import { GateButton, GateError, GateInput, GateNote, GateSelect, GateTextarea, ScreenHeader } from './gateUi';
import { AT_GATE_UNDECIDED, approvedByText, decisionText, gateVisitStatus, unitNoun, visitUnitLabel, visitVerifyLink, type GateVisit } from './gateTypes';

function defaultDeparture(): string {
  const now = nowLocalTime();
  const plus = nowLocalTime(120);
  // Keep the default within today (the API requires a departure later today).
  return plus > now ? plus : '23:30';
}

const EMPTY = { fullName: '', company: '', phone: '', hostUserId: '', purpose: '', destination: '', departureTime: '', vehicleRegistration: '', vehicleCategory: 'CAR', notes: '' };

/**
 * Register a visitor who arrived without a pass, for a unit (flat, villa or office) found by
 * number or occupant. Every app account of the unit is notified and can approve in one tap; a
 * unit without an app account (or that does not answer) is confirmed by intercom, by name.
 * Registering the arrival never admits the visitor.
 */
export function WalkInFlow() {
  const gateId = useGateId();
  const { site } = useGate();
  const me = useMe();
  const qc = useQueryClient();
  const home = useGateHome(gateId);
  const intercomAllowed = home.data?.options?.allowIntercomConfirmation !== false;
  const usesUnits = site?.siteType != null;
  const noun = unitNoun(site?.siteType);
  // Sites without units (none in the demo) still pick a host account, as before.
  const hosts = useQuery({ queryKey: ['gate', gateId, 'hosts'], queryFn: () => api.get<Row[]>(`/gate/${gateId}/hosts`), enabled: !usesUnits });
  const [unit, setUnit] = useState<UnitLookup | null>(null);
  const [form, setForm] = useState({ ...EMPTY, departureTime: defaultDeparture() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<GateVisit | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<GateVisit>('/gate/walk-in', {
        gateId,
        visitor: { fullName: form.fullName.trim(), company: form.company.trim() || null, phone: form.phone.trim() || null, email: null },
        hostUnitId: usesUnits ? unit?.id : undefined,
        hostUserId: form.hostUserId ? Number(form.hostUserId) : undefined,
        purpose: form.purpose.trim(),
        destination: form.destination.trim() || undefined,
        departureTime: form.departureTime,
        vehicle: form.vehicleRegistration.trim() ? { registration: form.vehicleRegistration.trim(), category: form.vehicleCategory } : null,
        notes: form.notes.trim() || null,
      });
      setCreated(r);
      qc.invalidateQueries({ queryKey: ['gate', gateId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setCreated(null);
    setUnit(null);
    setForm({ ...EMPTY, departureTime: defaultDeparture() });
    setError(null);
  };

  if (created) return <WalkInRegistered gateId={gateId} created={created} onAnother={reset} />;

  const valid = form.fullName.trim() && (usesUnits ? !!unit : !!form.hostUserId) && form.purpose.trim() && (usesUnits || form.destination.trim()) && /^\d{2}:\d{2}$/.test(form.departureTime);
  const unitHosts = unit?.hosts ?? [];

  return (
    <>
      <ScreenHeader title="Walk-in visitor" subtitle={`For visitors without a pass. Find the ${noun}; registering the arrival does not admit the visitor.`} />
      <form onSubmit={submit} className="space-y-6 rounded-2xl border border-white/10 bg-forest-900 p-4 sm:p-6">
        {usesUnits ? (
          <section aria-labelledby="walkin-unit" className="space-y-4">
            <h2 id="walkin-unit" className="flex items-center gap-2 text-lg font-semibold text-white">
              <span className="flex size-7 items-center justify-center rounded-full bg-gold-400 text-sm font-bold text-forest-950" aria-hidden>
                1
              </span>
              Who are they visiting?
            </h2>
            <GateUnitPicker
              label={site?.siteType === 'COMMERCIAL' ? 'Office' : site?.siteType === 'RESIDENTIAL' ? 'Flat or villa' : 'Unit'}
              required
              autoFocus
              locationId={site?.id ?? null}
              siteType={site?.siteType}
              purpose="visit"
              intercomAllowed={intercomAllowed}
              value={unit}
              onChange={(u) => {
                setUnit(u);
                setForm((f) => ({ ...f, hostUserId: '' }));
              }}
            />
            {unitHosts.length > 1 && (
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-forest-200">Asking for someone? (optional)</legend>
                <div className="flex flex-wrap gap-2">
                  {[{ userId: 0, name: `Anyone at ${unit!.code}` }, ...unitHosts].map((h) => (
                    <label key={h.userId} className="cursor-pointer">
                      <input
                        type="radio"
                        name="walkin-host"
                        className="peer sr-only"
                        checked={form.hostUserId === (h.userId ? String(h.userId) : '')}
                        onChange={() => setForm((f) => ({ ...f, hostUserId: h.userId ? String(h.userId) : '' }))}
                      />
                      <span className="inline-flex min-h-12 items-center rounded-xl border border-white/15 px-4 text-[15px] font-medium text-forest-200 peer-checked:border-gold-400 peer-checked:bg-gold-400 peer-checked:text-forest-950 peer-focus-visible:ring-2 peer-focus-visible:ring-gold-400 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-forest-900 hover:bg-white/[0.06] peer-checked:hover:bg-gold-300">
                        {h.name}
                      </span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-forest-200/60">Every app account of the unit is notified either way; this only names who the visitor asked for.</p>
              </fieldset>
            )}
          </section>
        ) : (
          <GateSelect
            label="Host"
            required
            value={form.hostUserId}
            onChange={set('hostUserId')}
            placeholder={hosts.isLoading ? 'Loading…' : 'Select the person being visited'}
            options={(hosts.data ?? []).map((h) => ({ value: h.id, label: `${h.name}${h.department ? ` · ${h.department}` : ''}` }))}
          />
        )}

        <section aria-labelledby="walkin-visitor" className="space-y-4">
          <h2 id="walkin-visitor" className="flex items-center gap-2 text-lg font-semibold text-white">
            {usesUnits ? (
              <span className="flex size-7 items-center justify-center rounded-full bg-gold-400 text-sm font-bold text-forest-950" aria-hidden>
                2
              </span>
            ) : (
              <UserPlus className="size-6 text-gold-400" aria-hidden />
            )}
            Visitor details
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <GateInput label="Visitor name" required value={form.fullName} onChange={set('fullName')} autoComplete="off" />
            <GateInput label="Company (optional)" value={form.company} onChange={set('company')} />
            <GateInput label="Contact number (optional)" inputMode="tel" value={form.phone} onChange={set('phone')} />
            <GateInput
              label="Purpose of visit"
              required
              value={form.purpose}
              onChange={set('purpose')}
              placeholder={site?.siteType === 'COMMERCIAL' ? 'e.g. Meeting, interview' : 'e.g. Family visit, tutor, repair'}
            />
            <GateInput
              label={usesUnits ? 'Destination (optional)' : 'Destination'}
              required={!usesUnits}
              value={form.destination}
              onChange={set('destination')}
              placeholder={usesUnits ? (unit ? `Defaults to ${unit.code}` : `Defaults to the ${noun}`) : 'e.g. Reception'}
            />
            <GateInput label="Expected departure (today)" required type="time" value={form.departureTime} onChange={set('departureTime')} />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:col-span-2 lg:col-span-1">
              <GateInput label="Vehicle registration (optional)" value={form.vehicleRegistration} onChange={(e) => setForm((f) => ({ ...f, vehicleRegistration: e.target.value.toUpperCase() }))} />
              <GateSelect label="Type" value={form.vehicleCategory} onChange={set('vehicleCategory')} options={me.options.vehicleCategories.map((c) => ({ value: c.code, label: c.label }))} />
            </div>
          </div>
          <GateTextarea label="Notes (optional)" rows={2} value={form.notes} onChange={set('notes')} />
        </section>

        {error && <GateError>{error}</GateError>}
        <GateNote>
          {usesUnits
            ? unit && unitHosts.length === 0
              ? `After registering, the next screen shows how the visit to ${unitLabel(unit.code, unit.occupantName)} is confirmed. Nothing here admits the visitor.`
              : 'The unit’s app accounts are notified in the app and can approve with one tap. Nothing here admits the visitor.'
            : 'The host is notified in-app only. SecureGate does not claim the host has seen the notification until they acknowledge it.'}
        </GateNote>
        <GateButton type="submit" variant="gold" size="xl" wrap className="w-full" loading={busy} disabled={!valid}>
          {usesUnits ? (unit && unitHosts.length === 0 ? 'Register walk-in' : 'Register and notify the unit') : 'Register arrival and notify host'}
        </GateButton>
      </form>
    </>
  );
}

/**
 * After a walk-in is registered: who is being asked, live (through the gate queue, refreshed every
 * 5 s while undecided), with the intercom confirmation inline. Guards cannot open visit records,
 * so a visit that leaves today's queue was declined or cancelled.
 */
function WalkInRegistered({ gateId, created, onAnother }: { gateId: number; created: GateVisit; onAnother: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const home = useGateHome(gateId);
  const intercomAllowed = home.data?.options?.allowIntercomConfirmation !== false;
  const [confirmed, setConfirmed] = useState<GateVisit | null>(null);
  const [intercomOpen, setIntercomOpen] = useState(false);
  const intercomButton = useRef<HTMLButtonElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  // Queue data cached from before the walk-in does not contain it yet: only later fetches count.
  const [shownAt] = useState(() => Date.now());
  const queue = useQuery({
    queryKey: ['gate', gateId, 'visitors'],
    queryFn: () => api.get<GateVisit[]>(`/gate/${gateId}/visitors`),
    // Poll while the visit is undecided; stop once it is decided or has left today's queue.
    refetchInterval: (q) => {
      const row = (q.state.data as GateVisit[] | undefined)?.find((v) => v.id === created.id);
      if (row) return AT_GATE_UNDECIDED.includes(row.status) ? 5_000 : false;
      return q.state.dataUpdatedAt > shownAt ? false : 5_000;
    },
  });
  const fromQueue = queue.data?.find((v) => v.id === created.id);
  // The queue is fetched after the walk-in; until it has loaded once, show what the server returned.
  const live: GateVisit = confirmed ?? fromQueue ?? created;
  const gone = !confirmed && !queue.isFetching && queue.dataUpdatedAt > shownAt && !fromQueue;
  const undecided = !gone && AT_GATE_UNDECIDED.includes(live.status);
  const approved = !gone && ['APPROVED', 'INSIDE', 'OVERDUE'].includes(live.status);
  const unit = visitUnitLabel(live);
  const status = gateVisitStatus(live);
  const gateRoute = live.decisionRoute === 'GATE';
  const showIntercom = undecided && intercomAllowed && (gateRoute || intercomOpen);

  useEffect(() => {
    if (!intercomOpen && restoreFocus.current) {
      restoreFocus.current = false;
      intercomButton.current?.focus();
    }
  }, [intercomOpen]);

  return (
    <>
      <ScreenHeader title="Walk-in registered" />
      <div className="mx-auto max-w-2xl space-y-5">
        <div
          ref={outcomeRef}
          tabIndex={-1}
          className={cx('rounded-2xl border bg-forest-900 p-5 text-center outline-none sm:p-6', approved ? 'border-[#5fd39a]/50' : gone ? 'border-[#e66767]/50' : 'border-gold-400/50')}
          role="status"
          aria-live="polite"
        >
          {approved ? (
            <CheckCircle2 className="mx-auto size-12 text-[#5fd39a]" aria-hidden />
          ) : gone ? (
            <XCircle className="mx-auto size-12 text-[#ff8a8a]" aria-hidden />
          ) : (
            <BellRing className="mx-auto size-12 text-gold-400" aria-hidden />
          )}
          <div className="mt-3 text-2xl font-semibold break-words text-white">{live.visitorName}</div>
          <div className="mt-1 font-mono text-sm text-forest-200/70">{live.reference}</div>
          {!gone && (
            <div className="mt-3 flex justify-center">
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
          )}
          {unit && (
            <div className={cx('mt-4 text-lg font-semibold', approved ? 'text-[#5fd39a]' : gone ? 'text-white' : 'text-gold-300')}>{undecided ? `Waiting for ${unit}` : `Visiting ${unit}`}</div>
          )}
          <p className="mx-auto mt-2 max-w-md text-[15px] text-forest-200/90">
            {gone ? (
              <>
                <strong className="text-white">Do not admit.</strong> This visit is no longer waiting: it was declined or cancelled.
              </>
            ) : approved ? (
              `${approvedByText(live)} Verify the visitor by reference to record entry.`
            ) : (
              <>
                {decisionText(live)} <strong className="text-white">Entry is not permitted yet.</strong>
              </>
            )}
          </p>
          {confirmed?.passNumber && (
            <p className="mt-2 text-sm text-forest-200/80">
              Pass <span className="font-mono text-white">{confirmed.passNumber}</span> issued.
            </p>
          )}
        </div>

        {undecided && !intercomAllowed && gateRoute && <GateNote tone="gold">Confirmation by intercom is turned off for this organization. Ask the site office to approve the visit.</GateNote>}
        {showIntercom && (
          <IntercomConfirm
            visit={live}
            gateId={gateId}
            onCancel={
              gateRoute
                ? undefined
                : () => {
                    restoreFocus.current = true;
                    setIntercomOpen(false);
                  }
            }
            onDone={(v) => {
              setConfirmed(v);
              setIntercomOpen(false);
              qc.invalidateQueries({ queryKey: ['gate', gateId] });
              // The form is gone: focus the outcome, which now says the visit is approved.
              requestAnimationFrame(() => outcomeRef.current?.focus());
            }}
          />
        )}
        {undecided && intercomAllowed && !gateRoute && !intercomOpen && (
          <GateButton ref={intercomButton} size="lg" wrap className="w-full" icon={<PhoneCall className="size-5 text-gold-400" aria-hidden />} onClick={() => setIntercomOpen(true)}>
            Confirm by intercom instead
          </GateButton>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {approved && live.status === 'APPROVED' ? (
            <GateButton variant="success" size="xl" icon={<ScanLine className="size-6" aria-hidden />} onClick={() => navigate(visitVerifyLink(live.reference, 'ENTRY'))}>
              Verify &amp; record entry
            </GateButton>
          ) : (
            <GateButton variant="gold" size="xl" onClick={() => navigate('/gate/visitors')}>
              Open visitor queue
            </GateButton>
          )}
          <GateButton size="xl" onClick={onAnother}>
            Register another
          </GateButton>
        </div>
      </div>
    </>
  );
}
