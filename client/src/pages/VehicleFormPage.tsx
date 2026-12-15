import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { personTypeLabel, staffCategoryLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row, UnitLookup } from '../lib/types';
import { VEHICLE_AUTH_INFO, VEHICLE_AUTH_STATUSES, VEHICLE_OWNER_TYPES, type VehicleOwnerType } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, Card, Checkbox, ErrorState, Field, Input, Notice, PageHeader, Select, Spinner, Textarea } from '../components/ui';
import { LookupPicker } from '../components/ops/LookupPicker';
import { fieldErrors } from '../components/ops/common';
import { UnitPicker } from '../components/UnitPicker';
import { useUnitDetail } from '../components/people/unitSummary';
import { vehicleOwnerTypeLabel } from '../components/people/peopleText';

type PickedUnit = Pick<UnitLookup, 'id' | 'code'> & Partial<UnitLookup>;

/** Owner types whose vehicles belong to a unit (a resident's or employee's car, or one kept at a unit by someone else). */
const UNIT_OWNER_TYPES: VehicleOwnerType[] = ['PERSONNEL', 'OTHER'];
/** Owner types that can hold a parking slot (not visitors or deliveries, which are recorded at the gate). */
const SLOT_OWNER_TYPES: VehicleOwnerType[] = ['PERSONNEL', 'CONTRACTOR', 'ESTABLISHMENT', 'OTHER'];

const OWNER_HINT: Record<VehicleOwnerType, string> = {
  PERSONNEL: 'A resident’s, employee’s or site staff member’s vehicle',
  VISITOR: 'Usually added at the gate when a visitor arrives by vehicle',
  CONTRACTOR: 'A daily help’s, vendor’s or contractor’s vehicle',
  DELIVERY: 'Usually added at the gate with a delivery',
  ESTABLISHMENT: 'A vehicle of the site or the management company',
  OTHER: 'Any other owner; give the name below',
};

/**
 * Move focus to the first field, in screen order, that has an error, and bring it to the middle of the
 * screen so its label and message are visible (on a phone the form is much taller than the screen).
 */
