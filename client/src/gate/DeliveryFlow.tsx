import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Minus, Package, PackageCheck, Plus, ScanLine, Truck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useMe } from '../lib/auth';
import { deliveryCategoryLabel, fmtRelative, fmtTime, unitLabel } from '../lib/format';
import type { Row, UnitLookup } from '../lib/types';
import { DeliveryStatusBadge } from '../components/status';
import { useToast } from '../components/toast';
import { cx } from '../components/ui';
import { useGate, useGateId } from './GateContext';
import { useGateHome } from './GateHome';
import { GateUnitPicker } from './GateUnitPicker';
import { EmptyGate, GateButton, GateError, GateInput, GateNote, GateSelect, GateSpinner, GateTabs, GateTag, GateTextarea, ScreenHeader, focusAfterRefresh } from './gateUi';
import { deliveryUnitLabel, unitNoun, type DeliveryPermissions, type GateDelivery } from './gateTypes';

type Tab = 'open' | 'held' | 'register';
const TABS: Tab[] = ['open', 'held', 'register'];

/** Held at the gate and not collected yet. */
const isHeld = (d: GateDelivery) => !!d.heldAtGate && !d.collectedAt;
/** The courier has left (or was never recorded leaving because the parcel was simply kept). */
const courierGone = (d: GateDelivery) => !!d.departedAt || d.status === 'DEPARTED';
const UNDECIDED = ['ARRIVED', 'AWAITING_AUTHORIZATION'];

/**
 * Deliveries at the gate, by unit: register a courier's arrival for a flat or office, follow the
 * unit's choice (allow to the door, leave at the gate, decline), keep parcels at the gate when
 * that is allowed, record the courier leaving, and hand held parcels over ("Mark collected").
 */
export function DeliveryFlow() {
  const gateId = useGateId();
  const [sp, setSp] = useSearchParams();
  const tabParam = sp.get('tab') as Tab | null;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : 'open';
  const setTab = (t: Tab) => setSp(t === 'open' ? {} : { tab: t }, { replace: true });
  const home = useGateHome(gateId);
  const holdAllowed = home.data?.options?.allowHoldAtGate !== false;
  const q = useQuery({ queryKey: ['gate', gateId, 'deliveries'], queryFn: () => api.get<GateDelivery[]>(`/gate/${gateId}/deliveries`), refetchInterval: 15_000 });
  const rows = q.data ?? [];
  const held = rows.filter(isHeld);
  // A held parcel whose courier has gone only needs collecting; it is listed under "Held parcels".
  const open = rows.filter((d) => !(isHeld(d) && courierGone(d)));

  return (
    <>
      <ScreenHeader title="Deliveries" subtitle="Register couriers by unit, follow the unit’s choice, and hand over parcels held at the gate." />
      <GateTabs
        label="Deliveries"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'open', label: 'At the gate', count: q.data ? open.length : null },
          { value: 'held', label: 'Held parcels', count: q.data ? held.length : null },
          { value: 'register', label: 'Register arrival' },
        ]}
      >
        {tab === 'register' ? (
          <RegisterDelivery gateId={gateId} onDone={() => setTab('open')} />
        ) : q.isLoading ? (
          <GateSpinner />
        ) : q.isError ? (
          <GateError>{errorMessage(q.error)}</GateError>
        ) : tab === 'held' ? (
          <HeldParcels gateId={gateId} rows={held} holdAllowed={holdAllowed} />
        ) : (
          <div className="space-y-3">
            <GateNote tone="gold">
              Allowing a courier in is <strong className="text-white">not</strong> proof of inspection or acceptance. Parcel handling and any inspection follow the site’s procedures.
            </GateNote>
            {open.length === 0 ? (
              <EmptyGate title="No deliveries at the gate">Use “Register arrival” when a courier arrives.</EmptyGate>
            ) : (
              <ul className="space-y-3">
                {open.map((d) => (
                  <DeliveryCard key={d.id} d={d} gateId={gateId} holdAllowed={holdAllowed} />
                ))}
              </ul>
            )}
          </div>
        )}
      </GateTabs>
    </>
  );
}

