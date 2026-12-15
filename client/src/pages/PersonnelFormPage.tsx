import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useLocationScope } from '../lib/location';
import type { PersonDetail, PersonRow, UnitLookup } from '../lib/types';
import { paths } from '../lib/paths';
import { EMPLOYEE_RELATIONSHIP, PERSON_TYPES, PERSON_TYPES_WITH_UNIT, PERSON_TYPE_LABEL, RESIDENT_RELATIONSHIPS, type PersonType } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, Card, Checkbox, ErrorState, Field, Input, PageHeader, Select, Spinner, Textarea } from '../components/ui';
import { UnitPicker } from '../components/UnitPicker';

// Minimal people form on the new people API (phase A). Phase B2 owns the full form.
type PickedUnit = Pick<UnitLookup, 'id' | 'code'> & Partial<UnitLookup>;

export default function PersonnelFormPage() {
  const params = useParams();
  const editId = params.id ? Number(params.id) : null;
  const navigate = useNavigate();
  const goBack = useGoBack(paths.people);
  const { locations, locationId } = useLocationScope();
  const existing = useQuery({ queryKey: ['personnel', 'detail', editId], queryFn: () => api.get<PersonDetail>(`/personnel/${editId}`), enabled: !!editId });
  const [unit, setUnit] = useState<PickedUnit | null>(null);
  const [form, setForm] = useState({
    memberCode: '',
    fullName: '',
    personType: 'RESIDENT' as PersonType,
    relationship: '',
    designation: '',
    department: '',
    // People belong to a site, never to the management office.
    locationId: String(locations.find((l) => l.id === locationId && l.kind !== 'HQ')?.id ?? locations.find((l) => l.kind !== 'HQ')?.id ?? ''),
    authorizedLocationIds: [] as number[],
    accessValidFrom: '',
    accessValidUntil: '',
    notes: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const p = existing.data;
    if (!p) return;
    setForm({
      memberCode: p.memberCode,
      fullName: p.fullName,
      personType: p.personType,
      relationship: p.relationship ?? '',
      designation: p.designation ?? '',
      department: p.department ?? '',
      locationId: String(p.locationId),
      authorizedLocationIds: (p.authorizedLocations ?? []).map((l) => l.id).filter((x) => x !== p.locationId),
      accessValidFrom: p.accessValidFrom ?? '',
      accessValidUntil: p.accessValidUntil ?? '',
      notes: p.notes ?? '',
    });
    setUnit(p.unitId && p.unitCode ? { id: p.unitId, code: p.unitCode, occupantName: p.unitOccupant } : null);
  }, [existing.data]);
  const needsUnit = PERSON_TYPES_WITH_UNIT.includes(form.personType);

  const save = useAction(
    (body: Record<string, unknown>) => (editId ? api.patch<PersonRow>(`/personnel/${editId}`, body) : api.post<PersonRow>('/personnel', body)),
    {
      success: editId ? 'Record updated' : 'Person added',
      invalidate: [['personnel']],
      onSuccess: (r) => navigate(paths.person(r.id)),
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'DUPLICATE_MEMBER_CODE') setErrors({ memberCode: e.message });
        const fields = (e as ApiError).details as { fields?: { path: string; message: string }[] } | undefined;
        if (fields?.fields) setErrors(Object.fromEntries(fields.fields.map((f) => [f.path, f.message])));
      },
    },
  );

  if (editId && existing.isLoading) return <Spinner />;
  if (editId && existing.isError) return <ErrorState error={existing.error} />;

  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!editId && !/^[A-Za-z0-9-/]{3,30}$/.test(form.memberCode)) errs.memberCode = 'Use 3–30 letters, digits, - or /';
    if (!form.fullName.trim()) errs.fullName = 'Required';
    if (!form.locationId) errs.locationId = 'Required';
    if (needsUnit && !unit) errs.unitId = `Choose the ${form.personType === 'EMPLOYEE' ? 'office or shop' : 'flat or villa'} at this site`;
    if (form.accessValidFrom && form.accessValidUntil && form.accessValidUntil < form.accessValidFrom) errs.accessValidUntil = 'Must be on or after valid from';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body: Record<string, unknown> = {
      fullName: form.fullName.trim(),
      personType: form.personType,
      unitId: needsUnit ? (unit?.id ?? null) : null,
      relationship: form.relationship.trim() || null,
      designation: form.designation || null,
      department: form.personType === 'RESIDENT' ? null : form.department || null,
      locationId: Number(form.locationId),
      authorizedLocationIds: form.authorizedLocationIds,
      accessValidFrom: form.accessValidFrom || null,
      accessValidUntil: form.accessValidUntil || null,
      notes: form.notes || null,
    };
    if (!editId) body.memberCode = form.memberCode.trim().toUpperCase();
    save.mutate(body);
  };

  return (
    <>
      <PageHeader
        back={{ to: editId ? paths.person(editId) : paths.people, label: editId ? 'Back to record' : 'People' }}
        title={editId ? 'Edit person' : 'Add a person'}
        subtitle="Use fictional data only in this demonstration environment."
      />
      <form onSubmit={submit} noValidate>
        <Card className="max-w-3xl">
          <div className="grid gap-5 sm:grid-cols-2">
            <Input label="Member ID" required value={form.memberCode} onChange={upd('memberCode')} disabled={!!editId} error={errors.memberCode} hint={editId ? 'The member ID cannot be changed' : 'Must be unique, e.g. GMR-R-10001'} />
            <Input label="Full name" required value={form.fullName} onChange={upd('fullName')} error={errors.fullName} />
            <Select
              label="Type"
              required
              value={form.personType}
              onChange={(e) => setForm((f) => ({ ...f, personType: e.target.value as PersonType }))}
              options={PERSON_TYPES.map((t) => ({ value: t, label: PERSON_TYPE_LABEL[t] }))}
            />
            <Select
              label="Site"
              required
              value={form.locationId}
              onChange={(e) => {
                upd('locationId')(e);
                setUnit(null);
              }}
              error={errors.locationId}
              options={locations.filter((l) => l.kind !== 'HQ').map((l) => ({ value: l.id, label: l.name }))}
            />
            {needsUnit && (
              <UnitPicker
                label="Unit"
                required
                locationId={Number(form.locationId) || null}
                value={unit}
                onChange={setUnit}
                error={errors.unitId}
                hint={form.personType === 'EMPLOYEE' ? 'The office or shop of their company' : 'The flat or villa they live in'}
              />
            )}
            <Input
              label={form.personType === 'SITE_STAFF' ? 'Role' : 'Relationship'}
              value={form.relationship}
              onChange={upd('relationship')}
              list={form.personType === 'RESIDENT' ? 'person-relationships' : undefined}
              placeholder={form.personType === 'RESIDENT' ? RESIDENT_RELATIONSHIPS.join(', ') : form.personType === 'EMPLOYEE' ? EMPLOYEE_RELATIONSHIP : 'e.g. Housekeeping supervisor'}
            />
            <datalist id="person-relationships">
              {RESIDENT_RELATIONSHIPS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
            <Input label="Designation" value={form.designation} onChange={upd('designation')} />
            {form.personType !== 'RESIDENT' && <Input label="Team" value={form.department} onChange={upd('department')} hint={form.personType === 'EMPLOYEE' ? 'Their team or department at the company' : undefined} />}
            <Field label="Other sites with access" hint="Their own site always has access.">
              <div className="grid gap-2 rounded-lg border border-line p-3">
                {locations.filter((l) => String(l.id) !== form.locationId).length === 0 && (
                  <p className="text-xs text-ink-3">No other sites are within your administration. Access to other sites is managed by their site managers and is kept unchanged.</p>
                )}
                {locations
                  .filter((l) => String(l.id) !== form.locationId)
                  .map((l) => (
                    <Checkbox
                      key={l.id}
                      label={l.name}
                      checked={form.authorizedLocationIds.includes(l.id)}
                      onChange={(v) => setForm((f) => ({ ...f, authorizedLocationIds: v ? [...f.authorizedLocationIds, l.id] : f.authorizedLocationIds.filter((x) => x !== l.id) }))}
                    />
                  ))}
              </div>
            </Field>
            <Input label="Access valid from" type="date" value={form.accessValidFrom} onChange={upd('accessValidFrom')} />
            <Input label="Access valid until" type="date" value={form.accessValidUntil} onChange={upd('accessValidUntil')} error={errors.accessValidUntil} hint="Leave blank for no end date" />
            <Textarea label="Notes" containerClassName="sm:col-span-2" value={form.notes} onChange={upd('notes')} />
          </div>
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
            <Button onClick={goBack}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {editId ? 'Save changes' : 'Create record'}
            </Button>
          </div>
        </Card>
      </form>
    </>
  );
}
