import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Home, Wrench } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { useGoBack } from '../lib/browserRouting';
import { useLocationScope } from '../lib/location';
import type { PersonDetail, PersonRow, UnitLookup } from '../lib/types';
import { paths } from '../lib/paths';
import { unitTypeLabel } from '../lib/format';
import { EMPLOYEE_RELATIONSHIP, PERSON_TYPES, PERSON_TYPES_WITH_UNIT, RESIDENT_RELATIONSHIPS, type PersonType } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, Card, Checkbox, ErrorState, Field, Input, PageHeader, Select, Spinner, Textarea } from '../components/ui';
import { UnitPicker } from '../components/UnitPicker';
import { fieldErrors } from '../components/ops/common';
import { ChoiceChips } from '../components/people/ChoiceChips';
import { useUnitDetail } from '../components/people/unitSummary';
import { PERSON_TYPE_CHOICES, RESIDENT_RELATIONSHIP_CHOICES, SITE_STAFF_ROLE_SUGGESTIONS, SITE_STAFF_TEAM_SUGGESTIONS, memberIdExample } from '../components/people/peopleText';

type PickedUnit = Pick<UnitLookup, 'id' | 'code'> & Partial<UnitLookup>;

const TYPE_ICON: Record<PersonType, ReactNode> = {
  RESIDENT: <Home className="size-4" aria-hidden />,
  EMPLOYEE: <Briefcase className="size-4" aria-hidden />,
  SITE_STAFF: <Wrench className="size-4" aria-hidden />,
};

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
      <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** Add or edit a resident, employee or site staff member. Residents and employees belong to a unit at their site. */
