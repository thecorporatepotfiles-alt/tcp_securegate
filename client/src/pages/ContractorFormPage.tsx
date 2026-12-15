import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { addDaysStr, todayLocal } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, ServedUnitRef } from '../lib/types';
import type { ContractorCategory } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, ButtonLink, Card, CardHeader, ErrorState, Input, Notice, PageHeader, Select, Spinner, Textarea, cx } from '../components/ui';
import { WEEKDAYS, fieldErrors } from '../components/visitors/helpers';
import { defaultSiteId, sitesFirst } from '../components/visitors/visitText';
import { STAFF_KIND, STAFF_KIND_ORDER } from '../components/staff/staffText';
import { UnitsServedPicker } from '../components/staff/UnitsServed';

interface FormState {
  companyId: string;
  fullName: string;
  category: string;
  phone: string;
  sponsoringDepartment: string;
  sponsorUserId: string;
  purpose: string;
  locationId: string;
  validFrom: string;
  validUntil: string;
  windowStart: string;
  windowEnd: string;
  allowedDays: string;
  notes: string;
  status: string;
  statusReason: string;
}

const SITE_OFFICE = 'Site office';

/** "A-1204, A-1203" for the units served, or the site office. */
const sponsorFor = (units: ServedUnitRef[]) => (units.length ? units.map((u) => u.code).join(', ') : SITE_OFFICE);

const sameUnits = (a: ServedUnitRef[], b: ServedUnitRef[]) => a.length === b.length && a.every((u) => b.some((x) => x.id === u.id));

/** Whether "Sponsored by" still just lists the units served (in any order), so it can keep following them. */
const followsUnits = (text: string, units: ServedUnitRef[]) => {
  const norm = (s: string) => s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean).sort().join(',');
  return norm(text) === norm(sponsorFor(units));
};

function toBody(f: FormState): Record<string, unknown> {
  return {
    companyId: Number(f.companyId),
    fullName: f.fullName.trim(),
    category: f.category || undefined,
    phone: f.phone.trim() || null,
    sponsoringDepartment: f.sponsoringDepartment.trim(),
    sponsorUserId: f.sponsorUserId ? Number(f.sponsorUserId) : null,
    purpose: f.purpose.trim(),
    locationId: Number(f.locationId),
    validFrom: f.validFrom,
    validUntil: f.validUntil,
    windowStart: f.windowStart,
    windowEnd: f.windowEnd,
    allowedDays: f.allowedDays,
    notes: f.notes.trim() || null,
  };
}

