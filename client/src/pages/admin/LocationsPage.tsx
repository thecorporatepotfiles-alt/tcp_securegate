import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, DoorOpen, Pencil, Plus } from 'lucide-react';
import { ApiError, api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useLocationScope } from '../../lib/location';
import { paths } from '../../lib/paths';
import { gateTypeLabel } from '../../lib/format';
import type { Row } from '../../lib/types';
import { GATE_TYPES, GATE_TYPE_LABEL, SITE_TYPES, SITE_TYPE_LABEL, type SiteType } from '../../../../shared/constants';
import { useAction } from '../../components/toast';
import { Badge, Button, Card, Checkbox, EmptyState, ErrorState, Input, Modal, Notice, PageHeader, Select, Spinner } from '../../components/ui';
import { SimulatedTag, SiteTypePill } from '../../components/status';
import { fieldErrors } from '../../components/ops/common';

/** A row of GET /api/admin/locations: the management office or a site, with its gates and counts. */
interface SiteRow {
  id: number;
  code: string;
  name: string;
  kind: 'HQ' | 'LOCATION';
  siteType: SiteType | null;
  addressNote: string | null;
  isActive: number | boolean;
  personnelCount: number;
  unitCount: number;
  userCount: number;
  gates: Row[];
}

/** The form's single "Type" choice: a site type, or the management office. '' is a site whose type is not set yet. */
type TypeChoice = SiteType | 'HQ' | '';

