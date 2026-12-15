import { useQuery } from '@tanstack/react-query';
import { Plus, UserCheck } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { unitLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { VISIT_STATUSES, VISIT_STATUS_INFO } from '../../../shared/constants';
import { ButtonLink, Card, Checkbox, EmptyState, ErrorState, FilterBar, Input, PageHeader, Pagination, SearchInput, Select, Tabs } from '../components/ui';
import { UnitPicker } from '../components/UnitPicker';
import { VisitTable } from '../components/visitors/VisitTable';
import { useHostHome } from '../components/visitors/hostHome';

const DEFAULTS = { q: '', status: '', statusGroup: '', from: '', to: '', source: '', mine: '', unitId: '', unitCode: '', sort: 'expectedArrival', dir: 'desc', locationId: '' };

const GROUP_TABS = [
  { value: 'ALL', label: 'All' },
  { value: 'AWAITING_AUTHORIZATION', label: 'Awaiting approval' },
  { value: 'ACTIVE', label: 'Approved or inside' },
  { value: 'CLOSED', label: 'Past' },
] as const;
type GroupTab = (typeof GROUP_TABS)[number]['value'];

export default function VisitorsPage() {
  const { can, me } = useAuth();
  const { locationId, allowAll } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  const isHost = !!me?.user.unitId;
  const home = useHostHome(isHost);
  const q = useQuery({
    queryKey: ['visits', 'list', values, page, locationId],
    queryFn: () => {
      const { unitCode: _label, ...query } = values;
      return api.get<Page<Row>>('/visits', { ...query, unitId: isHost ? undefined : query.unitId, page, pageSize, locationId: values.locationId || locationId });
    },
    refetchInterval: 30_000,
  });
  const canCreate = can('visitors.create');
  const group: GroupTab = (values.statusGroup as GroupTab) || (values.status ? ('' as GroupTab) : 'ALL');
  const unitName = isHost ? unitLabel(home.data?.unit.code ?? me?.user.unitCode, home.data?.unit.occupantName) : null;
  const newLabel = isHost ? 'Invite a guest' : 'Register visitor';

  return (
    <>
      <PageHeader
        title={isHost ? 'My visitors' : 'Visitors'}
        subtitle={
          isHost
            ? `Guests of ${unitName}: your invites, walk-ins at the gate and past visits.`
            : can('visitors.view_all')
              ? 'Every visitor registered for the units at your sites, from invite to exit.'
              : 'Visits you host, registered or must approve.'
        }
        actions={
          canCreate && (
            <ButtonLink to={paths.visitorNew} variant="primary" icon={<Plus className="size-4" />}>
              {newLabel}
            </ButtonLink>
          )
        }
      />
      <Tabs<GroupTab> value={group} onChange={(v) => set({ statusGroup: v === 'ALL' ? '' : v, status: '' })} tabs={GROUP_TABS.map((t) => ({ value: t.value, label: t.label }))} />
      <FilterBar>
        <SearchInput className="max-sm:basis-full sm:min-w-[19.5rem]" value={values.q} onChange={(v) => set({ q: v })} placeholder={isHost ? 'Search visitor, company or reference' : 'Search visitor, unit or company'} />
        {!isHost && can('units.view') && (
          <UnitPicker
            compact
            label="Unit"
            locationId={values.locationId ? Number(values.locationId) : locationId}
            placeholder="Unit, e.g. A-1204"
            value={values.unitId ? { id: Number(values.unitId), code: values.unitCode || `#${values.unitId}` } : null}
            onChange={(u) => set(u ? { unitId: String(u.id), unitCode: u.code } : { unitId: '', unitCode: '' })}
          />
        )}
        <Select aria-label="Status" className="w-auto max-w-[220px]" value={values.status} onChange={(e) => set({ status: e.target.value, statusGroup: '' })}>
          <option value="">Any status</option>
          {VISIT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {VISIT_STATUS_INFO[s].label}
            </option>
          ))}
        </Select>
        <Input aria-label="From date" type="date" className="w-auto" value={values.from} onChange={(e) => set({ from: e.target.value })} title="Visit date from" />
        <Input aria-label="To date" type="date" className="w-auto" value={values.to} onChange={(e) => set({ to: e.target.value })} title="Visit date to" />
        <Select
          aria-label="Source"
          className="w-auto"
          value={values.source}
          onChange={(e) => set({ source: e.target.value })}
          options={[
            { value: '', label: 'Invites and walk-ins' },
            { value: 'PRE_REGISTERED', label: 'Invited in advance' },
            { value: 'WALK_IN', label: 'Walk-in at the gate' },
          ]}
        />
        {!isHost && can('visitors.view_all') && canCreate && (
          <div className="px-1">
            <Checkbox label="Only mine" checked={values.mine === 'true'} onChange={(v) => set({ mine: v ? 'true' : '' })} />
          </div>
        )}
      </FilterBar>
      <Card padded={false}>
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <VisitTable
              loading={q.isFetching && !q.data}
              rows={q.data?.items ?? []}
              showLocation={allowAll && !locationId}
              showUnit={!isHost}
              sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<UserCheck className="size-5" />}
                  title={isHost ? 'No visitors here yet' : 'No visits match these filters'}
                  description={
                    isHost
                      ? 'Invite a guest and the pass is ready to share. Walk-ins at the gate also appear here.'
                      : canCreate
                        ? 'Clear the filters, or register a visitor for a unit.'
                        : 'Clear the search or filters to see more visits.'
                  }
                  action={canCreate ? <ButtonLink to={paths.visitorNew}>{newLabel}</ButtonLink> : undefined}
                />
              }
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