function useRefresh(gateId: number) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['gate', gateId] });
}

/** The parts of a delivery card shared by both lists: who it is for, courier and parcel. */
function DeliverySummary({ d, extraTags }: { d: GateDelivery; extraTags?: ReactNode }) {
  const me = useMe();
  const unit = deliveryUnitLabel(d);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-semibold break-words text-white">{d.company}</span>
        <DeliveryStatusBadge status={d.status} heldAtGate={d.heldAtGate} collectedAt={d.collectedAt} />
        {d.presenceState === 'INSIDE' && <GateTag tone="green">Courier inside</GateTag>}
        {extraTags}
      </div>
      <div className="mt-1.5 flex items-start gap-1.5 text-[15px] font-semibold text-white">
        <Building2 className="mt-0.5 size-4 shrink-0 text-gold-400" aria-hidden />
        <span className="min-w-0 break-words">For {unit ?? `${d.recipientUserName ?? d.recipientName ?? 'recipient'}${d.recipientDepartment ? ` (${d.recipientDepartment})` : ''}`}</span>
      </div>
      <div className="mt-1 text-sm break-words text-forest-200/80">
        {deliveryCategoryLabel(d.category, me.options.deliveryCategories)} · {d.itemCount} item{d.itemCount === 1 ? '' : 's'}: {d.description} · courier {d.courierName}
        {unit && d.recipientName && d.recipientName !== d.recipientUnitOccupant ? ` · name on parcel ${d.recipientName}` : ''}
      </div>
      <div className="mt-0.5 font-mono text-xs break-words text-forest-200/70">
        {d.reference}
        {d.arrivedAt ? ` · arrived ${fmtTime(d.arrivedAt)}` : ''}
        {d.vehicleRegistration ? ` · vehicle ${d.vehicleRegistration}` : ''}
      </div>
    </>
  );
}

type Panel = 'hold' | 'decline' | 'depart' | 'collect' | 'arrive';

/** One open panel per card; closing it returns focus to the button that opened it. */
function usePanel() {
  const [panel, setPanelState] = useState<Panel | null>(null);
  const triggers = useRef(new Map<Panel, HTMLButtonElement>());
  const last = useRef<Panel | null>(null);
  useEffect(() => {
    if (panel == null && last.current) {
      triggers.current.get(last.current)?.focus();
      last.current = null;
    }
  }, [panel]);
  return {
    panel,
    open: (p: Panel) => setPanelState(p),
    close: (restore = true) => {
      if (restore) last.current = panel;
      setPanelState(null);
    },
    ref: (p: Panel) => (el: HTMLButtonElement | null) => {
      if (el) triggers.current.set(p, el);
      else triggers.current.delete(p);
    },
  };
}

