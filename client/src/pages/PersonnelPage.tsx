import { useQueries, useQuery } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import type { PersonRow } from '../lib/types';
import { paths } from '../lib/paths';
import type { PersonType } from '../../../shared/constants';
import { ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, PageHeader, Pagination, SearchInput, Select, Avatar, Tabs } from '../components/ui';
import { PersonStatusBadge, PresenceBadge } from '../components/status';
import { UnitPicker } from '../components/UnitPicker';
import { fmtDate, personSubline, personTypeLabel, unitLabel } from '../lib/format';
import { UnitLink } from '../components/people/unitSummary';
import { FILTER_SELECT, FILTER_UNIT, PERSON_TYPE_TABS } from '../components/people/peopleText';

// unitCode only labels the unit chip; the server filters by unitId.
const DEFAULTS = { q: '', status: '', presence: '', credential: '', personType: '', department: '', unitId: '', unitCode: '', sort: 'name', dir: 'asc', locationId: '' };
const PAGE_SIZE = 25;

const EMPTY_TITLE: Record<string, string> = {
  '': 'No people match these filters',
  RESIDENT: 'No residents match these filters',
  EMPLOYEE: 'No employees match these filters',
  SITE_STAFF: 'No site staff match these filters',
};

/** People directory: residents, employees and site staff, with a tab per type and unit and team filters. */
export default function PersonnelPage() {
  const { can } = useAuth();
  const { locationId } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const { unitCode, personType, ...rest } = values;
  const type = personType as '' | PersonType;
  const siteId = rest.locationId ? Number(rest.locationId) : locationId;
  // Unit and team only apply to the types that have them; a stale value in the URL is ignored.
  const showUnit = type !== 'SITE_STAFF' && can('units.view');
  const showTeam = type === '' || type === 'SITE_STAFF';
  /** The filters a tab applies: site staff have no unit, residents and employees no site team. */
  const filtersFor = (t: '' | PersonType) => ({
    q: rest.q,
    status: rest.status,
    presence: rest.presence,
    credential: rest.credential,
    unitId: t === 'SITE_STAFF' ? '' : rest.unitId,
    department: t === '' || t === 'SITE_STAFF' ? rest.department : '',
    locationId: siteId ?? undefined,
    personType: t,
  });
  const base = filtersFor(type);

  const q = useQuery({
    queryKey: ['personnel', 'list', base, rest.sort, rest.dir, page],
    queryFn: () => api.get<Page<PersonRow>>('/personnel', { ...base, sort: rest.sort, dir: rest.dir, page, pageSize: PAGE_SIZE }),
  });
  // One count per tab, with the filters that tab would apply, so each tab says how many it holds.
  const counts = useQueries({
    queries: PERSON_TYPE_TABS.map((t) => {
      const f = filtersFor(t.value);
      return {
        queryKey: ['personnel', 'count', f],
        queryFn: () => api.get<Page<PersonRow>>('/personnel', { ...f, page: 1, pageSize: 1 }),
        staleTime: 30_000,
      };
    }),
  });
  const teams = useQuery({
    queryKey: ['personnel', 'departments'],
    queryFn: () => api.get<string[]>('/personnel/departments'),
    enabled: showTeam,
    staleTime: 300_000,
  });
  const teamOptions = [...new Set([...(teams.data ?? []), ...(rest.department ? [rest.department] : [])])].map((d) => ({ value: d, label: d }));

  const newLink = (() => {
    const p = new URLSearchParams();
    if (type) p.set('personType', type);
    if (showUnit && rest.unitId) {
      p.set('unitId', rest.unitId);
      if (unitCode) p.set('unitCode', unitCode);
    }
    const s = p.toString();
    return s ? `${paths.personNew}?${s}` : paths.personNew;
  })();
  const showSite = siteId == null;

  return (
    <>
      <PageHeader
        eyebrow="Residents & units"
        title="People"
        subtitle="Residents, employees and site staff registered at your sites. Inside or outside is derived from recorded gate events."
        actions={
          can('personnel.manage') && (
            <ButtonLink to={newLink} variant="primary" icon={<Plus className="size-4" />}>
              Add person
            </ButtonLink>
          )
        }
      />
      <Tabs
        value={type}
        onChange={(v) => set({ personType: v, ...(v === 'SITE_STAFF' ? { unitId: '', unitCode: '' } : {}), ...(v === 'RESIDENT' || v === 'EMPLOYEE' ? { department: '' } : {}) })}
        tabs={PERSON_TYPE_TABS.map((t, i) => ({ value: t.value, label: t.label, count: counts[i].data?.total }))}
      />
      <FilterBar>
        <SearchInput value={rest.q} onChange={(v) => set({ q: v })} placeholder="Name, member ID, unit or card no." />
        {showUnit && (
          <UnitPicker
            compact
            className={FILTER_UNIT}
            label="Unit"
            locationId={siteId}
            placeholder="Unit, e.g. A-1204"
            value={rest.unitId ? { id: Number(rest.unitId), code: unitCode || `Unit ${rest.unitId}` } : null}
            onChange={(u) => set(u ? { unitId: String(u.id), unitCode: u.code } : { unitId: '', unitCode: '' })}
          />
        )}
        {showTeam && teamOptions.length > 0 && (
          <Select
            aria-label="Team"
            className={FILTER_SELECT}
            value={rest.department}
            onChange={(e) => set({ department: e.target.value })}
            placeholder="All teams"
            options={teamOptions}
          />
        )}
        <Select
          aria-label="Record status"
          value={rest.status}
          onChange={(e) => set({ status: e.target.value })}
          className={FILTER_SELECT}
          options={[
            { value: '', label: 'Active & inactive' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
        <Select
          aria-label="Inside or outside"
          value={rest.presence}
          onChange={(e) => set({ presence: e.target.value })}
          className={FILTER_SELECT}
          options={[
            { value: '', label: 'Inside or outside' },
            { value: 'INSIDE', label: 'Recorded inside' },
            { value: 'OUTSIDE', label: 'Not inside' },
          ]}
        />
        <Select
          aria-label="Access card"
          value={rest.credential}
          onChange={(e) => set({ credential: e.target.value })}
          className={FILTER_SELECT}
          options={[
            { value: '', label: 'Any access card' },
            { value: 'ASSIGNED', label: 'Has an active card' },
            { value: 'NONE', label: 'No active card' },
          ]}
        />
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
              sort={{ key: rest.sort, dir: rest.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<Users className="size-5" />}
                  title={EMPTY_TITLE[type] ?? EMPTY_TITLE['']}
                  description="Clear the search or filters, or add a new record (fictional data only)."
                  action={can('personnel.manage') ? <ButtonLink to={newLink}>Add person</ButtonLink> : undefined}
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
                        {/* Phones: the unit (or a site staff member's team) sits under the name, as the unit column is hidden. */}
                        <div className="text-xs text-ink-2 md:hidden">
                          {r.unitCode ? unitLabel(r.unitCode, r.unitOccupant) : [r.department, personTypeLabel(r.personType)].filter(Boolean).join(' · ')}
                        </div>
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
                    <div className="min-w-0">
                      {r.unitCode ? <UnitLink id={r.unitId} code={r.unitCode} occupant={r.unitOccupant} className="font-normal" /> : <div>{r.department ?? '—'}</div>}
                      <div className="text-xs text-ink-3">{personSubline(r.personType, r.relationship)}</div>
                    </div>
                  ),
                },
                ...(showSite ? [{ key: 'location', header: 'Site', sortKey: 'location', hideBelow: 'lg' as const, render: (r: PersonRow) => r.locationName }] : []),
                {
                  key: 'credential',
                  header: 'Access card',
                  hideBelow: 'lg',
                  render: (r) =>
                    r.activeCredential ? (
                      <span className="font-mono text-xs whitespace-nowrap">{r.activeCredential}</span>
                    ) : (
                      <span className="text-xs text-ink-3">None active</span>
                    ),
                },
                {
                  key: 'presence',
                  header: 'Recorded status',
                  render: (r) => (
                    <div>
                      <PresenceBadge state={r.presenceState} />
                      {r.presenceState === 'INSIDE' && r.presenceLocation && showSite && <div className="mt-0.5 hidden text-xs text-ink-3 sm:block">{r.presenceLocation}</div>}
                    </div>
                  ),
                },
                {
                  key: 'status',
                  header: 'Record',
                  sortKey: 'status',
                  hideBelow: 'sm',
                  render: (r) => (
                    <div>
                      <PersonStatusBadge status={r.status} />
                      {r.accessValidUntil && <div className="mt-0.5 text-xs text-ink-3">until {fmtDate(r.accessValidUntil)}</div>}
                    </div>
                  ),
                },
              ]}
            />
            {q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
