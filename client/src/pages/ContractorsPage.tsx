import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, HardHat, Pencil, Plus } from 'lucide-react';
import { ApiError, api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { fmtDate, todayLocal } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { useAction } from '../components/toast';
import { Avatar, Badge, Button, ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, Input, Modal, Notice, PageHeader, Pagination, Pill, SearchInput, Select, Tabs, Textarea } from '../components/ui';
import { PersonStatusBadge, PresenceBadge } from '../components/status';
import { UnitPicker } from '../components/UnitPicker';
import { hoursLabel, fieldErrors } from '../components/visitors/helpers';
import { AGENCY_KIND_OPTIONS, STAFF_KIND_OPTIONS, agencyKindLabel, staffKindLabel } from '../components/staff/staffText';
import { UnitCodes, unitsShort } from '../components/staff/UnitsServed';

const DEFAULTS = { tab: 'people', q: '', category: '', companyId: '', unitId: '', unitCode: '', status: '', validity: '', presence: '', sort: 'name', dir: 'asc', locationId: '' };

/** Why the gate refuses this record today, or null when its access is usable. */
function accessProblem(r: Row, today: string): string | null {
  if (r.status !== 'ACTIVE') return r.status === 'CANCELLED' ? 'Cancelled' : 'Inactive';
  if (r.companyStatus && r.companyStatus !== 'ACTIVE') return 'Agency inactive';
  if (r.validUntil < today) return 'Expired';
  if (r.validFrom > today) return 'Not yet valid';
  return null;
}

function CompanyModal({ company, open, onClose }: { company: Row | null; open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: '', category: 'CONTRACTOR', contactName: '', contactPhone: '', contactEmail: '', status: 'ACTIVE', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(
      company
        ? {
            name: company.name,
            category: company.category,
            contactName: company.contactName ?? '',
            contactPhone: company.contactPhone ?? '',
            contactEmail: company.contactEmail ?? '',
            status: company.status,
            notes: company.notes ?? '',
          }
        : { name: '', category: 'CONTRACTOR', contactName: '', contactPhone: '', contactEmail: '', status: 'ACTIVE', notes: '' },
    );
  }, [open, company]);
  const save = useAction(
    (body: Record<string, unknown>) => (company ? api.patch(`/contractor-companies/${company.id}`, body) : api.post('/contractor-companies', body)),
    {
      success: company ? 'Agency updated' : 'Agency added',
      invalidate: [['contractor-companies'], ['contractors']],
      onSuccess: onClose,
      onError: (e) => {
        const fe = fieldErrors(e);
        if (e instanceof ApiError && e.code === 'DUPLICATE_COMPANY') fe.name = e.message;
        setErrors(fe);
      },
    },
  );
  const upd = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = () => {
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = 'Required';
    if (form.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail)) errs.contactEmail = 'Invalid email address';
    if (form.contactPhone && !/^[+0-9 ()-]{6,20}$/.test(form.contactPhone)) errs.contactPhone = 'Digits, spaces, +, - and brackets only';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body: Record<string, unknown> = {
      name: form.name.trim(),
      category: form.category,
      contactName: form.contactName || null,
      contactPhone: form.contactPhone || null,
      contactEmail: form.contactEmail || null,
      status: form.status,
      notes: form.notes || null,
    };
    if (company) {
      // Send only what changed.
      const original: Record<string, unknown> = { name: company.name, category: company.category, contactName: company.contactName, contactPhone: company.contactPhone, contactEmail: company.contactEmail, status: company.status, notes: company.notes };
      for (const k of Object.keys(body)) if ((body[k] ?? null) === (original[k] ?? null)) delete body[k];
      if (Object.keys(body).length === 0) return onClose();
    }
    save.mutate(body);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={company ? 'Edit agency or company' : 'Add an agency or company'}
      description="The agency, vendor or contractor that staff work for. Independent daily help can be grouped under one “Independent” entry."
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {company ? 'Save changes' : 'Add agency'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Name" required value={form.name} onChange={upd('name')} error={errors.name} containerClassName="sm:col-span-2" placeholder="e.g. BrightClean Facility Services" />
        <Select label="Supplies" value={form.category} onChange={upd('category')} options={AGENCY_KIND_OPTIONS} />
        <Select
          label="Status"
          value={form.status}
          onChange={upd('status')}
          options={[
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive: all its staff are refused at the gate' },
          ]}
        />
        <Input label="Contact name" value={form.contactName} onChange={upd('contactName')} />
        <Input label="Contact phone" value={form.contactPhone} onChange={upd('contactPhone')} error={errors.contactPhone} />
        <Input label="Contact email" type="email" value={form.contactEmail} onChange={upd('contactEmail')} error={errors.contactEmail} containerClassName="sm:col-span-2" />
        <Textarea label="Notes" value={form.notes} onChange={upd('notes')} containerClassName="sm:col-span-2" />
      </div>
      {company && form.status === 'INACTIVE' && company.status === 'ACTIVE' && (
        <Notice tone="warning" className="mt-4">
          Making the agency inactive means everyone registered under it is refused at the gate.
        </Notice>
      )}
    </Modal>
  );
}