function DeliveryCard({ d, gateId, holdAllowed }: { d: GateDelivery; gateId: number; holdAllowed: boolean }) {
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefresh(gateId);
  const { panel, open, close, ref } = usePanel();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const itemRef = useRef<HTMLLIElement>(null);
  const unit = deliveryUnitLabel(d) ?? 'the recipient';
  const undecided = UNDECIDED.includes(d.status);
  const inside = d.presenceState === 'INSIDE';
  const held = !!d.heldAtGate;
  // Whether this guard may decide for the unit depends on the organization's settings: ask the server.
  const perms = useQuery({
    queryKey: ['gate', gateId, 'delivery-permissions', d.id, d.status],
    queryFn: async () => (await api.get<{ permissions: DeliveryPermissions }>(`/deliveries/${d.id}`)).permissions,
    enabled: undecided,
    staleTime: 15_000,
    retry: false,
  });
  const p = undecided ? perms.data : undefined;
  // A unit without an app account cannot decide in the app: the site office does. The gate queue
  // does not carry the unit's account count, so look the unit up (shared with the unit picker cache).
  const { site } = useGate();
  const unitInfo = useQuery({
    queryKey: ['gate', 'units', site?.id ?? null, d.recipientUnitCode],
    queryFn: () => api.get<UnitLookup[]>('/lookups/units', { locationId: site?.id ?? undefined, q: d.recipientUnitCode ?? '' }),
    enabled: (undecided || d.status === 'EXPECTED') && !!d.recipientUnitCode,
    staleTime: 60_000,
    retry: false,
    select: (rows) => rows.find((u) => u.id === d.recipientUnitId) ?? null,
  });
  const unitHostCount = unitInfo.data ? (unitInfo.data.hosts?.length ?? unitInfo.data.hostCount) : null;
  const canHold = holdAllowed && !held && !inside && (d.status === 'AUTHORIZED' || (undecided && !!p?.canHoldAtGate));
  const needsReason = ['ARRIVED', 'AWAITING_AUTHORIZATION', 'AUTHORIZED'].includes(d.status);
  const canDepart = d.status !== 'EXPECTED' && !courierGone(d) && d.status !== 'CANCELLED';

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      toast.success(done);
      setText('');
      close(false);
      focusAfterRefresh(itemRef.current, refresh());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const openPanel = (pn: Panel) => {
    setText('');
    setError(null);
    open(pn);
  };

  let status: ReactNode = null;
  if (d.status === 'EXPECTED') status = <span className="text-forest-200/80">Expected. Record the arrival when the courier is at the gate.</span>;
  else if (undecided)
    status = (
      <span className="text-gold-300">
        {!d.recipientUnitCode
          ? `Waiting for ${unit} to decide in the app: allow to the door, leave at the gate, or decline.${p ? (p.canAuthorize ? ' You may also decide here.' : ' The site office can also decide.') : ''}`
          : unitHostCount === 0
            ? `${unit} has no app account, so the site office decides: allow to the door, leave at the gate, or decline.${p?.canAuthorize ? ' You may also decide here.' : ''}`
            : unitHostCount != null
              ? `Waiting for ${unit} to decide in the app: allow to the door, leave at the gate, or decline.${p ? (p.canAuthorize ? ' You may also decide here when the unit asks you to.' : ' The site office can also decide.') : ''}`
              : 'Waiting for a decision: allow to the door, leave at the gate, or decline.'}
      </span>
    );
  else if (d.status === 'AUTHORIZED' && inside) status = <span className="text-forest-200/80">Courier inside. Waiting for the unit to confirm receipt.</span>;
  else if (d.status === 'AUTHORIZED')
    status = <span className="text-forest-200/80">Allowed to the door. Verify the courier to record entry{holdAllowed ? ', or keep the parcel at the gate' : ''}.</span>;
  else if (d.status === 'RECEIVED' && held) status = <span className="text-forest-200/80">Parcel kept at the gate for {unit}. Record the courier’s departure.</span>;
  else if (d.status === 'RECEIVED') status = <span className="text-forest-200/80">Received. Record the courier’s departure.</span>;
  else if (['REJECTED', 'RETURNED'].includes(d.status)) status = <span className="text-forest-200/80">Declined. Record the courier’s departure.</span>;

  return (
    <li
      ref={itemRef}
      tabIndex={-1}
      className={cx('rounded-2xl border bg-forest-900 p-4 outline-none focus-visible:ring-2 focus-visible:ring-gold-400', undecided ? 'border-gold-400/40' : 'border-white/10')}
    >
      <DeliverySummary d={d} />
      {status && <p className="mt-2 text-sm">{status}</p>}
      {error && (
        <div className="mt-3">
          <GateError>{error}</GateError>
        </div>
      )}

      {panel === 'arrive' ? (
        <InlinePanel
          title={`Record arrival · ${d.company}`}
          body="The courier was not known when this parcel was expected. Add the name if you have it."
          onCancel={() => close()}
          confirmLabel="Record arrival"
          busy={busy === 'arrive'}
          onConfirm={() =>
            run(
              'arrive',
              () => api.post(`/gate/deliveries/${d.id}/arrive`, { gateId, courierName: text.trim() || undefined }),
              `Arrival recorded for ${d.reference}${unitHostCount === 0 ? '' : `; ${unit} notified`}`,
            )
          }
        >
          <GateInput autoFocus label="Delivery person’s name (optional)" maxLength={120} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
        </InlinePanel>
      ) : panel === 'hold' ? (
        <InlinePanel
          title={`Leave the parcel at the gate for ${unit}?`}
          body={`The parcel is kept at the gate${unitHostCount === 0 ? '' : ' and the unit is notified'}. ${undecided ? 'This decides the delivery and is recorded in your name. ' : ''}The courier then leaves without entering.`}
          onCancel={() => close()}
          confirmLabel="Keep parcel at the gate"
          busy={busy === 'hold'}
          onConfirm={() => run('hold', () => api.post(`/deliveries/${d.id}/hold-at-gate`, { note: text.trim() || undefined }), `${d.reference} kept at the gate for ${unit}`)}
        >
          <GateInput autoFocus label="Where is it kept? (optional)" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Parcel shelf 2" />
        </InlinePanel>
      ) : panel === 'decline' ? (
        <InlinePanel
          title={`Decline ${d.reference}?`}
          onCancel={() => close()}
          confirmLabel="Decline delivery"
          confirmVariant="danger"
          busy={busy === 'decline'}
          disabled={text.trim().length < 3}
          onConfirm={() => run('decline', () => api.post(`/deliveries/${d.id}/reject`, { reason: text.trim() }), `${d.reference} declined`)}
        >
          <GateTextarea autoFocus label="Reason" required rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} hint="At least 3 characters." />
        </InlinePanel>
      ) : panel === 'depart' ? (
        <InlinePanel
          title={`Record departure · ${d.company}`}
          body={inside ? 'The courier is recorded inside; an exit is recorded at this gate.' : undefined}
          onCancel={() => close()}
          confirmLabel="Confirm departure"
          busy={busy === 'depart'}
          disabled={needsReason && text.trim().length < 3}
          onConfirm={() => run('depart', () => api.post(`/gate/deliveries/${d.id}/depart`, { gateId, reason: text.trim() || null }), `Departure recorded for ${d.reference}`)}
        >
          {needsReason && (
            <GateTextarea
              autoFocus
              label="Reason (parcel not received)"
              required
              rows={2}
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              hint="At least 3 characters. Receipt was not confirmed, so the delivery is marked Returned."
            />
          )}
        </InlinePanel>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {d.status === 'EXPECTED' && (
            <GateButton
              variant="gold"
              loading={busy === 'arrive'}
              ref={ref('arrive')}
              onClick={() =>
                !d.courierName || d.courierName === 'Not known yet'
                  ? openPanel('arrive')
                  : run('arrive', () => api.post(`/gate/deliveries/${d.id}/arrive`, { gateId }), `Arrival recorded for ${d.reference}${unitHostCount === 0 ? '' : `; ${unit} notified`}`)
              }
            >
              Record arrival
            </GateButton>
          )}
          {undecided && p?.canAuthorize && (
            <GateButton variant="success" loading={busy === 'allow'} onClick={() => run('allow', () => api.post(`/deliveries/${d.id}/authorize`, {}), `${d.reference} allowed to the door`)}>
              Allow to the door
            </GateButton>
          )}
          {d.status === 'AUTHORIZED' && !inside && (
            <GateButton
              variant="success"
              icon={<ScanLine className="size-5" aria-hidden />}
              onClick={() => navigate(`/gate/verify/delivery?input=${encodeURIComponent(d.reference)}&method=REFERENCE&action=ENTRY&return=${encodeURIComponent('/gate/deliveries')}`)}
            >
              Verify &amp; record courier entry
            </GateButton>
          )}
          {canHold && (
            <GateButton ref={ref('hold')} icon={<PackageCheck className="size-5 text-gold-400" aria-hidden />} onClick={() => openPanel('hold')}>
              Leave at the gate
            </GateButton>
          )}
          {undecided && p?.canReject && (
            <GateButton ref={ref('decline')} variant="danger" onClick={() => openPanel('decline')}>
              Decline
            </GateButton>
          )}
          {canDepart && (
            <GateButton ref={ref('depart')} onClick={() => openPanel('depart')}>
              Record departure
            </GateButton>
          )}
        </div>
      )}
    </li>
  );
}