function focusFirstError(form: HTMLFormElement | null, errs: Record<string, string>) {
  window.setTimeout(() => {
    const wrapper = Array.from(form?.querySelectorAll<HTMLElement>('[data-field]') ?? []).find((el) => errs[el.dataset.field ?? '']);
    const target = wrapper?.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)');
    if (!wrapper || !target) return;
    target.focus({ preventScroll: true });
    wrapper.scrollIntoView({ block: 'center' });
  }, 0);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function VehicleFormPage() {
  const params = useParams();
  const [search] = useSearchParams();
  const editId = params.id ? Number(params.id) : null;
  const navigate = useNavigate();
  const goBack = useGoBack(editId ? paths.vehicle(editId) : paths.vehicles);
  const { me } = useAuth();
  const { locations, locationId } = useLocationScope();
  const sites = useMemo(() => locations.filter((l) => l.kind !== 'HQ'), [locations]);
  const categories = me?.options.vehicleCategories ?? [];
  const existing = useQuery({ queryKey: ['vehicles', 'detail', editId], queryFn: () => api.get<Row>(`/vehicles/${editId}`), enabled: !!editId });
  const presetUnitId = !editId ? Number(search.get('unitId')) || null : null;
  const [form, setForm] = useState({
    registration: '',
    category: categories[0]?.code ?? 'CAR',
    makeModel: '',
    colour: '',
    ownerType: 'PERSONNEL' as VehicleOwnerType,
    ownerName: '',
    // Vehicles are registered at a site, never at the management office.
    locationId: String(sites.find((l) => l.id === locationId)?.id ?? sites[0]?.id ?? ''),
    authorizationStatus: 'PENDING',
    authorizedUntil: '',
    authorizedLocationIds: [] as number[],
    parkingSlot: '',
    notes: '',
    reason: '',
  });
  const [person, setPerson] = useState<Row | null>(null);
  const [contractor, setContractor] = useState<Row | null>(null);
  const [unit, setUnit] = useState<PickedUnit | null>(() => (presetUnitId ? { id: presetUnitId, code: search.get('unitCode') || `Unit ${presetUnitId}` } : null));
  // When the unit is filled in from the owner's record (or a link), its site becomes the vehicle's site.
  const [followUnitSite, setFollowUnitSite] = useState(!!presetUnitId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const showErrors = (errs: Record<string, string>) => {
    setErrors(errs);
    focusFirstError(formRef.current, errs);
  };
  const unitDetail = useUnitDetail(unit?.id ?? null);

  useEffect(() => {
    const v = existing.data;
    if (!v) return;
    setForm({
      registration: v.registration,
      category: v.category,
      makeModel: v.makeModel ?? '',
      colour: v.colour ?? '',
      ownerType: v.ownerType,
      ownerName: v.ownerName ?? '',
      locationId: String(v.locationId),
      authorizationStatus: v.authorizationStatus,
      authorizedUntil: v.authorizedUntil ?? '',
      authorizedLocationIds: (v.authorizedLocations as Row[]).map((l) => l.id).filter((x) => x !== v.locationId),
      parkingSlot: v.parkingSlot ?? '',
      notes: v.notes ?? '',
      reason: '',
    });
    if (v.personnelId) setPerson({ id: v.personnelId, name: v.ownerDisplay });
    if (v.contractorId) setContractor({ id: v.contractorId, name: v.ownerDisplay });
    setUnit(v.unitId && v.unitCode ? { id: v.unitId, code: v.unitCode } : null);
  }, [existing.data]);

  // Fill in the occupant and site of a unit known only by id and code.
  useEffect(() => {
    const u = unitDetail.data;
    if (!u) return;
    setUnit((cur) =>
      cur && cur.id === u.id && (cur.occupantName === undefined || cur.locationId === undefined)
        ? { ...cur, code: u.code, occupantName: u.occupantName, unitType: u.unitType, block: u.block, locationId: u.locationId }
        : cur,
    );
    if (followUnitSite && sites.some((s) => s.id === u.locationId)) {
      setForm((f) =>
        f.locationId === String(u.locationId) ? f : { ...f, locationId: String(u.locationId), authorizedLocationIds: f.authorizedLocationIds.filter((x) => x !== u.locationId) },
      );
      setFollowUnitSite(false);
    }
  }, [unitDetail.data, followUnitSite, sites]);

  const save = useAction((body: Record<string, unknown>) => (editId ? api.patch<Row>(`/vehicles/${editId}`, body) : api.post<Row>('/vehicles', body)), {
    success: editId ? 'Vehicle updated' : 'Vehicle registered',
    invalidate: [['vehicles'], ['units']],
    onSuccess: (r) => navigate(paths.vehicle(r.id)),
    onError: (e) => {
      const fields = fieldErrors(e);
      // The owner picker shows errors about the chosen person or staff record.
      if (fields.personnelId || fields.contractorId) fields.owner = fields.personnelId || fields.contractorId;
      if (Object.keys(fields).length) showErrors(fields);
      else if (e instanceof ApiError && e.code === 'DUPLICATE_VEHICLE') showErrors({ registration: e.message });
      else if (e instanceof ApiError && /\bunit\b/i.test(e.message)) showErrors({ unitId: e.message });
      else if (e instanceof ApiError && /owns the vehicle/i.test(e.message)) showErrors({ owner: e.message });
    },
  });

  if (editId && existing.isLoading) return <Spinner />;
  if (editId && existing.isError) return <ErrorState error={existing.error} onRetry={() => existing.refetch()} />;

  const ownerType = form.ownerType;
  const showUnit = UNIT_OWNER_TYPES.includes(ownerType) && (!!me?.permissions.includes('units.view') || !!unit);
  const showSlot = SLOT_OWNER_TYPES.includes(ownerType);
  const site = sites.find((l) => String(l.id) === form.locationId) ?? locations.find((l) => String(l.id) === form.locationId);
  const otherSites = sites.filter((l) => String(l.id) !== form.locationId);
  const unitSlots = (unit && unitDetail.data?.id === unit.id ? (unitDetail.data.parkingSlots ?? '') : '')
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const authChanged = !!editId && existing.data && existing.data.authorizationStatus !== form.authorizationStatus;

  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: '' }));
  };
  const pickPerson = (r: Row | null) => {
    setPerson(r);
    setErrors((x) => ({ ...x, owner: '' }));
    // A resident's or employee's vehicle belongs to their unit.
    if (r?.unitId && r.unitCode && (!unit || unit.id !== r.unitId)) {
      setUnit({ id: r.unitId, code: r.unitCode });
      setFollowUnitSite(true);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!editId && form.registration.replace(/[^A-Za-z0-9]/g, '').length < 4) errs.registration = 'Enter the full registration number';
    if (ownerType === 'PERSONNEL' && !person) errs.owner = 'Choose the resident, employee or site staff member';
    if (ownerType === 'CONTRACTOR' && !contractor) errs.owner = 'Choose the staff or vendor record';
    if (!form.locationId) errs.locationId = 'Choose the site';
    if (authChanged && form.reason.trim().length < 3) errs.reason = 'Give a reason for the authorization change';
    if (Object.keys(errs).length) {
      showErrors(errs);
      return;
    }
    setErrors({});
    const body: Record<string, unknown> = {
      category: form.category,
      makeModel: form.makeModel.trim() || null,
      colour: form.colour.trim() || null,
      ownerType,
      personnelId: ownerType === 'PERSONNEL' ? person?.id : null,
      contractorId: ownerType === 'CONTRACTOR' ? contractor?.id : null,
      ownerName: ['PERSONNEL', 'CONTRACTOR'].includes(ownerType) ? null : form.ownerName.trim() || null,
      locationId: Number(form.locationId),
      unitId: UNIT_OWNER_TYPES.includes(ownerType) ? (unit?.id ?? null) : null,
      parkingSlot: showSlot ? form.parkingSlot.trim() || null : null,
      authorizationStatus: form.authorizationStatus,
      authorizedUntil: form.authorizedUntil || null,
      notes: form.notes.trim() || null,
    };
    // The server replaces the whole list and refuses sites outside the editor's administration, so an
    // unchanged list is not sent on edit (a vehicle may also be authorized at a site this account does not run).
    const authorizedIds = form.authorizedLocationIds.filter((id) => id !== Number(form.locationId));
    const before = existing.data ? (existing.data.authorizedLocations as Row[]).map((l) => l.id as number).filter((x) => x !== existing.data?.locationId) : null;
    const authorizedChanged = !before || before.length !== authorizedIds.length || before.some((id) => !authorizedIds.includes(id));
    if (!editId || authorizedChanged) body.authorizedLocationIds = authorizedIds;
    if (editId) body.reason = form.reason.trim() || null;
    else body.registration = form.registration.trim();
    save.mutate(body);
  };

  return (
    <>
      <PageHeader
        back={{ to: editId ? paths.vehicle(editId) : paths.vehicles, label: editId ? 'Back to vehicle' : 'Vehicles' }}
        eyebrow="Vehicles & deliveries"
        title={editId ? `Edit ${existing.data?.registration ?? 'vehicle'}` : 'Register vehicle'}
        subtitle="Residents’ and employees’ vehicles belong to their unit and can have a parking slot. Use fictional registration numbers in this demonstration."
      />
      <form ref={formRef} onSubmit={submit} noValidate>
        <Card className="max-w-3xl">
          <div className="grid gap-6">
            <Section title="Vehicle">
              <div data-field="registration">
                <Input
                  label="Registration number"
                  required
                  autoComplete="off"
                  value={form.registration}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, registration: e.target.value.toUpperCase() }));
                    if (errors.registration) setErrors((x) => ({ ...x, registration: '' }));
                  }}
                  disabled={!!editId}
                  error={errors.registration}
                  hint={editId ? 'The registration number cannot be changed' : 'e.g. DM 21 AX 4821'}
                  className="font-mono tracking-wide"
                />
              </div>
              <Select label="Category" required value={form.category} onChange={upd('category')} options={categories.map((c) => ({ value: c.code, label: c.label }))} />
              <Input label="Make / model" value={form.makeModel} onChange={upd('makeModel')} placeholder="e.g. Hatchback" />
              <Input label="Colour" value={form.colour} onChange={upd('colour')} />
            </Section>

            <Section title="Owner and unit">
              <Select
                label="Owner type"
                required
                value={ownerType}
                onChange={(e) => {
                  setForm((f) => ({ ...f, ownerType: e.target.value as VehicleOwnerType }));
                  setErrors((x) => ({ ...x, owner: '' }));
                }}
                hint={OWNER_HINT[ownerType]}
                options={VEHICLE_OWNER_TYPES.map((o) => ({ value: o, label: vehicleOwnerTypeLabel(o) }))}
              />
              <div data-field="owner">
                {ownerType === 'PERSONNEL' ? (
                  <LookupPicker
                    label="Resident, employee or site staff"
                    required
                    endpoint="/lookups/personnel"
                    value={person}
                    onChange={pickPerson}
                    error={errors.owner}
                    placeholder="Name, member ID or unit"
                    render={(r) => ({
                      title: r.name,
                      subtitle: [r.memberCode, r.unitCode ?? r.department, r.personType ? personTypeLabel(r.personType) : null].filter(Boolean).join(' · '),
                    })}
                  />
                ) : ownerType === 'CONTRACTOR' ? (
                  <LookupPicker
                    label="Staff member or vendor"
                    required
                    endpoint="/lookups/contractors"
                    value={contractor}
                    onChange={(r) => {
                      setContractor(r);
                      setErrors((x) => ({ ...x, owner: '' }));
                    }}
                    error={errors.owner}
                    placeholder="Name or staff reference"
                    render={(r) => ({ title: r.name, subtitle: [r.reference, r.company, r.category ? staffCategoryLabel(r.category) : null].filter(Boolean).join(' · ') })}
                  />
                ) : (
                  <Input
                    label={ownerType === 'ESTABLISHMENT' ? 'Owner (site or company)' : 'Owner name'}
                    value={form.ownerName}
                    onChange={upd('ownerName')}
                    placeholder={ownerType === 'ESTABLISHMENT' ? 'e.g. Site office' : undefined}
                  />
                )}
              </div>
              <div data-field="locationId">
                {sites.length === 1 && String(sites[0].id) === form.locationId ? (
                  <Field label="Site">
                    <div className="flex min-h-10 items-center rounded-lg border border-line bg-canvas px-3 text-sm text-ink">{sites[0].name}</div>
                  </Field>
                ) : (
                  <Select
                    label="Site"
                    required
                    value={form.locationId}
                    onChange={(e) => {
                      upd('locationId')(e);
                      setFollowUnitSite(false);
                      if (unit && String(unit.locationId ?? '') !== e.target.value) setUnit(null);
                    }}
                    error={errors.locationId}
                    placeholder={form.locationId ? undefined : 'Choose a site'}
                    hint="Where the vehicle is registered"
                    options={sites.map((l) => ({ value: l.id, label: l.name }))}
                  />
                )}
              </div>
              {showUnit && (
                <div data-field="unitId">
                  <UnitPicker
                    label="Unit"
                    placeholder="Unit code or occupant"
                    locationId={Number(form.locationId) || null}
                    value={unit}
                    onChange={(u) => {
                      setUnit(u);
                      setFollowUnitSite(false);
                      if (errors.unitId) setErrors((x) => ({ ...x, unitId: '' }));
                    }}
                    error={errors.unitId}
                    hint={
                      ownerType === 'PERSONNEL'
                        ? 'Filled in from the owner’s record; change it if the vehicle is kept at another unit'
                        : `A unit at ${site?.name ?? 'the site'}, if the vehicle belongs to one`
                    }
                  />
                </div>
              )}
              {showSlot && (
                <Input
                  label="Parking slot"
                  value={form.parkingSlot}
                  onChange={upd('parkingSlot')}
                  list={unitSlots.length ? 'vehicle-unit-slots' : undefined}
                  className="font-mono"
                  placeholder="e.g. B1-059"
                  hint={unitSlots.length ? `Slots of ${unit?.code}: ${unitSlots.join(', ')}` : 'Leave blank if none is assigned'}
                />
              )}
              <datalist id="vehicle-unit-slots">
                {unitSlots.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </Section>

            <Section title="Authorization">
              <Select
                label="Authorization status"
                required
                value={form.authorizationStatus}
                onChange={upd('authorizationStatus')}
                options={VEHICLE_AUTH_STATUSES.map((s) => ({ value: s, label: VEHICLE_AUTH_INFO[s].label }))}
              />
              <Input label="Authorized until" type="date" value={form.authorizedUntil} onChange={upd('authorizedUntil')} hint="Leave blank for no end date" />
              {otherSites.length > 0 && (
                <Field label="Also authorized at" hint="Its own site is always included." className="sm:col-span-2">
                  <div className="grid grid-cols-1 gap-2 rounded-lg border border-line p-3 sm:grid-cols-2">
                    {otherSites.length === 0 ? (
                      <span className="text-xs text-ink-3 sm:col-span-2">No other sites are within your administration.</span>
                    ) : (
                      otherSites.map((l) => (
                        <Checkbox
                          key={l.id}
                          label={l.name}
                          checked={form.authorizedLocationIds.includes(l.id)}
                          onChange={(v) =>
                            setForm((f) => ({ ...f, authorizedLocationIds: v ? [...f.authorizedLocationIds, l.id] : f.authorizedLocationIds.filter((x) => x !== l.id) }))
                          }
                        />
                      ))
                    )}
                  </div>
                </Field>
              )}
              <Textarea label="Notes" containerClassName="sm:col-span-2" value={form.notes} onChange={upd('notes')} />
              {authChanged && (
                <div data-field="reason" className="sm:col-span-2">
                  <Textarea
                    label="Reason for the authorization change"
                    required
                    value={form.reason}
                    onChange={upd('reason')}
                    error={errors.reason}
                    hint="Recorded in the audit trail"
                  />
                </div>
              )}
            </Section>
          </div>
          {form.authorizationStatus === 'BLOCKED' && (
            <Notice tone="warning" className="mt-5">
              The gate refuses a blocked vehicle at verification. Nothing opens or closes automatically; guards follow the site’s procedure.
            </Notice>
          )}
          <div className="mt-6 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
            <Button onClick={goBack}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {editId ? 'Save changes' : 'Register vehicle'}
            </Button>
          </div>
        </Card>
      </form>
    </>
  );
}
