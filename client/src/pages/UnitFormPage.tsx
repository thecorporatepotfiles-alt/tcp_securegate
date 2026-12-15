import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Save } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { useLocationScope } from '../lib/location';
import { useUnsavedChangesGuard } from '../lib/browserRouting';
import { shortSiteName, siteKindLabel, unitLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { UnitBlock } from '../lib/types';
import { UNIT_STATUSES, UNIT_STATUS_INFO, UNIT_TYPES, UNIT_TYPE_LABEL, type UnitStatus, type UnitType } from '../../../shared/constants';
import { useToast } from '../components/toast';
import { Button, Card, CardHeader, EmptyState, ErrorState, Input, Modal, Notice, PageHeader, Select, Spinner, Textarea, cx } from '../components/ui';
import type { UnitInput, UnitView } from '../components/units/unitTypes';
import { UNIT_CODE_PATTERN, suggestUnitCode } from '../components/units/unitCode';
import { apiFieldErrors } from '../components/home/homeFormat';

interface FormState {
  locationId: string;
  block: string;
  floor: string;
  number: string;
  code: string;
  unitType: UnitType;
  occupantName: string;
  status: UnitStatus;
  parkingSlots: string;
  notes: string;
}

const TYPE_HINT: Record<UnitType, string> = { FLAT: 'Apartment', VILLA: 'Independent house', OFFICE: 'Tenant company', SHOP: 'Retail unit' };

function fromUnit(u: UnitView): FormState {
  return {
    locationId: String(u.locationId),
    block: u.block,
    floor: u.floor == null ? '' : String(u.floor),
    number: u.number,
    code: u.code,
    unitType: u.unitType,
    occupantName: u.occupantName ?? '',
    status: u.status,
    parkingSlots: u.parkingSlots ?? '',
    notes: u.notes ?? '',
  };
}

/**
 * Add or edit a unit (site managers and the management office: units.manage). Routes: /units/new
 * (optionally ?locationId=) and /units/:id/edit. A unit stays at its site once created, because its
 * people, app accounts and history are linked to it.
 */
export default function UnitFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const unitQ = useQuery({ queryKey: ['units', 'detail', Number(id)], queryFn: () => api.get<UnitView>(`/units/${id}`), enabled: editing, retry: false });

  if (editing && unitQ.isLoading) return <Spinner />;
  if (editing && (unitQ.isError || !unitQ.data)) {
    return unitQ.error instanceof ApiError && unitQ.error.status === 404 ? (
      <>
        <PageHeader back={{ to: paths.units, label: 'Units' }} title="Unit not found" />
        <Card>
          <EmptyState icon={<Building2 className="size-6" />} title="This unit does not exist or is not at your sites" />
        </Card>
      </>
    ) : (
      <ErrorState error={unitQ.error} onRetry={() => unitQ.refetch()} />
    );
  }
  return <UnitForm key={id ?? 'new'} unit={unitQ.data ?? null} />;
}