function InlinePanel({
  title,
  body,
  children,
  onCancel,
  onConfirm,
  confirmLabel,
  confirmVariant = 'gold',
  busy,
  disabled,
}: {
  title: string;
  body?: string;
  children?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirmVariant?: 'gold' | 'danger' | 'success';
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <form
      className="mt-3 space-y-3 rounded-xl border border-gold-400/40 bg-forest-950/60 p-4"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && !busy) onConfirm();
      }}
    >
      <div>
        <div className="text-base font-semibold break-words text-white">{title}</div>
        {body && <p className="mt-0.5 text-sm text-forest-200/80">{body}</p>}
      </div>
      {children}
      <div className="flex flex-wrap justify-end gap-2">
        <GateButton onClick={onCancel}>Cancel</GateButton>
        <GateButton type="submit" variant={confirmVariant} loading={busy} disabled={disabled}>
          {confirmLabel}
        </GateButton>
      </div>
    </form>
  );
}

/** Parcels left at the gate for a unit, until someone from the unit picks them up. */
function HeldParcels({ gateId, rows, holdAllowed }: { gateId: number; rows: GateDelivery[]; holdAllowed: boolean }) {
  if (rows.length === 0) {
    return (
      <EmptyGate title="No parcels held at the gate">
        {holdAllowed ? 'When a unit chooses “Leave at the gate”, the parcel is listed here until it is collected.' : 'Holding parcels at the gate is turned off for this organization.'}
      </EmptyGate>
    );
  }
  return (
    <ul className="space-y-3">
      {rows.map((d) => (
        <HeldParcelCard key={d.id} d={d} gateId={gateId} />
      ))}
    </ul>
  );
}

