import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { addDaysStr, todayLocal, unitLabel, zonedIso } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, UnitLookup } from '../lib/types';
import { useAction } from '../components/toast';
import { Button, Card, CardHeader, Checkbox, Input, Notice, PageHeader, Select, Textarea } from '../components/ui';
import { UnitPicker } from '../components/UnitPicker';
import { fieldErrors } from '../components/visitors/helpers';
import { defaultSiteId, siteHasUnits, sitesFirst } from '../components/visitors/visitText';
import { UNKNOWN_COURIER } from '../components/deliveries/deliveryText';

export default function DeliveryNewPage() {
  const navigate = useNavigate();
  const goBack = useGoBack(paths.deliveries);
  const { me } = useAuth();
  const { locations, locationId } = useLocationScope();
  const sites = useMemo(() => sitesFirst(locations), [locations]);
  const categories = me?.options.deliveryCategories ?? [];
  const today = todayLocal();
  const [unit, setUnit] = useState<UnitLookup | null>(null);
  const [form, setForm] = useState(() => ({
    locationId: String(defaultSiteId(locations, locationId, me?.user.primaryLocationId) ?? ''),
    category: categories.find((c) => c.code === 'PARCEL')?.code ?? categories[0]?.code ?? '',
    company: '',
    courierName: '',
    courierPhone: '',
    vehicleRegistration: '',
    recipientUserId: '',
    recipientName: '',
    recipientDepartment: '',
    description: '',
    itemCount: '1',
    expectedDate: '',
    expectedTime: '',
    requiresAuthorization: false,
    notes: '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const locId = Number(form.locationId) || undefined;
  const site = locations.find((l) => l.id === locId) ?? null;
  const usesUnits = siteHasUnits(site);
  const recipients = useQuery({
    queryKey: ['lookup', 'recipients', locId, unit?.id ?? null],
    queryFn: () => api.get<Row[]>('/lookups/recipients', { locationId: locId, unitId: unit?.id }),
    enabled: !!locId && (!usesUnits || !!unit),
    retry: false,
  });

  const save = useAction((body: Record<string, unknown>) => api.post<Row>('/deliveries', body), {
    success: (r) => `Expected delivery ${r.reference} registered`,
    invalidate: [['deliveries']],
    onSuccess: (r) => navigate(paths.delivery(r.id)),
    silentError: true,
    onError: (e) => {
      setErrors(fieldErrors(e));
      setServerError(e instanceof ApiError ? e.message : 'The delivery could not be registered. Try again.');
    },
  });

  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (!form.locationId) errs.locationId = 'Select a site';
    if (usesUnits && !unit) errs.recipientUnitId = 'Select the unit the delivery is for';
    if (!usesUnits && !form.recipientDepartment.trim()) errs.recipientDepartment = 'Required';
    if (!form.company.trim()) errs.company = 'Enter the shop, courier service or supplier';
    if (!form.description.trim()) errs.description = 'Say what is coming';
    const items = Number(form.itemCount);
    if (!Number.isInteger(items) || items < 0 || items > 10000) errs.itemCount = 'A whole number from 0 to 10,000';
    if (form.courierPhone && !/^[+0-9 ()-]{6,20}$/.test(form.courierPhone)) errs.courierPhone = 'Digits, spaces, +, - and brackets only';
    if (form.expectedTime && !form.expectedDate) errs.expectedDate = 'Choose the date';
    setErrors(errs);
    if (Object.keys(errs).length) {
      window.requestAnimationFrame(() => (document.querySelector('#delivery-form [aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    save.mutate({
      locationId: Number(form.locationId),
      recipientUnitId: usesUnits ? unit?.id : undefined,
      category: form.category,
      company: form.company.trim(),
      courierName: form.courierName.trim() || UNKNOWN_COURIER,
      courierPhone: form.courierPhone.trim() || null,
      vehicleRegistration: form.vehicleRegistration.trim() || null,
      recipientUserId: form.recipientUserId ? Number(form.recipientUserId) : null,
      recipientName: form.recipientName.trim() || null,
      recipientDepartment: form.recipientDepartment.trim() || null,
      description: form.description.trim(),
      itemCount: items,
      expectedAt: form.expectedDate ? zonedIso(form.expectedDate, form.expectedTime || '12:00') : null,
      requiresAuthorization: form.requiresAuthorization || undefined,
      notes: form.notes.trim() || null,
    });
  };

  return (
    <>
      <PageHeader
        back={{ to: paths.deliveries, label: 'Deliveries' }}
        title="Register an expected delivery"
        subtitle="Tell the gate about a delivery in advance so its arrival is recorded quickly. Deliveries that just turn up are registered at the gate."
      />
      <form id="delivery-form" onSubmit={submit} noValidate className="grid max-w-3xl gap-5">
        {serverError && (
          <Notice tone="danger" title="Not registered">
            {serverError}
          </Notice>
        )}
        <Card>
          <CardHeader title="For" />
          <div className="grid gap-4 sm:grid-cols-2">
            {sites.length > 1 ? (
              <Select
                label="Site"
                required
                value={form.locationId}
                onChange={(e) => {
                  setUnit(null);
                  setForm((f) => ({ ...f, locationId: e.target.value, recipientUserId: '' }));
                }}
                error={errors.locationId}
                options={sites.map((l) => ({ value: String(l.id), label: l.name }))}
              />
            ) : (
              <Input label="Site" value={sites[0]?.name ?? ''} disabled />
            )}
            {usesUnits ? (
              <UnitPicker
                label="Unit"
                required
                showHosts
                locationId={locId}
                placeholder="Unit or occupant, e.g. A-1204"
                value={unit}
                onChange={(u) => {
                  setUnit(u);
                  setForm((f) => ({ ...f, recipientUserId: '' }));
                  setErrors(({ recipientUnitId: _drop, ...rest }) => rest);
                }}
                error={errors.recipientUnitId}
              />
            ) : (
              <Input label="Team or department" required value={form.recipientDepartment} onChange={upd('recipientDepartment')} error={errors.recipientDepartment} placeholder="e.g. Facilities" />
            )}
            <Select
              label="Addressed to"
              value={form.recipientUserId}
              onChange={upd('recipientUserId')}
              disabled={usesUnits && !unit}
              placeholder={usesUnits ? (unit ? `Anyone at ${unit.code}` : 'Select the unit first') : recipients.isLoading ? 'Loading…' : 'Not an app user'}
              options={(recipients.data ?? []).map((r) => ({ value: String(r.id), label: `${r.name}${r.unitCode ? ` · ${r.unitCode}` : r.department ? ` · ${r.department}` : ''}` }))}
              hint={usesUnits ? 'Optional. Every host of the unit is told when it arrives.' : 'Optional. An app user can confirm receipt.'}
            />
            <Input
              label="Recipient name"
              value={form.recipientName}
              onChange={upd('recipientName')}
              placeholder={unit?.occupantName ?? 'Optional'}
              hint={unit ? `Leave blank for ${unitLabel(unit.code, unit.occupantName)}` : undefined}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Delivery" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Shop, courier service or supplier" required value={form.company} onChange={upd('company')} error={errors.company} placeholder="e.g. QuickKart" />
            <Select label="Category" required value={form.category} onChange={upd('category')} options={categories.map((c) => ({ value: c.code, label: c.label }))} />
            <Textarea label="What is coming" required containerClassName="sm:col-span-2" rows={2} value={form.description} onChange={upd('description')} error={errors.description} placeholder="e.g. One box, kitchen appliance" />
            <Input label="Number of items" type="number" inputMode="numeric" min={0} max={10000} required value={form.itemCount} onChange={upd('itemCount')} error={errors.itemCount} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Expected on" type="date" min={today} max={addDaysStr(today, 60)} value={form.expectedDate} onChange={upd('expectedDate')} error={errors.expectedDate} hint="Optional" />
              <Input label="Around" type="time" value={form.expectedTime} onChange={upd('expectedTime')} hint="Optional" />
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Courier" subtitle="Optional: fill in what you know in advance. The gate records the arrival time, not the courier’s name." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Courier name" maxLength={120} value={form.courierName} onChange={upd('courierName')} placeholder="Optional" hint="Shown as “Not known yet” if left blank." />
            <Input label="Courier phone" type="tel" inputMode="tel" value={form.courierPhone} onChange={upd('courierPhone')} error={errors.courierPhone} placeholder="Optional" />
            <Input
              label="Vehicle registration"
              value={form.vehicleRegistration}
              onChange={(e) => setForm((f) => ({ ...f, vehicleRegistration: e.target.value.toUpperCase() }))}
              placeholder="Optional"
              hint="Added to the vehicle register as pending if new."
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="On arrival" />
          <div className="grid gap-4">
            <Checkbox
              label="Ask the unit to decide when it arrives"
              hint="The unit’s hosts then choose: allow to the door, leave at the gate or decline. The site’s settings may already require this."
              checked={form.requiresAuthorization}
              onChange={(v) => setForm((f) => ({ ...f, requiresAuthorization: v }))}
            />
            <Textarea label="Notes" rows={2} value={form.notes} onChange={upd('notes')} placeholder="Optional" />
          </div>
          <p className="mt-4 text-xs text-ink-3">Allowing a delivery in records a decision only. It is not proof of inspection or acceptance; parcels are handled under the site’s own procedures.</p>
        </Card>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button size="lg" onClick={goBack}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={save.isPending}>
            Register delivery
          </Button>
        </div>
      </form>
    </>
  );
}