export default function PersonnelFormPage() {
  const params = useParams();
  const [search] = useSearchParams();
  const editId = params.id ? Number(params.id) : null;
  const navigate = useNavigate();
  const goBack = useGoBack(editId ? paths.person(editId) : paths.people);
  const { locations, locationId } = useLocationScope();
  // People belong to a site, never to the management office.
  const sites = useMemo(() => locations.filter((l) => l.kind !== 'HQ'), [locations]);
  const existing = useQuery({ queryKey: ['personnel', 'detail', editId], queryFn: () => api.get<PersonDetail>(`/personnel/${editId}`), enabled: !!editId });
  const teams = useQuery({ queryKey: ['personnel', 'departments'], queryFn: () => api.get<string[]>('/personnel/departments'), staleTime: 300_000 });

  // A new record can be preset from the people list or a unit page: ?personType=RESIDENT&unitId=48&unitCode=A-1204
  const presetType = (PERSON_TYPES as readonly string[]).includes(search.get('personType') ?? '') ? (search.get('personType') as PersonType) : 'RESIDENT';
  const presetUnitId = !editId && PERSON_TYPES_WITH_UNIT.includes(presetType) ? Number(search.get('unitId')) || null : null;
  const presetUnit = useUnitDetail(presetUnitId);

  const [unit, setUnit] = useState<PickedUnit | null>(() => (presetUnitId ? { id: presetUnitId, code: search.get('unitCode') || `Unit ${presetUnitId}` } : null));
  const [form, setForm] = useState({
    memberCode: '',
    fullName: '',
    personType: presetType,
    relationship: '',
    designation: '',
    department: '',
    locationId: String(sites.find((l) => l.id === locationId)?.id ?? sites[0]?.id ?? ''),
    authorizedLocationIds: [] as number[],
    accessValidFrom: '',
    accessValidUntil: '',
    notes: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const u = presetUnit.data;
    if (!u || editId) return;
    setUnit((cur) => (cur && cur.id === u.id ? { id: u.id, code: u.code, occupantName: u.occupantName, unitType: u.unitType, block: u.block, locationId: u.locationId } : cur));
    if (sites.some((s) => s.id === u.locationId)) setForm((f) => ({ ...f, locationId: String(u.locationId) }));
  }, [presetUnit.data, editId, sites]);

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

  const save = useAction((body: Record<string, unknown>) => (editId ? api.patch<PersonRow>(`/personnel/${editId}`, body) : api.post<PersonRow>('/personnel', body)), {
    success: editId ? 'Record updated' : 'Person added',
    invalidate: [['personnel'], ['units']],
    onSuccess: (r) => navigate(paths.person(r.id)),
    onError: (e) => {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length) setErrors(fields);
      else if (e instanceof ApiError && e.code === 'DUPLICATE_MEMBER_CODE') setErrors({ memberCode: e.message });
      else if (e instanceof ApiError && /unit/i.test(e.message)) setErrors({ unitId: e.message });
      else if (e instanceof ApiError && /valid-until/i.test(e.message)) setErrors({ accessValidUntil: e.message });
    },
  });

  if (editId && existing.isLoading) return <Spinner />;
  if (editId && existing.isError) return <ErrorState error={existing.error} onRetry={() => existing.refetch()} />;

  const type = form.personType;
  const needsUnit = PERSON_TYPES_WITH_UNIT.includes(type);
  const site = sites.find((l) => String(l.id) === form.locationId) ?? locations.find((l) => String(l.id) === form.locationId);
  const otherSites = sites.filter((l) => String(l.id) !== form.locationId);
  // Keep any access the record has at the management office or at sites this account cannot manage.
  const keptAuthorized = form.authorizedLocationIds.filter((id) => !sites.some((s) => s.id === id));
  const relationshipChoices =
    RESIDENT_RELATIONSHIP_CHOICES.some((c) => c.value === form.relationship) || !form.relationship
      ? RESIDENT_RELATIONSHIP_CHOICES
      : [...RESIDENT_RELATIONSHIP_CHOICES, { value: form.relationship, label: form.relationship }];
  const teamSuggestions = [...new Set([...(teams.data ?? []), ...SITE_STAFF_TEAM_SUGGESTIONS])].sort();
  const unitTypeMismatch =
    unit?.unitType &&
    ((type === 'EMPLOYEE' && (unit.unitType === 'FLAT' || unit.unitType === 'VILLA')) || (type === 'RESIDENT' && (unit.unitType === 'OFFICE' || unit.unitType === 'SHOP')));

  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: '' }));
  };
  const setType = (t: PersonType) =>
    setForm((f) => {
      if (t === f.personType) return f;
      // A relationship only carries over between types that use the same values.
      const keepRelationship =
        t === 'RESIDENT'
          ? (RESIDENT_RELATIONSHIPS as readonly string[]).includes(f.relationship)
          : t === 'SITE_STAFF'
            ? !(RESIDENT_RELATIONSHIPS as readonly string[]).includes(f.relationship) && f.relationship !== EMPLOYEE_RELATIONSHIP
            : false;
      return { ...f, personType: t, relationship: keepRelationship ? f.relationship : '' };
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    // In the order the fields appear, so focus moves to the first one that needs attention.
    if (!form.fullName.trim()) errs.fullName = 'Enter the full name';
    if (!editId && !/^[A-Za-z0-9-/]{3,30}$/.test(form.memberCode.trim())) errs.memberCode = 'Use 3–30 letters, digits, - or /';
    if (!form.locationId) errs.locationId = 'Choose the site';
    if (needsUnit && !unit) errs.unitId = `Choose the ${type === 'EMPLOYEE' ? 'office or shop' : 'flat or villa'} at ${site?.name ?? 'this site'}`;
    if (form.accessValidFrom && form.accessValidUntil && form.accessValidUntil < form.accessValidFrom) errs.accessValidUntil = 'Must be on or after the valid-from date';
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = Object.keys(errs)[0];
      window.setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${first}"] input, [data-field="${first}"] select`)?.focus(), 0);
      return;
    }
    const body: Record<string, unknown> = {
      fullName: form.fullName.trim(),
      personType: type,
      unitId: needsUnit ? (unit?.id ?? null) : null,
      relationship: type === 'EMPLOYEE' ? EMPLOYEE_RELATIONSHIP : form.relationship.trim() || null,
      designation: type === 'RESIDENT' ? null : form.designation.trim() || null,
      department: type === 'RESIDENT' ? null : form.department.trim() || null,
      locationId: Number(form.locationId),
      authorizedLocationIds: [...form.authorizedLocationIds.filter((id) => id !== Number(form.locationId))],
      accessValidFrom: form.accessValidFrom || null,
      accessValidUntil: form.accessValidUntil || null,
      notes: form.notes.trim() || null,
    };
    if (!editId) body.memberCode = form.memberCode.trim().toUpperCase();
    save.mutate(body);
  };

  return (
    <>
      <PageHeader
        back={{ to: editId ? paths.person(editId) : paths.people, label: editId ? 'Back to record' : 'People' }}
        eyebrow="Residents & units"
        title={editId ? `Edit ${existing.data?.fullName ?? 'person'}` : 'Add a person'}
        subtitle="Residents and employees belong to a unit at their site; site staff belong to a team. Use fictional details only in this demonstration."
      />
      <form onSubmit={submit} noValidate>
        <Card className="max-w-3xl">
          <div className="grid gap-6">
            <Section title="Who">
              <ChoiceChips
                className="sm:col-span-2"
                legend="Type"
                required
                layout="cards"
                value={type}
                onChange={setType}
                options={PERSON_TYPE_CHOICES.map((c) => ({ ...c, icon: TYPE_ICON[c.value] }))}
              />
              <div data-field="fullName">
                <Input label="Full name" required autoComplete="off" value={form.fullName} onChange={upd('fullName')} error={errors.fullName} />
              </div>
              <div data-field="memberCode">
                <Input
                  label="Member ID"
                  required
                  autoComplete="off"
                  value={form.memberCode}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, memberCode: e.target.value.toUpperCase() }));
                    if (errors.memberCode) setErrors((x) => ({ ...x, memberCode: '' }));
                  }}
                  disabled={!!editId}
                  error={errors.memberCode}
                  className="font-mono"
                  placeholder={memberIdExample(site?.code, type)}
                  hint={editId ? 'The member ID cannot be changed' : `Unique for each person, e.g. ${memberIdExample(site?.code, type)}`}
                />
              </div>
            </Section>

            <Section title={needsUnit ? 'Site and unit' : 'Site and team'}>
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
                      // A unit belongs to one site.
                      if (unit?.locationId == null || String(unit.locationId) !== e.target.value) setUnit(null);
                    }}
                    error={errors.locationId}
                    placeholder={form.locationId ? undefined : 'Choose a site'}
                    options={sites.map((l) => ({ value: l.id, label: l.name }))}
                  />
                )}
              </div>
              {needsUnit && (
                <div data-field="unitId">
                  <UnitPicker
                    label={type === 'EMPLOYEE' ? 'Office or shop' : 'Flat or villa'}
                    required
                    locationId={Number(form.locationId) || null}
                    value={unit}
                    onChange={(u) => {
                      setUnit(u);
                      if (errors.unitId) setErrors((x) => ({ ...x, unitId: '' }));
                    }}
                    error={errors.unitId}
                    placeholder={type === 'EMPLOYEE' ? 'Office code or company' : 'Flat code or family'}
                    hint={
                      unitTypeMismatch
                        ? `This is a ${unitTypeLabel(unit?.unitType).toLowerCase()}. ${type === 'EMPLOYEE' ? 'Employees usually belong to an office or shop.' : 'Residents usually belong to a flat or villa.'}`
                        : `Search units at ${site?.name ?? 'the site'} by code or occupant`
                    }
                  />
                </div>
              )}
              {type === 'RESIDENT' && (
                <ChoiceChips
                  className="sm:col-span-2"
                  legend="Relationship to the unit"
                  value={form.relationship}
                  onChange={(v) => setForm((f) => ({ ...f, relationship: v }))}
                  options={relationshipChoices}
                  hint="Owner, tenant, or a member of their household"
                />
              )}
              {type === 'SITE_STAFF' && (
                <>
                  <Input
                    label="Team"
                    value={form.department}
                    onChange={upd('department')}
                    list="person-teams"
                    placeholder="e.g. Housekeeping"
                    hint="Housekeeping, maintenance, security, site office…"
                  />
                  <Input label="Role" value={form.relationship} onChange={upd('relationship')} list="person-roles" placeholder="e.g. Supervisor" />
                  <Input label="Designation" value={form.designation} onChange={upd('designation')} placeholder="e.g. Electrician" />
                </>
              )}
              {type === 'EMPLOYEE' && (
                <>
                  <Input label="Designation" value={form.designation} onChange={upd('designation')} placeholder="e.g. Accountant" />
                  <Input label="Team" value={form.department} onChange={upd('department')} placeholder="e.g. Finance" hint="Their team or department at the company" />
                </>
              )}
              <datalist id="person-teams">
                {teamSuggestions.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <datalist id="person-roles">
                {SITE_STAFF_ROLE_SUGGESTIONS.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </Section>

            <Section title="Access" description="Gate checks of this person’s access cards follow these dates and sites.">
              {(otherSites.length > 0 || keptAuthorized.length > 0) && (
                <Field label="Other sites with access" hint="Their own site always has access." className="sm:col-span-2">
                  <div className="grid grid-cols-1 gap-2 rounded-lg border border-line p-3 sm:grid-cols-2">
                    {otherSites.length === 0 ? (
                      <p className="text-xs text-ink-3 sm:col-span-2">Access to other sites is managed by their site managers and is kept as it is.</p>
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
                    {keptAuthorized.length > 0 && <p className="text-xs text-ink-3 sm:col-span-2">Access granted elsewhere is kept unchanged.</p>}
                  </div>
                </Field>
              )}
              <Input label="Access valid from" type="date" value={form.accessValidFrom} onChange={upd('accessValidFrom')} hint="Leave blank to start now" />
              <div data-field="accessValidUntil">
                <Input
                  label="Access valid until"
                  type="date"
                  value={form.accessValidUntil}
                  onChange={upd('accessValidUntil')}
                  error={errors.accessValidUntil}
                  hint="Leave blank for no end date, e.g. for owners"
                />
              </div>
              <Textarea
                label="Notes"
                containerClassName="sm:col-span-2"
                value={form.notes}
                onChange={upd('notes')}
                placeholder="Anything the site office should know (no personal identifiers)"
              />
            </Section>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
            <Button onClick={goBack}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {editId ? 'Save changes' : 'Add person'}
            </Button>
          </div>
        </Card>
      </form>
    </>
  );
}