function UnitForm({ unit }: { unit: UnitView | null }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [sp] = useSearchParams();
  const { locations, locationId } = useLocationScope();
  const sites = locations.filter((l) => l.kind !== 'HQ');
  // A new unit goes to the site asked for, else the selected site, else the first real site (never the management office).
  const defaultSite = useMemo(() => {
    const wanted = [Number(sp.get('locationId')), locationId].find((x) => x && sites.some((s) => s.id === x));
    return String(wanted ?? sites[0]?.id ?? '');
  }, [sp, locationId, sites]);

  const initial = useMemo<FormState>(
    () =>
      unit
        ? fromUnit(unit)
        : { locationId: defaultSite, block: '', floor: '', number: '', code: '', unitType: 'FLAT', occupantName: '', status: 'OCCUPIED', parkingSlots: '', notes: '' },
    // The initial values are fixed when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [unit],
  );
  const [form, setForm] = useState<FormState>(initial);
  const [codeTouched, setCodeTouched] = useState(!!unit);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Where to go once saved. Navigating from the effect below lets the unsaved-changes guard see the saved state first. */
  const [savedTo, setSavedTo] = useState<{ path: string; replace: boolean } | null>(null);
  const blocksListId = useId();

  const dirty = !savedTo && (Object.keys(initial) as (keyof FormState)[]).some((k) => String(form[k]).trim() !== String(initial[k]).trim());
  const leave = useUnsavedChangesGuard(dirty);
  useEffect(() => {
    if (savedTo) navigate(savedTo.path, { replace: savedTo.replace });
  }, [savedTo, navigate]);

  // New units: keep the site valid once the session's sites are known.
  useEffect(() => {
    if (!unit && !form.locationId && defaultSite) setForm((f) => ({ ...f, locationId: defaultSite }));
  }, [unit, form.locationId, defaultSite]);

  const siteId = Number(form.locationId) || null;
  const blocks = useQuery({
    queryKey: ['units', 'blocks', siteId],
    queryFn: () => api.get<UnitBlock[]>('/units/blocks', { locationId: siteId ?? undefined }),
    enabled: !!siteId,
    staleTime: 300_000,
  });
  const blockNames = (blocks.data ?? []).filter((b) => b.locationId == null || b.locationId === siteId).map((b) => b.block);
  const site = sites.find((s) => s.id === siteId) ?? locations.find((l) => l.id === siteId);

  const update = (patch: Partial<FormState>) =>
    setForm((f) => {
      const next = { ...f, ...patch };
      if (!codeTouched && ('block' in patch || 'number' in patch)) next.code = suggestUnitCode(next.block, next.number);
      return next;
    });

  const validate = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    if (!form.locationId) errs.locationId = 'Select the site';
    if (!form.block.trim()) errs.block = 'Enter the block, tower or building';
    if (!form.number.trim()) errs.number = 'Enter the unit number';
    if (!form.code.trim()) errs.code = 'Enter the unit code';
    else if (!UNIT_CODE_PATTERN.test(form.code.trim())) errs.code = 'Letters, digits, spaces, - and / only';
    if (form.floor.trim() && (!/^-?\d+$/.test(form.floor.trim()) || Number(form.floor) < -5 || Number(form.floor) > 300)) errs.floor = 'A whole number from -5 to 300';
    return errs;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.getElementById(`unit-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    const body: UnitInput = {
      block: form.block.trim(),
      floor: form.floor.trim() ? Number(form.floor) : null,
      number: form.number.trim(),
      code: form.code.trim().toUpperCase(),
      unitType: form.unitType,
      occupantName: form.occupantName.trim() || null,
      status: form.status,
      parkingSlots: form.parkingSlots.trim() || null,
      notes: form.notes.trim() || null,
    };
    setSaving(true);
    try {
      const result = unit ? await api.patch<UnitView>(`/units/${unit.id}`, body) : await api.post<UnitView>('/units', { ...body, locationId: Number(form.locationId) });
      qc.setQueryData(['units', 'detail', result.id], result);
      qc.invalidateQueries({ queryKey: ['units', 'list'] });
      qc.invalidateQueries({ queryKey: ['units', 'blocks'] });
      qc.invalidateQueries({ queryKey: ['units', 'occupied'] });
      qc.invalidateQueries({ queryKey: ['lookup', 'units'] });
      qc.invalidateQueries({ queryKey: ['me', 'home'] });
      toast.success(unit ? `${result.code} updated` : `${unitLabel(result.code, result.occupantName)} added`);
      setSavedTo({ path: paths.unit(result.id), replace: !unit });
    } catch (err) {
      const fe = apiFieldErrors(err);
      if (err instanceof ApiError && err.code === 'DUPLICATE_UNIT_CODE') fe.code = err.message;
      setErrors(fe);
      if (!Object.keys(fe).length) setServerError(err instanceof ApiError ? err.message : 'The unit could not be saved. Try again.');
      else document.getElementById(`unit-${Object.keys(fe)[0]}`)?.focus();
    } finally {
      setSaving(false);
    }
  };

  const back = unit ? { to: paths.unit(unit.id), label: `Back to ${unit.code}` } : { to: paths.units, label: 'Units' };
  const workplace = form.unitType === 'OFFICE' || form.unitType === 'SHOP';

  if (!unit && sites.length === 0) {
    return (
      <>
        <PageHeader back={back} title="Add unit" />
        <Card>
          <EmptyState icon={<Building2 className="size-6" />} title="No site to add units to" description="Units belong to a site. Your account is not assigned to a site with units." />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={unit ? `${unit.locationName}` : 'Residents & units'}
        title={unit ? `Edit ${unitLabel(unit.code, unit.occupantName)}` : 'Add unit'}
        subtitle={unit ? 'Changes are recorded in the audit trail.' : 'A flat, villa, office or shop at one of your sites. People, app accounts and vehicles are linked to it afterwards.'}
      />
      <form onSubmit={submit} noValidate className="grid max-w-3xl gap-5">
        {serverError && (
          <Notice tone="danger" title="Not saved">
            {serverError}
          </Notice>
        )}
        <Card>
          <CardHeader title="Where it is" />
          <div className="grid gap-4 sm:grid-cols-2">
            {unit ? (
              <Input label="Site" readOnly value={shortSiteName(unit.locationName)} hint={`${siteKindLabel('LOCATION', unit.siteType)} · a unit stays at its site`} />
            ) : sites.length === 1 ? (
              <Input id="unit-locationId" label="Site" readOnly value={shortSiteName(sites[0].name)} hint={`${siteKindLabel(sites[0].kind, sites[0].siteType)} · the site your account manages`} />
            ) : (
              <Select
                id="unit-locationId"
                label="Site"
                required
                value={form.locationId}
                onChange={(e) => update({ locationId: e.target.value })}
                error={errors.locationId}
                options={sites.map((s) => ({ value: s.id, label: `${shortSiteName(s.name)} · ${siteKindLabel(s.kind, s.siteType)}` }))}
              />
            )}
            <div>
              <Input
                id="unit-block"
                label="Block / tower / building"
                required
                maxLength={60}
                list={blocksListId}
                autoComplete="off"
                value={form.block}
                onChange={(e) => update({ block: e.target.value })}
                error={errors.block}
                placeholder="e.g. Tower A"
                hint={blockNames.length ? `At ${site ? shortSiteName(site.name) : 'this site'}: ${blockNames.join(', ')}` : undefined}
              />
              <datalist id={blocksListId}>
                {blockNames.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
          </div>
          <fieldset className="mt-4">
            <legend className="mb-1.5 text-[13px] font-medium text-ink-2">
              Type<span className="ml-0.5 text-bad" aria-hidden>*</span>
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {UNIT_TYPES.map((t) => (
                <label
                  key={t}
                  className={cx(
                    'flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold-500',
                    form.unitType === t ? 'border-forest-600 bg-forest-50' : 'border-line-strong bg-white hover:bg-canvas',
                  )}
                >
                  <input type="radio" name="unitType" value={t} checked={form.unitType === t} onChange={() => update({ unitType: t })} className="sr-only" />
                  <span className="font-medium text-ink">{UNIT_TYPE_LABEL[t]}</span>
                  <span className="text-xs text-ink-3">{TYPE_HINT[t]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Input id="unit-floor" label="Floor" inputMode="numeric" maxLength={4} value={form.floor} onChange={(e) => update({ floor: e.target.value })} error={errors.floor} hint={form.unitType === 'VILLA' ? 'Usually left empty' : 'Optional'} />
            <Input id="unit-number" label="Unit number" required maxLength={20} autoComplete="off" value={form.number} onChange={(e) => update({ number: e.target.value })} error={errors.number} placeholder="e.g. 1204" />
            <Input
              id="unit-code"
              label="Unit code"
              required
              maxLength={20}
              autoComplete="off"
              value={form.code}
              onChange={(e) => {
                setCodeTouched(true);
                setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }));
              }}
              error={errors.code}
              containerClassName="col-span-2 sm:col-span-1"
              className="font-semibold uppercase"
              hint={codeTouched ? 'Shown at the gate and on passes' : 'Suggested from the block and number'}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Occupancy" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              id="unit-occupantName"
              label={workplace ? 'Occupant (tenant company)' : 'Occupant (household)'}
              maxLength={120}
              value={form.occupantName}
              onChange={(e) => update({ occupantName: e.target.value })}
              error={errors.occupantName}
              placeholder={workplace ? 'e.g. Acme Analytics Pvt Ltd' : 'e.g. Mehta family'}
              hint="Shown with the unit code, e.g. at the gate."
            />
            <Select
              id="unit-status"
              label="Status"
              required
              value={form.status}
              onChange={(e) => update({ status: e.target.value as UnitStatus })}
              options={UNIT_STATUSES.map((s) => ({ value: s, label: UNIT_STATUS_INFO[s].label }))}
            />
            <Input
              id="unit-parkingSlots"
              label="Parking slots"
              maxLength={200}
              value={form.parkingSlots}
              onChange={(e) => update({ parkingSlots: e.target.value })}
              error={errors.parkingSlots}
              placeholder="e.g. B1-059, B1-060"
              containerClassName="sm:col-span-2"
            />
            <Textarea id="unit-notes" label="Notes" rows={2} maxLength={500} value={form.notes} onChange={(e) => update({ notes: e.target.value })} error={errors.notes} containerClassName="sm:col-span-2" placeholder="For the site office and the gate" />
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" loading={saving} icon={<Save className="size-4" />}>
            {unit ? 'Save changes' : 'Add unit'}
          </Button>
          <Button onClick={() => navigate(back.to)}>Cancel</Button>
          {form.code && (
            <span className="text-[13px] text-ink-3">
              Shown as <span className="font-semibold text-ink">{unitLabel(form.code.toUpperCase(), form.occupantName.trim() || null)}</span>
            </span>
          )}
        </div>
      </form>

      <Modal
        open={leave.blocked}
        onClose={leave.stay}
        size="sm"
        title="Discard unsaved changes?"
        footer={
          <>
            <Button data-autofocus onClick={leave.stay}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={leave.leave}>
              Discard changes
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">{unit ? `Your changes to ${unit.code} have not been saved.` : 'This unit has not been added yet.'}</p>
      </Modal>
    </>
  );
}