const TYPE_HINT: Record<Exclude<TypeChoice, ''>, string> = {
  RESIDENTIAL: 'An apartment complex or gated community: flats and villas, with residents as hosts.',
  COMMERCIAL: 'An office complex or business park: offices and shops, with employees as hosts.',
  MIXED: 'Shops, offices and flats in one complex.',
  HQ: 'The central office of the management company. It has no units.',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

export default function LocationsPage() {
  const { me, can } = useAuth();
  const { setLocationId } = useLocationScope();
  const navigate = useNavigate();
  const isSysAdmin = me?.user.role === 'SYSTEM_ADMIN';
  const q = useQuery({ queryKey: ['admin', 'locations'], queryFn: () => api.get<SiteRow[]>('/admin/locations') });
  const [siteEdit, setSiteEdit] = useState<SiteRow | 'new' | null>(null);
  const [gateEdit, setGateEdit] = useState<{ gate: Row | null; site: SiteRow } | null>(null);
  const canViewUnits = can('units.view');
  const openUnits = (site: SiteRow) => {
    setLocationId(site.id);
    navigate(paths.units);
    // The units list should open at its top, not at the scroll position of this card.
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <PageHeader
        title="Sites & gates"
        subtitle={
          isSysAdmin
            ? 'The management office and each site, with its type, gates and units. Users only see the sites they are assigned to.'
            : 'Your site, its gates and units. Only a System Administrator can create sites or change their details.'
        }
        actions={
          isSysAdmin && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setSiteEdit('new')}>
              New site
            </Button>
          )
        }
      />
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data!.length === 0 ? (
        <EmptyState icon={<Building2 className="size-5" />} title="No sites" description={isSysAdmin ? 'Create the first site to add its gates and units.' : undefined} />
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {q.data!.map((l) => {
            const office = l.kind === 'HQ';
            const unitsLink = !office && canViewUnits && !!l.isActive && (me?.locations ?? []).some((m) => m.id === l.id);
            return (
              <Card key={l.id} className="min-w-0">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-ink">{l.name}</h2>
                      <SiteTypePill kind={l.kind} siteType={l.siteType} />
                      {!l.isActive && <Badge tone="danger">Inactive</Badge>}
                    </div>
                    <div className="mt-1 text-xs text-ink-3">
                      <span className="font-mono">{l.code}</span>
                      {' · '}
                      {[!office && plural(l.unitCount, 'unit'), plural(l.personnelCount, 'person', 'people'), plural(l.userCount, 'user account')].filter(Boolean).join(' · ')}
                    </div>
                    {l.addressNote && <p className="mt-1 text-xs text-ink-3">{l.addressNote}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {unitsLink && (
                      <Button size="sm" variant="ghost" icon={<Building2 className="size-4" />} onClick={() => openUnits(l)} aria-label={`View units at ${l.name}`}>
                        Units
                      </Button>
                    )}
                    {isSysAdmin && (
                      <Button size="sm" icon={<Pencil className="size-4" />} onClick={() => setSiteEdit(l)} aria-label={`Edit ${l.name}`}>
                        Edit
                      </Button>
                    )}
                    <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setGateEdit({ gate: null, site: l })} aria-label={`Add gate at ${l.name}`}>
                      Add gate
                    </Button>
                  </div>
                </div>
                {!office && !l.siteType && (
                  <Notice tone="warning" className="mb-4" title="Site type not set">
                    Visits and deliveries here do not have to name a unit until a type is chosen.
                    {isSysAdmin ? ' Edit the site to choose residential, commercial or mixed use.' : ' A System Administrator can set it.'}
                  </Notice>
                )}
                {l.gates.length === 0 ? (
                  <p className="text-sm text-ink-3">{office ? 'No gates. The management office does not need one unless visitors are recorded there.' : 'No gates yet. Add a gate so guards can record movement here.'}</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line" aria-label={`Gates at ${l.name}`}>
                    {l.gates.map((g) => (
                      <li key={g.id} className="flex items-center gap-3 px-3 py-2.5">
                        <DoorOpen className="size-4 shrink-0 text-ink-3" aria-hidden />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium">{g.name}</div>
                          <div className="text-xs text-ink-3">
                            <span className="font-mono">{g.code}</span> · {gateTypeLabel(g.gateType)}
                          </div>
                        </div>
                        {g.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Inactive</Badge>}
                        <Button size="sm" variant="ghost" aria-label={`Edit ${g.name}`} icon={<Pencil className="size-4" />} onClick={() => setGateEdit({ gate: g, site: l })} />
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-ink-3">
                  Each gate has a <SimulatedTag>mock reader</SimulatedTag> only. No physical readers, barriers, turnstiles or intercoms are connected or controlled.
                </p>
              </Card>
            );
          })}
        </div>
      )}
      {siteEdit && <SiteModal site={siteEdit === 'new' ? null : siteEdit} onClose={() => setSiteEdit(null)} />}
      {gateEdit && <GateModal gate={gateEdit.gate} site={gateEdit.site} onClose={() => setGateEdit(null)} />}
    </>
  );
}

function SiteModal({ site, onClose }: { site: SiteRow | null; onClose: () => void }) {
  const initialType: TypeChoice = site ? (site.kind === 'HQ' ? 'HQ' : (site.siteType ?? '')) : 'RESIDENTIAL';
  const [form, setForm] = useState({
    code: site?.code ?? '',
    name: site?.name ?? '',
    type: initialType,
    addressNote: site?.addressNote ?? '',
    isActive: site ? !!site.isActive : true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(
    (body: Record<string, unknown>) => (site ? api.patch(`/admin/locations/${site.id}`, body) : api.post('/admin/locations', body)),
    {
      success: site ? 'Site updated' : 'Site created',
      invalidate: [['admin', 'locations'], ['me'], ['units']],
      onSuccess: onClose,
      onError: (e) => setErrors(e instanceof ApiError && e.code === 'DUPLICATE_LOCATION' ? { code: e.message } : fieldErrors(e)),
    },
  );
  const kind = form.type === 'HQ' ? 'HQ' : 'LOCATION';
  const submit = () => {
    const errs: Record<string, string> = {};
    if (!site && !/^[A-Z0-9-]{2,12}$/.test(form.code)) errs.code = '2–12 upper-case letters, digits or dashes';
    if (!form.name.trim()) errs.name = 'Required';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    // siteType is sent only when one is chosen: a site whose type is not set keeps it unset.
    const siteType = form.type && form.type !== 'HQ' ? form.type : undefined;
    if (!site) {
      save.mutate({ code: form.code, name: form.name.trim(), kind, siteType: siteType ?? null, addressNote: form.addressNote.trim() || null, isActive: form.isActive });
      return;
    }
    const changes: Record<string, unknown> = {};
    if (form.name.trim() !== site.name) changes.name = form.name.trim();
    if (kind !== site.kind) changes.kind = kind;
    if (siteType && siteType !== site.siteType) changes.siteType = siteType;
    if ((form.addressNote.trim() || null) !== (site.addressNote ?? null)) changes.addressNote = form.addressNote.trim() || null;
    if (form.isActive !== !!site.isActive) changes.isActive = form.isActive;
    if (Object.keys(changes).length === 0) return onClose();
    save.mutate(changes);
  };
  const typeOptions = [
    ...(form.type === '' || initialType === '' ? [{ value: '', label: 'Site (type not set)' }] : []),
    ...SITE_TYPES.map((t) => ({ value: t, label: `${SITE_TYPE_LABEL[t]} site` })),
    { value: 'HQ', label: 'Management office' },
  ];
  return (
    <Modal
      open
      onClose={onClose}
      title={site ? `Edit ${site.name}` : 'New site'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {site ? 'Save changes' : 'Create site'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Input
          label="Code"
          required
          value={form.code}
          disabled={!!site}
          onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          error={errors.code}
          hint={site ? 'The code cannot be changed' : 'Short and unique, e.g. GMR or OBP-2'}
        />
        <Input label="Name" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={errors.name} />
        <Select
          label="Type"
          value={form.type}
          onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as TypeChoice }))}
          options={typeOptions}
          hint={form.type ? TYPE_HINT[form.type] : 'Choose a type so every visit and delivery at this site names a unit.'}
        />
        {form.type !== 'HQ' && form.type !== '' && (!site || site.kind === 'HQ' || !site.siteType) && (
          <p className="-mt-2 text-xs text-ink-3">At a site with a type, every visit and delivery is recorded for a unit (a flat, villa, office or shop).</p>
        )}
        {site && site.kind !== 'HQ' && form.type === 'HQ' && site.unitCount > 0 && (
          <Notice tone="warning">This site has {plural(site.unitCount, 'unit')}. The management office cannot take new units, and visits there no longer need one.</Notice>
        )}
        <Input label="Note (non-sensitive)" value={form.addressNote} onChange={(e) => setForm((f) => ({ ...f, addressNote: e.target.value }))} hint="For example the area or city. Do not record sensitive site details." />
        <Checkbox label="Active" hint="Inactive sites are hidden from users and cannot record movement" checked={form.isActive} onChange={(v) => setForm((f) => ({ ...f, isActive: v }))} />
        {site && !form.isActive && site.isActive ? <Notice tone="warning">Users assigned only to this site, including its resident and employee hosts, will lose access to it.</Notice> : null}
      </div>
    </Modal>
  );
}

function GateModal({ gate, site, onClose }: { gate: Row | null; site: SiteRow; onClose: () => void }) {
  const [form, setForm] = useState({ code: gate?.code ?? '', name: gate?.name ?? '', gateType: gate?.gateType ?? 'MAIN', isActive: gate ? !!gate.isActive : true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction((body: Record<string, unknown>) => (gate ? api.patch(`/admin/gates/${gate.id}`, body) : api.post('/admin/gates', body)), {
    success: gate ? 'Gate updated' : 'Gate added',
    invalidate: [['admin', 'locations'], ['me']],
    onSuccess: onClose,
    onError: (e) => setErrors(e instanceof ApiError && e.code === 'DUPLICATE_GATE' ? { code: e.message } : fieldErrors(e)),
  });
  const submit = () => {
    const errs: Record<string, string> = {};
    if (!gate && !/^[A-Z0-9-]{2,12}$/.test(form.code)) errs.code = '2–12 upper-case letters, digits or dashes';
    if (!form.name.trim()) errs.name = 'Required';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (!gate) {
      save.mutate({ locationId: site.id, code: form.code, name: form.name.trim(), gateType: form.gateType, isActive: form.isActive });
      return;
    }
    const changes: Record<string, unknown> = {};
    if (form.name.trim() !== gate.name) changes.name = form.name.trim();
    if (form.gateType !== gate.gateType) changes.gateType = form.gateType;
    if (form.isActive !== !!gate.isActive) changes.isActive = form.isActive;
    if (Object.keys(changes).length === 0) return onClose();
    save.mutate(changes);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={gate ? `Edit ${gate.name}` : 'Add gate'}
      description={site.name}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {gate ? 'Save changes' : 'Add gate'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Input
          label="Code"
          required
          value={form.code}
          disabled={!!gate}
          onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
          error={errors.code}
          hint={gate ? 'The code cannot be changed' : 'Unique within the site, e.g. SG2'}
        />
        <Input label="Name" required value={form.name} placeholder="e.g. Service Gate, Main Reception" onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={errors.name} />
        <Select label="Gate type" value={form.gateType} onChange={(e) => setForm((f) => ({ ...f, gateType: e.target.value }))} options={GATE_TYPES.map((t) => ({ value: t, label: GATE_TYPE_LABEL[t] }))} />
        <Checkbox label="Active" hint="Inactive gates cannot record checks or movement" checked={form.isActive} onChange={(v) => setForm((f) => ({ ...f, isActive: v }))} />
      </div>
    </Modal>
  );
}