export default function ContractorsPage() {
  const { can } = useAuth();
  const canManage = can('contractors.manage');
  const { locationId, allowAll } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  const today = todayLocal();
  const tab = values.tab === 'organizations' ? 'organizations' : 'people';
  const [companyModal, setCompanyModal] = useState<{ open: boolean; company: Row | null }>({ open: false, company: null });
  const showSite = allowAll && !locationId;

  const companies = useQuery({ queryKey: ['contractor-companies', 'all'], queryFn: () => api.get<Row[]>('/contractor-companies') });
  const people = useQuery({
    queryKey: ['contractors', 'list', values, page, locationId],
    queryFn: () =>
      api.get<Page<Row>>('/contractors', {
        q: values.q,
        category: values.category,
        companyId: values.companyId,
        unitId: values.unitId,
        status: values.status,
        validity: values.validity,
        presence: values.presence,
        sort: values.sort,
        dir: values.dir,
        page,
        pageSize,
        locationId: values.locationId || locationId,
      }),
    enabled: tab === 'people',
  });

  return (
    <>
      <PageHeader
        title="Staff & vendors"
        subtitle="Daily help, vendors and contractors: the units they serve, their permitted days and hours, and their agency. Anyone outside their days, hours or validity is refused at the gate."
        actions={
          canManage && (
            <>
              <Button icon={<Building2 className="size-4" />} onClick={() => setCompanyModal({ open: true, company: null })}>
                Add agency
              </Button>
              <ButtonLink to={paths.staffNew} variant="primary" icon={<Plus className="size-4" />}>
                Add staff or vendor
              </ButtonLink>
            </>
          )
        }
      />
      <Tabs
        value={tab}
        onChange={(t) => set({ tab: t })}
        tabs={[
          { value: 'people', label: 'Staff & vendors', count: people.data?.total },
          { value: 'organizations', label: 'Agencies & companies', count: companies.data?.length },
        ]}
      />

      {tab === 'people' ? (
        <>
          <FilterBar>
            <SearchInput className="max-sm:basis-full sm:min-w-[18.5rem]" value={values.q} onChange={(v) => set({ q: v })} placeholder="Search name, unit, agency or role" />
            <Select aria-label="Kind" className="w-auto" value={values.category} onChange={(e) => set({ category: e.target.value })} placeholder="All kinds" options={STAFF_KIND_OPTIONS} />
            {can('units.view') && (
              <UnitPicker
                compact
                label="Unit served"
                locationId={values.locationId ? Number(values.locationId) : locationId}
                placeholder="Unit served, e.g. A-1204"
                value={values.unitId ? { id: Number(values.unitId), code: values.unitCode || `#${values.unitId}` } : null}
                onChange={(u) => set(u ? { unitId: String(u.id), unitCode: u.code } : { unitId: '', unitCode: '' })}
              />
            )}
            <Select
              aria-label="Agency or company"
              className="w-auto max-w-[240px]"
              value={values.companyId}
              onChange={(e) => set({ companyId: e.target.value })}
              placeholder="All agencies"
              options={(companies.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))}
            />
            <Select
              aria-label="Validity"
              className="w-auto"
              value={values.validity}
              onChange={(e) => set({ validity: e.target.value })}
              options={[
                { value: '', label: 'Any validity' },
                { value: 'CURRENT', label: 'Valid today' },
                { value: 'EXPIRED', label: 'Expired' },
                { value: 'UPCOMING', label: 'Not yet valid' },
              ]}
            />
            <Select
              aria-label="Status"
              className="w-auto"
              value={values.status}
              onChange={(e) => set({ status: e.target.value })}
              options={[
                { value: '', label: 'All statuses' },
                { value: 'ACTIVE', label: 'Active' },
                { value: 'INACTIVE', label: 'Inactive' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
            <Select
              aria-label="Inside or outside"
              className="w-auto"
              value={values.presence}
              onChange={(e) => set({ presence: e.target.value })}
              options={[
                { value: '', label: 'Inside or outside' },
                { value: 'INSIDE', label: 'Inside now' },
                { value: 'OUTSIDE', label: 'Not inside' },
              ]}
            />
          </FilterBar>
          <Card padded={false}>
            {people.isError ? (
              <ErrorState error={people.error} onRetry={() => people.refetch()} />
            ) : (
              <>
                <DataTable
                  loading={people.isFetching && !people.data}
                  rows={people.data?.items ?? []}
                  rowKey={(r) => r.id}
                  rowHref={(r) => paths.staffMember(r.id)}
                  sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
                  onSort={(sort, dir) => set({ sort, dir })}
                  empty={
                    <EmptyState
                      icon={<HardHat className="size-5" />}
                      title="No staff or vendors match"
                      description={canManage ? 'Clear the filters, or register a daily help, vendor or contractor.' : 'Clear the search or filters.'}
                      action={canManage ? <ButtonLink to={paths.staffNew}>Add staff or vendor</ButtonLink> : undefined}
                    />
                  }
                  columns={[
                    {
                      key: 'name',
                      header: 'Name',
                      sortKey: 'name',
                      render: (r) => (
                        <div className="flex items-center gap-3">
                          <span className="hidden sm:block">
                            <Avatar name={r.fullName} size={34} />
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium break-words">{r.fullName}</div>
                            <div className="line-clamp-2 text-xs break-words text-ink-3">
                              {[r.purpose, staffKindLabel(r.category)].filter(Boolean).join(' · ')}
                            </div>
                            {(r.units?.length ?? 0) > 0 && <UnitCodes units={r.units} max={3} className="block text-xs font-medium text-ink-2 md:hidden" />}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'units',
                      header: 'Units served',
                      hideBelow: 'md',
                      render: (r) =>
                        (r.units?.length ?? 0) > 0 ? (
                          <span className="block max-w-[200px] truncate text-[13px] font-medium" title={(r.units as Row[]).map((u) => `${u.code}${u.occupantName ? ` · ${u.occupantName}` : ''}`).join(', ')}>
                            {unitsShort(r.units)}
                          </span>
                        ) : (
                          <span className="text-[13px] text-ink-3">Site</span>
                        ),
                    },
                    {
                      key: 'company',
                      header: 'Agency',
                      sortKey: 'company',
                      hideBelow: 'lg',
                      render: (r) => <div className="max-w-[200px] truncate">{r.companyName}</div>,
                    },
                    ...(showSite ? [{ key: 'location', header: 'Site', hideBelow: 'lg' as const, render: (r: Row) => r.locationName }] : []),
                    {
                      key: 'validity',
                      header: 'Days and hours',
                      sortKey: 'validUntil',
                      hideBelow: 'md',
                      render: (r) => (
                        <div className="whitespace-nowrap">
                          <div className="text-[13px]">{hoursLabel(r.windowStart, r.windowEnd, r.allowedDays)}</div>
                          <div className={r.validUntil < today ? 'text-xs text-bad' : 'text-xs text-ink-3'}>until {fmtDate(r.validUntil)}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'presence',
                      header: 'Status',
                      render: (r) => {
                        const problem = accessProblem(r, today);
                        return (
                          // Refused records show why; their presence matters only while they are still inside.
                          <div className="flex flex-col items-start gap-1">
                            {(!problem || r.presenceState === 'INSIDE') && <PresenceBadge state={r.presenceState} />}
                            {problem && <Badge tone={problem === 'Not yet valid' ? 'info' : 'danger'}>{problem}</Badge>}
                          </div>
                        );
                      },
                    },
                  ]}
                />
                {people.data && <Pagination page={page} pageSize={pageSize} total={people.data.total} onPage={setPage} />}
              </>
            )}
          </Card>
        </>
      ) : (
        <Card padded={false}>
          {companies.isError ? (
            <ErrorState error={companies.error} onRetry={() => companies.refetch()} />
          ) : (
            <DataTable
              loading={companies.isLoading}
              rows={companies.data ?? []}
              rowKey={(r) => r.id}
              onRowClick={(r) => set({ tab: 'people', companyId: String(r.id) })}
              empty={
                <EmptyState
                  icon={<Building2 className="size-5" />}
                  title="No agencies yet"
                  description="Add the agency, vendor or contractor company first; then register its staff."
                  action={canManage ? <Button onClick={() => setCompanyModal({ open: true, company: null })}>Add agency</Button> : undefined}
                />
              }
              columns={[
                {
                  key: 'name',
                  header: 'Agency or company',
                  render: (r) => (
                    <div className="min-w-0">
                      <div className="font-medium break-words">{r.name}</div>
                      <div className="text-xs text-ink-3">{[r.contactName, r.contactPhone].filter(Boolean).join(' · ') || 'No contact recorded'}</div>
                      <div className="text-xs text-ink-3 sm:hidden">
                        {agencyKindLabel(r.category)} · {r.peopleInScope} registered
                      </div>
                    </div>
                  ),
                },
                { key: 'category', header: 'Supplies', hideBelow: 'sm', render: (r) => <Pill>{agencyKindLabel(r.category)}</Pill> },
                { key: 'people', header: 'Registered (your sites)', align: 'right', hideBelow: 'sm', render: (r) => r.peopleInScope },
                { key: 'inside', header: 'Inside now', align: 'right', hideBelow: 'md', render: (r) => r.insideNow },
                { key: 'status', header: 'Status', render: (r) => <PersonStatusBadge status={r.status} /> },
                ...(canManage
                  ? [
                      {
                        key: 'edit',
                        header: '',
                        align: 'right' as const,
                        render: (r: Row) => (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Edit ${r.name}`}
                            icon={<Pencil className="size-3.5" />}
                            onKeyDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCompanyModal({ open: true, company: r });
                            }}
                          >
                            <span className="hidden sm:inline">Edit</span>
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </Card>
      )}
      <CompanyModal open={companyModal.open} company={companyModal.company} onClose={() => setCompanyModal({ open: false, company: null })} />
    </>
  );
}
