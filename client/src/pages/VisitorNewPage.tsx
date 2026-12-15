import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CheckCircle2, Phone, ShieldCheck, Users } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useMe } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { addDaysStr, fmtDate, nowLocalTime, todayLocal, unitLabel, unitTypeLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, UnitLookup } from '../lib/types';
import type { VisitDecisionRoute } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, Card, CardHeader, Checkbox, Input, Notice, PageHeader, Select, Tabs, Textarea } from '../components/ui';
import { UnitChip } from '../components/status';
import { UnitPicker } from '../components/UnitPicker';
import { LookupSearch } from '../components/visitors/LookupSearch';
import { fieldErrors } from '../components/visitors/helpers';
import { useHostHome } from '../components/visitors/hostHome';
import { decisionRouteTitle, defaultSiteId, siteHasUnits, sitesFirst } from '../components/visitors/visitText';
import { keepCodes } from '../components/visitors/keepCodes';

interface VisitorHit {
  id: number;
  fullName: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  lastVisit: string | null;
  visitCount: number;
}

interface CreatedVisit extends Row {
  id: number;
  reference: string;
  status: string;
  approvalMethod: string | null;
  decisionRoute: VisitDecisionRoute | null;
  hostUnitCode: string | null;
  approvingOfficerName: string | null;
  requiresSecurityCheck: number | boolean;
  pass: { passNumber: string } | null;
}

const END_OF_DAY = 23 * 60 + 59;
const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const ceilQuarter = (min: number) => Math.ceil(min / 15) * 15;

/**
 * The date and times a new visit starts with, in the sites' time zone: arriving about an hour from now
 * (rounded up to the quarter hour) and leaving two hours later. Late in the evening the arrival comes
 * sooner and the departure stops at 23:59, so the defaults never wrap past midnight; once less than half
 * an hour of the day would be left, the visit starts tomorrow morning instead.
 */
function defaultSchedule(today: string): { visitDate: string; arrivalTime: string; departureTime: string } {
  const now = toMinutes(nowLocalTime());
  let arrival = ceilQuarter(now + 60);
  if (arrival > 23 * 60) arrival = ceilQuarter(now + 15);
  if (arrival + 30 > END_OF_DAY) return { visitDate: addDaysStr(today, 1), arrivalTime: '10:00', departureTime: '12:00' };
  return { visitDate: today, arrivalTime: toTime(arrival), departureTime: toTime(Math.min(arrival + 120, END_OF_DAY)) };
}

/** The toast after registering: says what happens next (pass ready, who decides, or intercom at the gate). */
function createdMessage(r: CreatedVisit, isHost: boolean): string {
  if (r.status === 'APPROVED') return r.pass ? `Invite approved. Pass ${r.pass.passNumber} is ready to share.` : `Invite approved. The pass is issued after the ID check at the site.`;
  if (r.decisionRoute === 'GATE')
    return isHost
      ? `Invite ${r.reference} sent. The guard confirms it with you by intercom or phone when your guest arrives.`
      : `Visit ${r.reference} registered. The guard confirms it with the unit by intercom when the visitor arrives.`;
  const who = decisionRouteTitle(r.decisionRoute, r);
  return who ? `${isHost ? 'Invite' : 'Visit'} ${r.reference} ${isHost ? 'sent' : 'registered'}. ${who} to approve.` : `Visit ${r.reference} registered.`;
}

/** Who will decide a host's own invite when auto-approval is off, worked out before it is sent. */
type HostDecision = { route: 'UNIT'; names: string[] } | { route: 'APPROVER' } | { route: 'GATE' } | null;

