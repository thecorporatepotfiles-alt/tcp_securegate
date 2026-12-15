import { useQuery } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import type { PersonRow } from '../lib/types';
import { paths } from '../lib/paths';
import { PERSON_TYPES, PERSON_TYPE_LABEL } from '../../../shared/constants';
import { ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, PageHeader, Pagination, SearchInput, Select, Avatar } from '../components/ui';
import { PersonStatusBadge, PresenceBadge } from '../components/status';
import { fmtDate, personSubline } from '../lib/format';

// People directory (residents, employees and site staff). Phase B2 owns the full rework (unit filter, person-type views).
const DEFAULTS = { q: '', status: '', presence: '', credential: '', personType: '', sort: 'name', dir: 'asc', locationId: '' };

export default function PersonnelPage() {
  const { can } = useAuth();
  const { locationId } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  const q = useQuery({
    queryKey: ['personnel', 'list', values, page, locationId],
    queryFn: () => api.get<Page<PersonRow>>('/personnel', { ...values, page, pageSize, locationId: values.locationId || locationId }),
  });

  return (
    <>
      <PageHeader
        eyebrow="Residents & units"
        title="People"
        subtitle="Residents, employees and site staff (synthetic records). Inside/outside status is derived from recorded gate events."
        actions={can('personnel.manage') && <ButtonLink to={paths.personNew} variant="primary" icon={<Plus className="size-4" />}>Add person</ButtonLink>}
      />
      <FilterBar>
        <SearchInput value={values.q} onChange={(v) => set({ q: v })} placeholder="Search name, member ID, unit or card no." />
        <Select aria-label="Status" value={values.status} onChange={(e) => set({ status: e.target.value })} className="w-auto" options={[{ value: '', label: 'All statuses' }, { value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} />
        <Select aria-label="Presence" value={values.presence} onChange={(e) => set({ presence: e.target.value })} className="w-auto" options={[{ value: '', label: 'Inside or outside' }, { value: 'INSIDE', label: 'Recorded inside' }, { value: 'OUTSIDE', label: 'Not inside' }]} />
        <Select aria-label="Person type" value={values.personType} onChange={(e) => set({ personType: e.target.value })} className="w-auto" placeholder="Residents, employees & staff" options={PERSON_TYPES.map((t) => ({ value: t, label: PERSON_TYPE_LABEL[t] }))} />
        <Select aria-label="Access card" value={values.credential} onChange={(e) => set({ credential: e.target.value })} className="w-auto" options={[{ value: '', label: 'Any access card' }, { value: 'ASSIGNED', label: 'Has an active card' }, { value: 'NONE', label: 'No active card' }]} />
      </FilterBar>
      <Card padded={false}>
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <DataTable
              loading={q.isFetching && !q.data}
              rows={q.data?.items ?? []}
              rowKey={(r) => r.id}
              rowHref={(r) => paths.person(r.id)}
              sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<Users className="size-5" />}
                  title="No people match these filters"
                  description="Clear the search or filters, or add a new synthetic record."
                  action={can('personnel.manage') ? <ButtonLink to={paths.personNew}>Add person</ButtonLink> : undefined}
                />
              }
              columns={[
                {
                  key: 'name',
                  header: 'Name',
                  sortKey: 'name',
                  render: (r) => (
                    <div className="flex items-center gap-3">
                      <Avatar name={r.fullName} size={34} />
                      <div className="min-w-0">
                        <div className="font-medium">{r.fullName}</div>
                        <div className="font-mono text-xs text-ink-3">{r.memberCode}</div>
                        {(r.unitCode ?? r.department) && <div className="text-xs text-ink-2 md:hidden">{r.unitCode ?? r.department}</div>}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'unit',
                  header: 'Unit / team',
                  sortKey: 'unit',
                  hideBelow: 'md',
                  render: (r) => (
                    <div>
                      <div>{r.unitCode ? [r.unitCode, r.unitOccupant].filter(Boolean).join(' · ') : (r.department ?? '—')}</div>
                      <div className="text-xs text-ink-3">{personSubline(r.personType, r.relationship ?? r.designation)}</div>
                    </div>
                  ),
                },
                { key: 'location', header: 'Site', sortKey: 'location', hideBelow: 'lg', render: (r) => r.locationName },
                { key: 'credential', header: 'Access card', hideBelow: 'lg', render: (r) => (r.activeCredential ? <span className="font-mono text-xs">{r.activeCredential}</span> : <span className="text-xs text-ink-3">None active</span>) },
                { key: 'presence', header: 'Recorded status', render: (r) => <div><PresenceBadge state={r.presenceState} />{r.presenceState === 'INSIDE' && r.presenceLocation && <div className="mt-0.5 text-xs text-ink-3">{r.presenceLocation}</div>}</div> },
                { key: 'status', header: 'Record', sortKey: 'status', hideBelow: 'sm', render: (r) => <div><PersonStatusBadge status={r.status} />{r.accessValidUntil && <div className="mt-0.5 text-xs text-ink-3">until {fmtDate(r.accessValidUntil)}</div>}</div> },
              ]}
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