export default function ContractorFormPage() {
  const params = useParams();
  const editId = params.id ? Number(params.id) : null;
  const navigate = useNavigate();
  const goBack = useGoBack(editId ? paths.staffMember(editId) : paths.staff);
  const { me } = useAuth();
  const { locations, locationId } = useLocationScope();
  const sites = useMemo(() => sitesFirst(locations), [locations]);
  const today = todayLocal();
  const existing = useQuery({ queryKey: ['contractors', 'detail', editId], queryFn: () => api.get<Row>(`/contractors/${editId}`), enabled: !!editId });
  const companies = useQuery({ queryKey: ['contractor-companies', 'all'], queryFn: () => api.get<Row[]>('/contractor-companies') });
  const blank: FormState = {
    companyId: '',
    fullName: '',
    category: 'SERVICE',
    phone: '',
    sponsoringDepartment: SITE_OFFICE,
    sponsorUserId: '',
    purpose: '',
    locationId: String(defaultSiteId(locations, locationId, me?.user.primaryLocationId) ?? ''),
    validFrom: today,
    validUntil: addDaysStr(today, 365),
    windowStart: '07:00',
    windowEnd: '12:00',
    allowedDays: '1111110',
    notes: '',
    status: 'ACTIVE',
    statusReason: '',
  };
  const [form, setForm] = useState<FormState>(blank);
  const [units, setUnits] = useState<ServedUnitRef[]>([]);
  const [initial, setInitial] = useState<{ form: FormState; units: ServedUnitRef[] } | null>(null);
  // "Sponsored by" follows the units served until someone types in it.
  const [sponsorAuto, setSponsorAuto] = useState(true);
  const [siteNotice, setSiteNotice] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const daysErrorId = useId();
  // Contact accounts: the hosts of every unit served plus the site staff (one lookup per unit; each also lists
  // the site staff). With no unit served, every host account at the site, as before.
  const sponsorLookups = useQueries({
    queries: (units.length ? units.map((u) => u.id) : [null]).map((unitId) => ({
      queryKey: ['lookups', 'hosts', form.locationId, unitId],
      queryFn: () => api.get<Row[]>('/lookups/hosts', { locationId: form.locationId, unitId: unitId ?? undefined }),
      enabled: !!form.locationId,
      retry: false,
      staleTime: 60_000,
    })),
  });
  const sponsorOptions = (() => {
    const seen = new Set<number>();
    const unitHosts: Row[] = [];
    const staff: Row[] = [];
    for (const l of sponsorLookups) {
      for (const a of l.data ?? []) {
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        (a.unitId == null ? staff : unitHosts).push(a);
      }
    }
    const opts = [...unitHosts, ...staff].map((s) => ({ value: String(s.id), label: `${s.name}${s.unitCode ? ` · ${s.unitCode}` : s.department ? ` · ${s.department}` : ''}` }));
    // Keep the saved contact selectable even if they are no longer among the units served.
    const saved = existing.data;
    if (form.sponsorUserId && !seen.has(Number(form.sponsorUserId)) && saved?.sponsorUserId && String(saved.sponsorUserId) === form.sponsorUserId) {
      opts.push({ value: form.sponsorUserId, label: String(saved.sponsorName ?? 'Current contact') });
    }
    return opts;
  })();
  // A contact who is no longer among the accounts offered (units served changed) is cleared, not sent unseen.
  const sponsorsLoaded = sponsorLookups.every((l) => l.isSuccess);
  useEffect(() => {
    if (sponsorsLoaded && form.sponsorUserId && !sponsorOptions.some((o) => o.value === form.sponsorUserId)) setForm((f) => ({ ...f, sponsorUserId: '' }));
  }, [sponsorsLoaded, sponsorOptions, form.sponsorUserId]);

  useEffect(() => {
    const c = existing.data;
    if (!c) return;
    const served: ServedUnitRef[] = c.units ?? [];
    const f: FormState = {
      companyId: String(c.companyId),
      fullName: c.fullName,
      category: c.category,
      phone: c.phone ?? '',
      sponsoringDepartment: c.sponsoringDepartment,
      sponsorUserId: c.sponsorUserId ? String(c.sponsorUserId) : '',
      purpose: c.purpose,
      locationId: String(c.locationId),
      validFrom: c.validFrom,
      validUntil: c.validUntil,
      windowStart: c.windowStart,
      windowEnd: c.windowEnd,
      allowedDays: c.allowedDays,
      notes: c.notes ?? '',
      status: c.status,
      statusReason: '',
    };
    setForm(f);
    setUnits(served);
    setInitial({ form: f, units: served });
    setSponsorAuto(followsUnits(c.sponsoringDepartment, served));
  }, [existing.data]);

  const changeUnits = (next: ServedUnitRef[]) => {
    setUnits(next);
    if (sponsorAuto) setForm((f) => ({ ...f, sponsoringDepartment: sponsorFor(next) }));
  };

  const save = useAction((body: Record<string, unknown>) => (editId ? api.patch<Row>(`/contractors/${editId}`, body) : api.post<Row>('/contractors', body)), {
    success: (r) => (editId ? `${r.fullName ?? 'Record'} updated` : `${r.fullName ?? 'Record'} registered`),
    invalidate: [['contractors'], ['contractor-companies'], ['me', 'home']],
    onSuccess: (r) => navigate(paths.staffMember(r.id)),
    silentError: true,
    onError: (e) => {
      setServerError(e instanceof ApiError ? e.message : 'Could not save. Try again.');
      setErrors(fieldErrors(e));
    },
  });

  if (editId && existing.isLoading) return <Spinner />;
  if (editId && existing.isError) return <ErrorState error={existing.error} onRetry={() => existing.refetch()} />;
  if (!editId && companies.data && companies.data.filter((c) => c.status === 'ACTIVE').length === 0) {
    return (
      <>
        <PageHeader back={{ to: paths.staff, label: 'Staff & vendors' }} title="Add staff or vendor" />
        <Notice tone="info" title="Add an agency first">
          Everyone is registered under an active agency or company (independent daily help can share one “Independent” entry).{' '}
          <ButtonLink to={paths.staffAgencies} size="sm" className="ml-2">
            Go to agencies
          </ButtonLink>
        </Notice>
      </>
    );
  }

  const upd = (k: keyof FormState) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const toggleDay = (i: number) => setForm((f) => ({ ...f, allowedDays: f.allowedDays.split('').map((c, j) => (j === i ? (c === '1' ? '0' : '1') : c)).join('') }));
  const statusChanged = !!initial && form.status !== initial.form.status;
  const kind = (form.category || 'SERVICE') as ContractorCategory;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (!form.companyId) errs.companyId = 'Select the agency or company';
    if (!form.fullName.trim()) errs.fullName = 'Enter the name';
    if (!form.purpose.trim()) errs.purpose = 'Enter the role or service';
    if (!form.sponsoringDepartment.trim()) errs.sponsoringDepartment = 'Enter the unit or team that sponsors this person';
    if (!form.locationId) errs.locationId = 'Select a site';
    if (!form.validFrom) errs.validFrom = 'Required';
    if (!form.validUntil) errs.validUntil = 'Required';
    else if (form.validUntil < form.validFrom) errs.validUntil = 'Must be on or after the start date';
    if (form.windowEnd <= form.windowStart) errs.windowEnd = 'Must be after the start time';
    if (!form.allowedDays.includes('1')) errs.allowedDays = 'Select at least one day';
    if (form.phone && !/^[+0-9 ()-]{6,20}$/.test(form.phone)) errs.phone = 'Digits, spaces, +, - and brackets only';
    if (statusChanged && form.statusReason.trim().length < 3) errs.statusReason = 'Give a reason for the change';
    setErrors(errs);
    if (Object.keys(errs).length) {
      window.requestAnimationFrame(() => (document.querySelector('#staff-form [aria-invalid="true"], #staff-form [data-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    const unitIds = units.map((u) => u.id);
    if (!editId || !initial) return save.mutate({ ...toBody(form), unitIds });
    // Edit: send only what changed.
    const now = toBody(form);
    const before = toBody(initial.form);
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(now)) if (JSON.stringify(now[k]) !== JSON.stringify(before[k])) body[k] = now[k];
    if (!sameUnits(units, initial.units) || body.locationId !== undefined) body.unitIds = unitIds;
    if (statusChanged) {
      body.status = form.status;
      body.statusReason = form.statusReason.trim();
    }
    if (Object.keys(body).length === 0) return navigate(paths.staffMember(editId));
    save.mutate(body);
  };

  const activeCompanies = (companies.data ?? []).filter((c) => c.status === 'ACTIVE' || String(c.id) === form.companyId);
  const siteName = locations.find((l) => String(l.id) === form.locationId)?.name;

  return (
    <>
      <PageHeader
        back={{ to: editId ? paths.staffMember(editId) : paths.staff, label: editId ? 'Back to record' : 'Staff & vendors' }}
        title={editId ? `Edit ${initial?.form.fullName ?? 'record'}` : 'Add staff or vendor'}
        subtitle="They are let in only at this site, on the permitted days and hours, within the validity dates. The units they serve see their attendance."
      />
      <form id="staff-form" onSubmit={submit} noValidate className="grid max-w-4xl gap-5">
        {serverError && (
          <Notice tone="danger" title="Not saved">
            {serverError}
          </Notice>
        )}
        <Card>
          <CardHeader title="Who" />
          <fieldset className="mb-4">
            <legend className="mb-1.5 text-[13px] font-medium text-ink-2">Kind</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {STAFF_KIND_ORDER.map((c) => {
                const on = kind === c;
                return (
                  <label
                    key={c}
                    className={cx(
                      'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors focus-within:ring-2 focus-within:ring-forest-200',
                      on ? 'border-forest-600 bg-forest-50' : 'border-line-strong bg-white hover:bg-canvas',
                    )}
                  >
                    <input type="radio" name="kind" value={c} checked={on} onChange={() => setForm((f) => ({ ...f, category: c }))} className="mt-1 accent-[var(--color-forest-700)]" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{STAFF_KIND[c].label}</span>
                      <span className="block text-xs text-ink-3">{STAFF_KIND[c].examples}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Full name" required value={form.fullName} onChange={upd('fullName')} error={errors.fullName} />
            <Input label="Role or service" required value={form.purpose} onChange={upd('purpose')} error={errors.purpose} placeholder={`e.g. ${STAFF_KIND[kind].examples.split(',')[0]}`} />
            <Select
              label="Agency or company"
              required
              value={form.companyId}
              onChange={upd('companyId')}
              error={errors.companyId}
              placeholder="Select"
              options={activeCompanies.map((c) => ({ value: String(c.id), label: c.name }))}
              hint="Independent daily help: choose “Independent”."
            />
            <Input label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={upd('phone')} error={errors.phone} placeholder="Optional" />
          </div>
        </Card>

        <Card>
          <CardHeader title="Where and for whom" />
          <div className="grid gap-4 sm:grid-cols-2">
            {sites.length > 1 ? (
              <Select
                label="Site"
                required
                value={form.locationId}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next !== form.locationId && units.length) {
                    changeUnits([]);
                    setSiteNotice(true);
                  }
                  setForm((f) => ({ ...f, locationId: next, sponsorUserId: '' }));
                }}
                error={errors.locationId}
                options={sites.map((l) => ({ value: String(l.id), label: l.name }))}
              />
            ) : (
              <Input label="Site" value={sites[0]?.name ?? ''} disabled />
            )}
            <div className="hidden sm:block" />
            <div className="sm:col-span-2">
              {siteNotice && (
                <Notice tone="info" className="mb-3">
                  The units served were cleared: they must be at {siteName ?? 'the new site'}.
                </Notice>
              )}
              <UnitsServedPicker
                locationId={Number(form.locationId) || null}
                value={units}
                onChange={changeUnits}
                error={errors.unitIds}
                hint={kind === 'SERVICE' ? 'The homes or offices they work in. Their hosts see the attendance and are told of entries and exits.' : 'Optional. Leave empty for work done for the site office.'}
              />
            </div>
            <Input
              label="Sponsored by"
              required
              value={form.sponsoringDepartment}
              onChange={(e) => {
                setSponsorAuto(false);
                upd('sponsoringDepartment')(e);
              }}
              error={errors.sponsoringDepartment}
              hint="The units or team responsible for this person. Filled in from the units served."
            />
            <Select
              label="Contact account"
              value={form.sponsorUserId}
              onChange={upd('sponsorUserId')}
              placeholder="None"
              options={sponsorOptions}
              hint="Optional: a host of a unit served, or someone at the site office, to contact about them."
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Days and hours" subtitle="Entry is allowed only on these days and hours, between the validity dates." />
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="flex min-w-0 flex-col gap-1.5 sm:col-span-2" aria-describedby={errors.allowedDays ? daysErrorId : undefined}>
              <legend className="mb-1.5 text-[13px] font-medium text-ink-2">
                Permitted days<span className="ml-0.5 text-bad" aria-hidden>*</span>
              </legend>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((d, i) => {
                  const on = form.allowedDays[i] === '1';
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      data-invalid={i === 0 && errors.allowedDays ? 'true' : undefined}
                      onClick={() => toggleDay(i)}
                      className={cx(
                        'h-10 min-w-[46px] rounded-lg border px-2.5 text-sm font-medium transition-colors',
                        on ? 'border-forest-700 bg-forest-800 text-white' : 'border-line-strong bg-white text-ink-2 hover:bg-canvas',
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, allowedDays: '1111100' }))}>
                  Mon–Fri
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, allowedDays: '1111110' }))}>
                  Mon–Sat
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, allowedDays: '1111111' }))}>
                  Every day
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, allowedDays: '1111111', windowStart: '00:00', windowEnd: '23:59' }))}>
                  Any time
                </Button>
              </div>
              {errors.allowedDays && (
                <p id={daysErrorId} className="text-xs text-bad" role="alert">
                  {errors.allowedDays}
                </p>
              )}
            </fieldset>
            <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:max-w-md">
              <Input label="From" type="time" value={form.windowStart} onChange={upd('windowStart')} />
              <Input label="Until" type="time" value={form.windowEnd} onChange={upd('windowEnd')} error={errors.windowEnd} />
            </div>
            <Input label="Valid from" type="date" required value={form.validFrom} onChange={upd('validFrom')} error={errors.validFrom} />
            <Input label="Valid until" type="date" required value={form.validUntil} min={form.validFrom} onChange={upd('validUntil')} error={errors.validUntil} />
            <Textarea label="Notes" containerClassName="sm:col-span-2" value={form.notes} onChange={upd('notes')} placeholder="Optional" />
          </div>
        </Card>

        {editId && (
          <Card>
            <CardHeader title="Access status" subtitle="Inactive or cancelled records are refused at the gate. A cancelled record cannot be made active again." />
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Status"
                value={form.status}
                onChange={upd('status')}
                disabled={initial?.form.status === 'CANCELLED'}
                options={[
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'INACTIVE', label: 'Inactive (paused)' },
                  { value: 'CANCELLED', label: 'Cancelled (permanent)' },
                ]}
              />
              {statusChanged && <Input label="Reason for the change" required value={form.statusReason} onChange={upd('statusReason')} error={errors.statusReason} />}
            </div>
          </Card>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button size="lg" onClick={goBack}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={save.isPending}>
            {editId ? 'Save changes' : 'Register'}
          </Button>
        </div>
      </form>
    </>
  );
}