export default function VisitorNewPage() {
  const me = useMe();
  const navigate = useNavigate();
  const goBack = useGoBack(paths.visitors);
  const { locations, locationId } = useLocationScope();
  const isHost = !!me.user.unitId;
  const home = useHostHome(isHost);
  const homeUnit = home.data?.unit;
  const today = todayLocal();
  const sites = useMemo(() => sitesFirst(locations), [locations]);

  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existing, setExisting] = useState<VisitorHit | null>(null);
  const [unit, setUnit] = useState<UnitLookup | null>(null);
  const [form, setForm] = useState(() => ({
    ...defaultSchedule(today),
    locationId: String(defaultSiteId(locations, locationId, me.user.primaryLocationId) ?? ''),
    fullName: '',
    company: '',
    phone: '',
    email: '',
    hostUserId: '',
    approvingOfficerId: '',
    purpose: '',
    destination: '',
    hasVehicle: false,
    vehicleRegistration: '',
    vehicleCategory: me.options.vehicleCategories[0]?.code ?? 'CAR',
    vehicleMake: '',
    notes: '',
    requiresSecurityCheck: me.options.requireSecurityCheck,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  // A host invites for its own unit, at the unit's site.
  useEffect(() => {
    if (homeUnit && form.locationId !== String(homeUnit.locationId)) setForm((f) => ({ ...f, locationId: String(homeUnit.locationId) }));
  }, [homeUnit]); // eslint-disable-line react-hooks/exhaustive-deps

  const locId = Number(form.locationId) || undefined;
  const site = locations.find((l) => l.id === locId) ?? null;
  const usesUnits = isHost ? true : siteHasUnits(site);
  // Staff choose who decides: the unit (default) or a named approver. Sites without units need a host and an approver.
  const approvers = useQuery({
    queryKey: ['lookups', 'approvers', locId, unit?.id ?? null],
    queryFn: () => api.get<Row[]>('/lookups/approvers', { locationId: locId, unitId: unit?.id }),
    enabled: !isHost && !!locId && (!usesUnits || !!unit),
    retry: false,
  });
  const hosts = useQuery({
    queryKey: ['lookups', 'hosts', locId],
    queryFn: () => api.get<Row[]>('/lookups/hosts', { locationId: locId }),
    enabled: !isHost && !!locId && !usesUnits,
    retry: false,
  });
  const approverOptions = useMemo(() => (approvers.data ?? []).filter((a) => a.id !== me.user.id), [approvers.data, me.user.id]);

  // A host's own invite: approved at once (auto-approval), else decided by another host of the unit, else by
  // the site office, else confirmed by intercom at the gate. The approvers lookup tells which, before sending.
  const autoApprove = !!home.data?.options?.autoApproveHostInvites;
  const hostApprovers = useQuery({
    queryKey: ['lookups', 'approvers', homeUnit?.locationId ?? null, 'own-unit'],
    queryFn: () => api.get<Row[]>('/lookups/approvers', { locationId: homeUnit!.locationId }),
    enabled: isHost && !!homeUnit && !autoApprove,
    retry: false,
    staleTime: 60_000,
  });
  const hostDecision = useMemo((): HostDecision => {
    if (!isHost || !homeUnit) return null;
    const others = hostApprovers.data
      ? hostApprovers.data.filter((a) => a.unitId === homeUnit.id && a.id !== me.user.id).map((a) => String(a.name))
      : (home.data?.hosts ?? []).filter((h) => h.userId !== me.user.id).map((h) => h.name);
    if (others.length) return { route: 'UNIT', names: others };
    if (!hostApprovers.data) return null;
    return hostApprovers.data.some((a) => a.unitId == null) ? { route: 'APPROVER' } : { route: 'GATE' };
  }, [isHost, homeUnit, hostApprovers.data, home.data?.hosts, me.user.id]);

  useEffect(() => {
    if (form.approvingOfficerId && approvers.data && !approverOptions.some((a) => String(a.id) === form.approvingOfficerId)) setForm((f) => ({ ...f, approvingOfficerId: '' }));
  }, [approverOptions, approvers.data, form.approvingOfficerId]);

  const save = useAction((body: Record<string, unknown>) => api.post<CreatedVisit>('/visits', body), {
    success: (r) => createdMessage(r, isHost),
    invalidate: [['visits'], ['me', 'home'], ['notifications']],
    onSuccess: (r) => navigate(paths.visit(r.id)),
    silentError: true,
    onError: (e) => {
      const fe = fieldErrors(e);
      setErrors((prev) => ({ ...prev, ...fe }));
      setServerError(e instanceof ApiError ? e.message : 'The visit could not be registered. Try again.');
    },
  });

  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (!form.locationId) errs.locationId = 'Select a site';
    if (!isHost && usesUnits && !unit) errs.hostUnitId = 'Select the unit being visited';
    if (mode === 'existing' && !existing) errs.visitor = 'Search and select a returning visitor, or switch to "New visitor"';
    if (mode === 'new' && !form.fullName.trim()) errs.fullName = 'Enter the visitor’s name';
    if (form.phone && !/^[+0-9 ()-]{6,20}$/.test(form.phone)) errs.phone = 'Digits, spaces, +, - and brackets only';
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = 'Enter a valid email address';
    if (!isHost && !usesUnits && !form.hostUserId) errs.hostUserId = 'Select the host';
    if (!isHost && !usesUnits && !form.approvingOfficerId) errs.approvingOfficerId = 'Select who approves this visit';
    if (!form.purpose.trim()) errs.purpose = 'Say what the visit is for';
    if (!usesUnits && !form.destination.trim()) errs.destination = 'Required';
    if (!form.visitDate || form.visitDate < today) errs.visitDate = 'The date cannot be in the past';
    else if (form.visitDate > addDaysStr(today, 90)) errs.visitDate = 'Up to 90 days ahead';
    if (form.departureTime <= form.arrivalTime) errs.departureTime = 'Must be after the arrival time';
    else if (form.visitDate === today && form.departureTime <= nowLocalTime()) errs.departureTime = 'This time has already passed';
    if (form.hasVehicle && form.vehicleRegistration.trim().length < 4) errs.vehicleRegistration = 'Enter the full registration number';
    setErrors(errs);
    if (Object.keys(errs).length) {
      window.requestAnimationFrame(() => (document.querySelector('#visit-form [aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    save.mutate({
      locationId: Number(form.locationId),
      ...(mode === 'existing' && existing
        ? { visitorId: existing.id }
        : { visitor: { fullName: form.fullName.trim(), company: form.company.trim() || null, phone: form.phone.trim() || null, email: form.email.trim() || null } }),
      hostUnitId: isHost ? (me.user.unitId ?? undefined) : usesUnits ? unit?.id : undefined,
      hostUserId: form.hostUserId ? Number(form.hostUserId) : undefined,
      approvingOfficerId: form.approvingOfficerId ? Number(form.approvingOfficerId) : undefined,
      purpose: form.purpose.trim(),
      destination: form.destination.trim() || undefined,
      visitDate: form.visitDate,
      arrivalTime: form.arrivalTime,
      departureTime: form.departureTime,
      vehicle: form.hasVehicle ? { registration: form.vehicleRegistration.trim(), category: form.vehicleCategory, makeModel: form.vehicleMake.trim() || undefined } : null,
      notes: form.notes.trim() || null,
      requiresSecurityCheck: form.requiresSecurityCheck,
    });
  };

  const unitCode = isHost ? (homeUnit?.code ?? me.user.unitCode ?? 'your unit') : unit?.code;
  // Offices and shops get workplace examples; flats and villas household ones.
  const workplace = isHost ? homeUnit?.unitType === 'OFFICE' || homeUnit?.unitType === 'SHOP' : unit?.unitType === 'OFFICE' || unit?.unitType === 'SHOP' || site?.siteType === 'COMMERCIAL';
  const destinationHint = usesUnits ? `Leave blank for ${homeUnit ? unitTypeLabel(homeUnit.unitType).toLowerCase() : 'the unit'} ${unitCode ?? ''}`.trim() : undefined;

  return (
    <>
      <PageHeader
        back={{ to: paths.visitors, label: isHost ? 'My visitors' : 'Visitors' }}
        title={isHost ? 'Invite a guest' : 'Register a visitor'}
        subtitle={
          isHost
            ? 'Register your guest in advance so the gate can let them in quickly.'
            : 'Register a visitor for a unit. The unit’s hosts approve or decline in the app; a QR pass is issued once the visit is approved.'
        }
      />
      <form id="visit-form" onSubmit={submit} noValidate className="grid max-w-3xl gap-5">
        {serverError && (
          <Notice tone="danger" title="Not registered">
            {serverError}
          </Notice>
        )}

        {isHost ? (
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-ink-3">Guest of</div>
                <div className="mt-0.5 text-base">
                  <UnitChip code={unitCode} occupant={homeUnit?.occupantName} className="text-[15px]" />
                </div>
                {homeUnit && <div className="mt-0.5 text-xs text-ink-3">{homeUnit.locationName}</div>}
              </div>
            </div>
            <div className="mt-4">
              {home.isLoading ? null : autoApprove ? (
                <Notice tone="success" title="Approved as soon as you send it">
                  Your invite is approved at once and a QR pass is issued{me.options.requireSecurityCheck ? ' after the ID check at the site' : ''}. Share the pass with your guest, for example as a saved QR image.
                </Notice>
              ) : hostDecision?.route === 'UNIT' ? (
                <Notice tone="info" title="Needs approval">
                  {keepCodes(
                    `${hostDecision.names.length === 1 ? `${hostDecision.names[0]}, the other host of ${unitCode},` : `Another host of ${unitCode} (${hostDecision.names.join(', ')})`} approves it in the app. The QR pass is issued once it is approved.`,
                    unitCode,
                  )}
                </Notice>
              ) : hostDecision?.route === 'APPROVER' ? (
                <Notice tone="info" title="Needs approval">
                  The site office approves it in the app. The QR pass is issued once it is approved.
                </Notice>
              ) : hostDecision?.route === 'GATE' ? (
                <Notice tone="info" title="Confirmed by intercom at the gate">
                  {keepCodes(`Nobody else at ${unitCode} approves visitors in the app, so the guard confirms this visit with you by intercom or phone when your guest arrives. The pass is issued then.`, unitCode)}
                </Notice>
              ) : hostApprovers.isLoading ? null : (
                <Notice tone="info" title="Needs approval">
                  {keepCodes(`Another host of ${unitCode} or the site office approves it in the app. If nobody can, the guard confirms it with you by intercom or phone when your guest arrives.`, unitCode)}
                </Notice>
              )}
            </div>
          </Card>
        ) : (
          <Card>
            <CardHeader title="Unit visited" subtitle={usesUnits ? 'Search by flat, villa, office or shop number, or by the occupant’s name.' : 'This site has no units: choose the host and the approver below.'} />
            <div className="grid gap-4 sm:grid-cols-2">
              {sites.length > 1 ? (
                <Select
                  label="Site"
                  required
                  value={form.locationId}
                  onChange={(e) => {
                    setUnit(null);
                    setForm((f) => ({ ...f, locationId: e.target.value, hostUserId: '', approvingOfficerId: '' }));
                  }}
                  error={errors.locationId}
                  options={sites.map((l) => ({ value: l.id, label: l.name }))}
                />
              ) : (
                <Input label="Site" value={sites[0]?.name ?? ''} disabled />
              )}
              {usesUnits && (
                <UnitPicker
                  label="Unit"
                  required
                  showHosts
                  locationId={locId}
                  placeholder="Unit or occupant, e.g. A-1204"
                  value={unit}
                  onChange={(u) => {
                    setUnit(u);
                    setErrors(({ hostUnitId: _drop, ...rest }) => rest);
                    setForm((f) => ({ ...f, hostUserId: '', approvingOfficerId: '' }));
                  }}
                  error={errors.hostUnitId}
                />
              )}
            </div>
            {usesUnits && unit && <UnitDecision unit={unit} />}
          </Card>
        )}

        <Card>
          <CardHeader title={isHost ? 'Your guest' : 'Visitor'} subtitle="Choose “Returning visitor” to reuse someone who has visited before." />
          <Tabs
            value={mode}
            onChange={(v) => {
              setMode(v);
              setErrors({});
            }}
            tabs={[
              { value: 'new', label: 'New visitor' },
              { value: 'existing', label: 'Returning visitor' },
            ]}
          />
          {mode === 'existing' ? (
            <LookupSearch<VisitorHit>
              label="Find visitor"
              required
              path="/lookups/visitors"
              placeholder="Search by name, phone or company"
              error={errors.visitor}
              selected={existing}
              onSelect={setExisting}
              onClear={() => setExisting(null)}
              renderItem={(v) => (
                <div>
                  <div className="font-medium">{v.fullName}</div>
                  <div className="text-xs text-ink-3">
                    {[v.company, v.phone].filter(Boolean).join(' · ') || 'No contact details'} · {v.visitCount} earlier visit{v.visitCount === 1 ? '' : 's'}
                    {v.lastVisit ? `, last ${fmtDate(v.lastVisit)}` : ''}
                  </div>
                </div>
              )}
              renderSelected={(v) => (
                <div>
                  <div className="font-medium">{v.fullName}</div>
                  <div className="text-xs text-ink-3">{[v.company, v.phone, v.email].filter(Boolean).join(' · ') || 'No contact details on record'}</div>
                </div>
              )}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Full name" required autoComplete="off" value={form.fullName} onChange={upd('fullName')} error={errors.fullName ?? errors['visitor.fullName']} />
              <Input label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={upd('phone')} error={errors.phone ?? errors['visitor.phone']} hint={isHost ? 'Optional. Helps the gate reach your guest.' : 'Optional. Helps the gate reach the visitor.'} />
              <Input label="Company" value={form.company} onChange={upd('company')} placeholder="Optional" />
              <Input label="Email" type="email" value={form.email} onChange={upd('email')} error={errors.email ?? errors['visitor.email']} placeholder="Optional" />
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="When and why" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Purpose of visit" required containerClassName="sm:col-span-2" value={form.purpose} onChange={upd('purpose')} error={errors.purpose} placeholder={workplace ? 'e.g. Client meeting, interview' : isHost ? 'e.g. Family visit, dinner, tutor' : 'e.g. Family visit, repair, tuition'} />
            <Input label="Date" type="date" required min={today} max={addDaysStr(today, 90)} value={form.visitDate} onChange={upd('visitDate')} error={errors.visitDate} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Arrives" type="time" required value={form.arrivalTime} onChange={upd('arrivalTime')} error={errors.arrivalTime} />
              <Input label="Leaves by" type="time" required value={form.departureTime} onChange={upd('departureTime')} error={errors.departureTime} />
            </div>
            <Input
              label={usesUnits ? 'Destination (optional)' : 'Destination'}
              required={!usesUnits}
              containerClassName="sm:col-span-2"
              value={form.destination}
              onChange={upd('destination')}
              error={errors.destination}
              placeholder={workplace || !usesUnits ? 'e.g. Meeting room 2, 3rd floor' : 'e.g. Clubhouse, terrace'}
              hint={destinationHint}
            />
          </div>
        </Card>

        {!isHost && (
          <Card>
            <CardHeader title="Approval" subtitle="You cannot approve a visit you register yourself." />
            <div className="grid gap-4 sm:grid-cols-2">
              {!usesUnits && (
                <Select
                  label="Host"
                  required
                  value={form.hostUserId}
                  onChange={upd('hostUserId')}
                  error={errors.hostUserId}
                  placeholder={hosts.isLoading ? 'Loading…' : 'Select the host'}
                  options={(hosts.data ?? []).map((h) => ({ value: String(h.id), label: `${h.name}${h.id === me.user.id ? ' (you)' : ''}${h.department ? ` · ${h.department}` : ''}` }))}
                />
              )}
              {usesUnits && unit && unit.hosts.length > 1 && (
                <Select
                  label="Meeting"
                  value={form.hostUserId}
                  onChange={upd('hostUserId')}
                  placeholder="Any host of the unit"
                  options={unit.hosts.map((h) => ({ value: String(h.userId), label: h.name }))}
                  hint="Optional: the host account the visitor is meeting."
                />
              )}
              <Select
                label={usesUnits ? 'Who approves' : 'Approver'}
                required={!usesUnits}
                value={form.approvingOfficerId}
                onChange={upd('approvingOfficerId')}
                error={errors.approvingOfficerId}
                disabled={usesUnits && !unit}
                placeholder={
                  usesUnits
                    ? unit
                      ? unit.hostCount > 0
                        ? `The unit decides (any host of ${unit.code})`
                        : 'Automatic (site office, else intercom at the gate)'
                      : 'Select the unit first'
                    : approvers.isLoading
                      ? 'Loading…'
                      : approverOptions.length
                        ? 'Select the approver'
                        : 'No approver at this site'
                }
                options={approverOptions.map((a) => ({
                  value: String(a.id),
                  label: `${a.name}${a.unitCode ? ` · host of ${a.unitCode}` : a.designation ? ` · ${a.designation}` : ''}`,
                }))}
                hint={usesUnits ? 'Leave as it is unless someone else must decide.' : undefined}
              />
              <div className="flex items-end pb-2 sm:col-span-2">
                <Checkbox
                  label="Require an ID check before the pass is issued"
                  hint={me.options.requireSecurityCheck ? 'Required for every visitor by the site’s settings.' : 'Someone at the site records the ID check; the pass is issued after it.'}
                  checked={form.requiresSecurityCheck || me.options.requireSecurityCheck}
                  disabled={me.options.requireSecurityCheck}
                  onChange={(v) => setForm((f) => ({ ...f, requiresSecurityCheck: v }))}
                />
              </div>
            </div>
          </Card>
        )}

        <Card>
          <CardHeader title="Vehicle and notes" />
          <div className="grid gap-4">
            <Checkbox label={isHost ? 'My guest is coming by car or two-wheeler' : 'The visitor is coming by vehicle'} checked={form.hasVehicle} onChange={(v) => setForm((f) => ({ ...f, hasVehicle: v }))} />
            {form.hasVehicle && (
              <div className="grid gap-4 sm:grid-cols-3">
                <Input
                  label="Registration number"
                  required
                  autoCapitalize="characters"
                  value={form.vehicleRegistration}
                  onChange={(e) => setForm((f) => ({ ...f, vehicleRegistration: e.target.value.toUpperCase() }))}
                  error={errors.vehicleRegistration ?? errors['vehicle.registration']}
                />
                <Select label="Type" value={form.vehicleCategory} onChange={upd('vehicleCategory')} options={me.options.vehicleCategories.map((c) => ({ value: c.code, label: c.label }))} />
                <Input label="Make / model" value={form.vehicleMake} onChange={upd('vehicleMake')} placeholder="Optional" />
                <p className="text-xs text-ink-3 sm:col-span-3">The guard checks the plate at the gate. The vehicle’s movement is recorded separately from the visitor’s.</p>
              </div>
            )}
            <Textarea label="Note for the gate" value={form.notes} onChange={upd('notes')} placeholder={workplace ? 'Optional, e.g. bringing a laptop for the meeting' : 'Optional, e.g. arriving with a child'} />
          </div>
        </Card>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button size="lg" onClick={goBack}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={save.isPending} icon={isHost && autoApprove ? <CheckCircle2 className="size-4" /> : undefined}>
            {isHost ? (autoApprove ? 'Send invite and get pass' : 'Send invite') : 'Register visitor'}
          </Button>
        </div>
      </form>
    </>
  );
}

/** What happens after registering a visit for this unit: who is asked, or intercom at the gate. */
function UnitDecision({ unit }: { unit: UnitLookup }) {
  const hosts = unit.hosts ?? [];
  return (
    <div className="mt-4 grid gap-2 rounded-lg border border-line bg-canvas/60 px-4 py-3 text-sm">
      <div className="flex items-start gap-2">
        <Users className="mt-0.5 size-4 shrink-0 text-forest-700" aria-hidden />
        <div className="min-w-0">
          <span className="font-medium text-ink">{unitLabel(unit.code, unit.occupantName)}</span>
          <span className="text-ink-3"> · {unitTypeLabel(unit.unitType)}{unit.block ? `, ${unit.block}` : ''}</span>
        </div>
      </div>
      {hosts.length > 0 ? (
        <div className="flex items-start gap-2 text-ink-2">
          <CalendarClock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          <span>
            {hosts.length === 1 ? `${hosts[0].name} is asked to approve or decline in the app.` : `Every host of the unit (${hosts.map((h) => h.name).join(', ')}) is asked; any one of them can decide.`}
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-2 text-ink-2">
          <Phone className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>
            <span className="whitespace-nowrap">{unit.code}</span> has no app account. A site office account that approves visitors is asked; otherwise the guard confirms the visit with the unit by intercom or phone when the visitor arrives.
          </span>
        </div>
      )}
      <div className="flex items-start gap-2 text-ink-3">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>A QR pass is issued once the visit is approved. The gate still verifies it and records the entry.</span>
      </div>
    </div>
  );
}
