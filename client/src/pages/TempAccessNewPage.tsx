import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { serverCopy } from '../lib/edition';
import { useGoBack } from '../lib/browserRouting';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { addDaysStr, nowLocalTime, personTypeLabel, todayLocal, zonedIso } from '../lib/format';
import type { PersonLookup, Row } from '../lib/types';
import { useAction } from '../components/toast';
import { Button, Card, CardHeader, Input, Notice, PageHeader, Select, Tabs, Textarea } from '../components/ui';
import { PersonStatusBadge } from '../components/status';
import { LookupSearch } from '../components/visitors/LookupSearch';
import { fieldErrors, splitLocal } from '../components/visitors/helpers';
import { defaultSiteId, sitesFirst } from '../components/visitors/visitText';
import { paths } from '../lib/paths';

type HolderType = 'PERSONNEL' | 'CONTRACTOR' | 'INDIVIDUAL';
type PersonHit = PersonLookup;
interface ContractorHit { id: number; reference: string; name: string; company: string; status: string }

export default function TempAccessNewPage() {
  const navigate = useNavigate();
  const goBack = useGoBack(paths.tempPasses);
  const { me } = useAuth();
  const { locations, locationId } = useLocationScope();
  const sites = useMemo(() => sitesFirst(locations), [locations]);
  const today = todayLocal();
  const [holderType, setHolderType] = useState<HolderType>('PERSONNEL');
  const [person, setPerson] = useState<PersonHit | null>(null);
  const [contractor, setContractor] = useState<ContractorHit | null>(null);
  const [form, setForm] = useState({
    locationId: String(defaultSiteId(locations, locationId, me?.user.primaryLocationId) ?? ''),
    holderName: '',
    holderOrganization: '',
    holderPhone: '',
    reason: '',
    sponsoringDepartment: '',
    validFrom: `${today}T${nowLocalTime()}`,
    validUntil: `${addDaysStr(today, 1)}T18:00`,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = useAction((body: Record<string, unknown>) => api.post<Row>('/temporary-access', body), {
    success: (r) => `Temporary pass ${r.reference} issued`,
    invalidate: [['temporary-access']],
    onSuccess: (r) => navigate(paths.tempPass(r.id)),
    silentError: true,
    onError: (e) => {
      setServerError(e instanceof ApiError ? e.message : 'Could not issue the temporary pass');
      setErrors(fieldErrors(e));
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (holderType === 'PERSONNEL' && !person) errs.holder = 'Search and select the person';
    if (holderType === 'CONTRACTOR' && !contractor) errs.holder = 'Search and select the staff or vendor record';
    if (holderType === 'INDIVIDUAL' && !form.holderName.trim()) errs.holderName = 'Holder name is required';
    if (form.holderPhone && !/^[+0-9 ()-]{6,20}$/.test(form.holderPhone)) errs.holderPhone = 'Digits, spaces, +, - and brackets only';
    if (!form.reason.trim()) errs.reason = 'Required';
    if (!form.validFrom) errs.validFrom = 'Required';
    if (!form.validUntil) errs.validUntil = 'Required';
    let fromIso = '';
    let untilIso = '';
    if (form.validFrom && form.validUntil) {
      fromIso = zonedIso(...splitLocal(form.validFrom));
      untilIso = zonedIso(...splitLocal(form.validUntil));
      if (untilIso <= fromIso) errs.validUntil = 'Must be after valid from';
      else if (Date.parse(untilIso) - Date.parse(fromIso) > 31 * 86_400_000) errs.validUntil = 'A temporary pass may not exceed 31 days';
      else if (Date.parse(untilIso) <= Date.now()) errs.validUntil = 'Must be in the future';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    save.mutate({
      locationId: Number(form.locationId),
      holderType,
      personnelId: holderType === 'PERSONNEL' ? person!.id : null,
      contractorId: holderType === 'CONTRACTOR' ? contractor!.id : null,
      holderName: holderType === 'INDIVIDUAL' ? form.holderName.trim() : null,
      holderOrganization: form.holderOrganization || null,
      holderPhone: form.holderPhone || null,
      reason: form.reason.trim(),
      sponsoringDepartment: form.sponsoringDepartment || null,
      validFrom: fromIso,
      validUntil: untilIso,
    });
  };

  return (
    <>
      <PageHeader
        back={{ to: paths.tempPasses, label: 'Temporary passes' }}
        title="Issue a temporary pass"
        subtitle={`Generates a time-limited QR pass for one site. It is verified ${serverCopy('by the server', "by SecureGate's rules (running in this page)")} at the gate and expires automatically.`}
      />
      <form onSubmit={submit} noValidate className="grid max-w-3xl gap-5">
        {serverError && <Notice tone="danger" title="Not issued">{serverError}</Notice>}
        <Card className="min-w-0">
          <CardHeader title="Holder" subtitle="Link to an existing record where possible instead of creating a duplicate identity." />
          <Tabs
            value={holderType}
            onChange={(v) => {
              setHolderType(v);
              setErrors({});
            }}
            tabs={[
              { value: 'PERSONNEL', label: 'Resident / staff' },
              { value: 'CONTRACTOR', label: 'Staff & vendors' },
              { value: 'INDIVIDUAL', label: 'Other' },
            ]}
          />
          {holderType === 'PERSONNEL' && (
            <LookupSearch<PersonHit>
              label="Person"
              required
              path="/lookups/personnel"
              placeholder="Search by name, member ID or unit"
              error={errors.holder}
              selected={person}
              onSelect={(p) => {
                setPerson(p);
                if (p.unitCode) setForm((f) => (f.sponsoringDepartment ? f : { ...f, sponsoringDepartment: p.unitCode! }));
              }}
              onClear={() => setPerson(null)}
              renderItem={(p) => (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-ink-3">
                      <span className="font-mono">{p.memberCode}</span> · {p.unitCode ?? p.department ?? personTypeLabel(p.personType)}
                    </div>
                  </div>
                  <PersonStatusBadge status={p.status} />
                </div>
              )}
              renderSelected={(p) => (
                <div>
                  <div className="font-medium">{p.name}</div>
                  <div className="text-xs text-ink-3">
                    <span className="font-mono">{p.memberCode}</span> · {p.unitCode ?? p.department ?? personTypeLabel(p.personType)} {p.status !== 'ACTIVE' && '· inactive records cannot receive a temporary pass'}
                  </div>
                </div>
              )}
            />
          )}
          {holderType === 'CONTRACTOR' && (
            <LookupSearch<ContractorHit>
              label="Staff & vendors record"
              required
              path="/lookups/contractors"
              placeholder="Search by name or reference"
              error={errors.holder}
              selected={contractor}
              onSelect={setContractor}
              onClear={() => setContractor(null)}
              renderItem={(c) => (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-ink-3">
                      <span className="font-mono">{c.reference}</span> · {c.company}
                    </div>
                  </div>
                  <PersonStatusBadge status={c.status} />
                </div>
              )}
              renderSelected={(c) => (
                <div>
                  <div className="font-medium">{c.name}</div>
                  <div className="text-xs text-ink-3">
                    <span className="font-mono">{c.reference}</span> · {c.company}
                  </div>
                </div>
              )}
            />
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {holderType === 'INDIVIDUAL' && <Input label="Holder name" required value={form.holderName} onChange={upd('holderName')} error={errors.holderName} />}
            <Input
              label={holderType === 'INDIVIDUAL' ? 'Company' : 'Unit or company'}
              value={form.holderOrganization}
              onChange={upd('holderOrganization')}
              placeholder="Optional"
              hint={holderType === 'INDIVIDUAL' ? 'e.g. the moving company or interior firm' : 'Leave blank for the unit or agency on record'}
            />
            <Input label="Phone" type="tel" inputMode="tel" value={form.holderPhone} onChange={upd('holderPhone')} error={errors.holderPhone} placeholder="Optional" />
          </div>
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Access window" subtitle={`Times are in the site time zone. Maximum 31 days.`} />
          <div className="grid gap-4 sm:grid-cols-2">
            {sites.length > 1 ? (
              <Select label="Site" required value={form.locationId} onChange={upd('locationId')} options={sites.map((l) => ({ value: String(l.id), label: l.name }))} />
            ) : (
              <Input label="Site" value={sites[0]?.name ?? ''} disabled />
            )}
            <Input label="Requested by (unit or team)" value={form.sponsoringDepartment} onChange={upd('sponsoringDepartment')} placeholder="e.g. A-1204, or Site office" />
            <Input label="Valid from" type="datetime-local" required value={form.validFrom} onChange={upd('validFrom')} error={errors.validFrom} />
            <Input label="Valid until" type="datetime-local" required value={form.validUntil} onChange={upd('validUntil')} error={errors.validUntil} />
            <Textarea label="Reason" required containerClassName="sm:col-span-2" value={form.reason} onChange={upd('reason')} error={errors.reason} placeholder="e.g. Card left at home; interior works crew; movers" />
          </div>
        </Card>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button size="lg" onClick={goBack}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={save.isPending}>
            Issue temporary pass
          </Button>
        </div>
      </form>
    </>
  );
}