function HeldParcelCard({ d, gateId }: { d: GateDelivery; gateId: number }) {
  const toast = useToast();
  const refresh = useRefresh(gateId);
  const { panel, open, close, ref } = usePanel();
  const itemRef = useRef<HTMLLIElement>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unit = deliveryUnitLabel(d) ?? 'the recipient';

  const collect = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/deliveries/${d.id}/collected`, { collectedByName: name.trim() });
      toast.success(`${d.reference} collected by ${name.trim()}`);
      close(false);
      focusAfterRefresh(itemRef.current, refresh());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li ref={itemRef} tabIndex={-1} className="rounded-2xl border border-gold-400/30 bg-forest-900 p-4 outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
      <DeliverySummary d={d} extraTags={!courierGone(d) ? <GateTag tone="gold">Courier still at the gate</GateTag> : undefined} />
      <p className="mt-2 text-sm text-forest-200/80">
        Held at the gate {d.receivedAt ? `since ${fmtTime(d.receivedAt)} (${fmtRelative(d.receivedAt)})` : ''}. Hand it over only to someone from {unit}.
      </p>
      {error && (
        <div className="mt-3">
          <GateError>{error}</GateError>
        </div>
      )}
      {panel === 'collect' ? (
        <InlinePanel
          title={`Mark ${d.reference} collected`}
          body={`The unit is notified that the parcel was picked up.`}
          onCancel={() => close()}
          confirmLabel="Confirm collection"
          confirmVariant="success"
          busy={busy}
          disabled={name.trim().length < 2}
          onConfirm={collect}
        >
          <GateInput
            autoFocus
            label="Collected by (name)"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Ananya Mehta"
            hint="The person who picked up the parcel, at least 2 characters."
          />
        </InlinePanel>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <GateButton
            ref={ref('collect')}
            variant="success"
            icon={<PackageCheck className="size-5" aria-hidden />}
            onClick={() => {
              setName('');
              setError(null);
              open('collect');
            }}
          >
            Mark collected
          </GateButton>
        </div>
      )}
    </li>
  );
}

function RegisterDelivery({ gateId, onDone }: { gateId: number; onDone: () => void }) {
  const me = useMe();
  const { site } = useGate();
  const toast = useToast();
  const refresh = useRefresh(gateId);
  const usesUnits = site?.siteType != null;
  // Sites without units (none in the demo) still address a person and a team, as before.
  const recipients = useQuery({ queryKey: ['gate', gateId, 'recipients'], queryFn: () => api.get<Row[]>(`/gate/${gateId}/recipients`), enabled: !usesUnits });
  const [unit, setUnit] = useState<UnitLookup | null>(null);
  const [form, setForm] = useState({
    category: me.options.deliveryCategories[0]?.code ?? 'COURIER',
    company: '',
    courierName: '',
    courierPhone: '',
    vehicleRegistration: '',
    recipientUserId: '',
    recipientName: '',
    recipientDepartment: '',
    description: '',
    itemCount: 1,
    notes: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<GateDelivery>('/gate/deliveries', {
        gateId,
        category: form.category,
        company: form.company.trim(),
        courierName: form.courierName.trim(),
        courierPhone: form.courierPhone.trim() || null,
        vehicleRegistration: form.vehicleRegistration.trim() || null,
        ...(usesUnits
          ? { recipientUnitId: unit?.id, recipientName: form.recipientName.trim() || undefined }
          : {
              recipientUserId: form.recipientUserId ? Number(form.recipientUserId) : null,
              recipientName: form.recipientName.trim() || null,
              recipientDepartment: form.recipientDepartment.trim(),
            }),
        description: form.description.trim(),
        itemCount: form.itemCount,
        notes: form.notes.trim() || null,
      });
      const who = deliveryUnitLabel(r) ?? 'the recipient';
      const decider = usesUnits && hostless ? 'the site office’s' : usesUnits ? 'the unit’s' : 'a';
      toast.success(
        `${r.reference} registered for ${who}: ${r.status === 'AUTHORIZED' ? 'allowed to the door' : UNDECIDED.includes(r.status) ? `waiting for ${decider} decision` : r.status.toLowerCase()}`,
      );
      refresh();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const valid = (usesUnits ? !!unit : !!form.recipientDepartment.trim()) && form.company.trim() && form.courierName.trim() && form.description.trim();
  const hostless = !!unit && (unit.hosts?.length ?? unit.hostCount) === 0;
  const unitName = unit ? unitLabel(unit.code, unit.occupantName) : 'The unit';
  const step = (n: number) => (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold-400 text-sm font-bold text-forest-950" aria-hidden>
      {n}
    </span>
  );

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-white/10 bg-forest-900 p-4 sm:p-6">
      {usesUnits ? (
        <section aria-labelledby="delivery-unit" className="space-y-3">
          <h2 id="delivery-unit" className="flex items-center gap-2 text-lg font-semibold text-white">
            {step(1)}
            Which {unitNoun(site?.siteType)} is it for?
          </h2>
          <GateUnitPicker
            label={site?.siteType === 'COMMERCIAL' ? 'Office' : site?.siteType === 'RESIDENTIAL' ? 'Flat or villa' : 'Unit'}
            required
            autoFocus
            locationId={site?.id ?? null}
            siteType={site?.siteType}
            purpose="delivery"
            value={unit}
            onChange={setUnit}
          />
        </section>
      ) : (
        <section aria-labelledby="delivery-recipient" className="space-y-3">
          <h2 id="delivery-recipient" className="flex items-center gap-2 text-lg font-semibold text-white">
            <Truck className="size-6 text-gold-400" aria-hidden />
            Recipient
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <GateSelect
              label="Recipient"
              value={form.recipientUserId}
              onChange={(e) => {
                const r = (recipients.data ?? []).find((x) => String(x.id) === e.target.value);
                setForm((f) => ({ ...f, recipientUserId: e.target.value, recipientDepartment: r?.department ?? f.recipientDepartment }));
              }}
              placeholder="Not listed / enter name"
              options={(recipients.data ?? []).map((r) => ({ value: r.id, label: `${r.name}${r.department ? ` · ${r.department}` : ''}` }))}
            />
            {!form.recipientUserId && <GateInput label="Recipient name" value={form.recipientName} onChange={set('recipientName')} />}
            <GateInput label="Recipient team" required value={form.recipientDepartment} onChange={set('recipientDepartment')} />
          </div>
        </section>
      )}

      <section aria-labelledby="delivery-courier" className="space-y-3">
        <h2 id="delivery-courier" className="flex items-center gap-2 text-lg font-semibold text-white">
          {usesUnits ? step(2) : <Truck className="size-6 text-gold-400" aria-hidden />}
          Courier
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <GateSelect label="Category" required value={form.category} onChange={set('category')} options={me.options.deliveryCategories.map((c) => ({ value: c.code, label: c.label }))} />
          <GateInput label="Courier company / shop" required value={form.company} onChange={set('company')} placeholder="e.g. SwiftShip" />
          <GateInput label="Delivery person’s name" required value={form.courierName} onChange={set('courierName')} autoComplete="off" />
          <GateInput label="Contact number (optional)" inputMode="tel" value={form.courierPhone} onChange={set('courierPhone')} />
          <GateInput label="Vehicle registration (optional)" value={form.vehicleRegistration} onChange={(e) => setForm((f) => ({ ...f, vehicleRegistration: e.target.value.toUpperCase() }))} />
        </div>
      </section>

      <section aria-labelledby="delivery-parcel" className="space-y-3">
        <h2 id="delivery-parcel" className="flex items-center gap-2 text-lg font-semibold text-white">
          {usesUnits ? step(3) : <Package className="size-6 text-gold-400" aria-hidden />}
          Parcel
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <GateInput label="Description" required value={form.description} onChange={set('description')} placeholder="e.g. One box, online order" />
          <div>
            <span id="delivery-items-label" className="mb-1.5 block text-sm font-medium text-forest-200">
              Number of parcels / items<span className="ml-0.5 text-gold-400">*</span>
            </span>
            <div className="flex items-center gap-2" role="group" aria-labelledby="delivery-items-label">
              <GateButton aria-label="Fewer items" onClick={() => setForm((f) => ({ ...f, itemCount: Math.max(0, f.itemCount - 1) }))} icon={<Minus className="size-5" aria-hidden />} />
              <input
                aria-label="Item count"
                type="number"
                min={0}
                max={10000}
                value={form.itemCount}
                onChange={(e) => setForm((f) => ({ ...f, itemCount: Math.max(0, Math.min(10000, Number(e.target.value) || 0)) }))}
                className="h-14 w-24 rounded-xl border border-white/15 bg-forest-950/70 text-center text-2xl font-semibold text-white focus:border-gold-400 focus:ring-2 focus:ring-gold-400/30 focus:outline-none"
              />
              <GateButton aria-label="More items" onClick={() => setForm((f) => ({ ...f, itemCount: Math.min(10000, f.itemCount + 1) }))} icon={<Plus className="size-5" aria-hidden />} />
            </div>
          </div>
          {usesUnits && (
            <GateInput
              label="Name on the parcel (optional)"
              value={form.recipientName}
              onChange={set('recipientName')}
              placeholder={unit?.occupantName ? `Defaults to ${unit.occupantName}` : 'Defaults to the occupant'}
            />
          )}
        </div>
        <GateTextarea label="Notes (optional)" rows={2} value={form.notes} onChange={set('notes')} />
      </section>

      {error && <GateError>{error}</GateError>}
      <GateNote>
        <Package className="mr-1 inline size-4 align-text-bottom" aria-hidden />
        {usesUnits
          ? `${
              hostless
                ? `Nobody at ${unitName} is notified in the app, so the site office decides: allow to the door, leave at the gate, or decline.`
                : `${unitName} is notified in the app and decides: allow to the door, leave at the gate, or decline.`
            } Courier entry is recorded separately, only once allowed. Where the site needs no decision on parcels, the parcel is allowed to the door straight away.`
          : 'The recipient and the site office are notified in-app. Entry is recorded separately, only after authorization.'}
      </GateNote>
      <GateButton type="submit" variant="gold" size="xl" wrap className="w-full" loading={busy} disabled={!valid}>
        {usesUnits && !hostless ? 'Register and notify the unit' : 'Register arrival'}
      </GateButton>
    </form>
  );
}
