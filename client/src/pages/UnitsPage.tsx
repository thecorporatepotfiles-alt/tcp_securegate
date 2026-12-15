import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { shortSiteName, unitTypeLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { UnitBlock, UnitListItem } from '../lib/types';
import { UNIT_STATUSES, UNIT_STATUS_INFO, UNIT_TYPES, UNIT_TYPE_LABEL } from '../../../shared/constants';
import { Button, ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, PageHeader, Pagination, SearchInput, Select, cx } from '../components/ui';
import { UnitStatusBadge } from '../components/status';
import { OccupancyOverview } from '../components/units/OccupancyOverview';

const DEFAULTS = { q: '', block: '', unitType: '', status: '', sort: 'code', dir: 'asc' };
const PAGE_SIZE = 50;

/** "2 accounts", or "None" (the gate then confirms visitors by intercom or phone). */
function HostsCell({ count }: { count: number }) {
  if (count > 0) return <span className="text-ink">{count === 1 ? '1 account' : `${count} accounts`}</span>;
  return (
    <span className="text-ink-3" title="No app account: the gate confirms visitors by intercom or phone">
      None
    </span>
  );
}

/**
 * Units directory: flats, villas, offices and shops with their occupants and how many people, app
 * accounts, vehicles and staff are linked to each. Filters: site (the site switcher), block, type, status.
 */
export default function UnitsPage() {
  const { can } = useAuth();
  const { locationId, setLocationId, locations, allowAll } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const sites = locations.filter((l) => l.kind !== 'HQ');
  const site = locations.find((l) => l.id === locationId) ?? null;
  const officeSelected = site?.kind === 'HQ';
  const scopeId = officeSelected ? null : locationId;

  // A block belongs to one site: changing the site clears it.
  const lastSite = useRef(locationId);
  useEffect(() => {
    if (lastSite.current !== locationId) {
      // The first site set on arrival (from the saved choice) keeps a block given in the link.
      const switched = lastSite.current != null;
      lastSite.current = locationId;
      if (switched && values.block) set({ block: '' });
    }
  }, [locationId, values.block, set]);

  const q = useQuery({
    queryKey: ['units', 'list', values, page, scopeId],
    queryFn: () => api.get<Page<UnitListItem>>('/units', { ...values, page, pageSize: PAGE_SIZE, locationId: scopeId ?? undefined }),
    enabled: !officeSelected,
    placeholderData: (prev) => prev,
  });
  const blocks = useQuery({
    queryKey: ['units', 'blocks', scopeId],
    queryFn: () => api.get<UnitBlock[]>('/units/blocks', { locationId: scopeId ?? undefined }),
    enabled: scopeId != null,
    staleTime: 300_000,
  });
  const blockOptions = (blocks.data ?? []).filter((b) => b.locationId == null || b.locationId === scopeId).map((b) => ({ value: b.block, label: `${b.block} (${b.units})` }));
  const filtered = !!(values.q || values.block || values.unitType || values.status);
  const manage = can('units.manage');
  const showSite = scopeId == null && sites.length > 1;
  const guardView = !can('personnel.view');

  return (
    <>
      <PageHeader
        eyebrow="Residents & units"
        title="Units"
        subtitle={
          guardView
            ? 'Find a flat, villa, office or shop by number or occupant, and see whether it has an app account to answer for visitors.'
            : 'Flats, villas, offices and shops with their occupants, app accounts, people, vehicles and staff.'
        }
        actions={
          manage && (
            <ButtonLink to={scopeId ? `${paths.unitNew}?locationId=${scopeId}` : paths.unitNew} variant="primary" icon={<Plus className="size-4" />}>
              Add unit
            </ButtonLink>
          )
        }
      />
      {officeSelected ? (
        <Card>
          <EmptyState
            icon={<Building2 className="size-6" />}
            title="The management office has no units"
            description="Units belong to a site. Choose a site, or all sites, to see its flats, villas, offices and shops."
            action={allowAll ? <Button onClick={() => setLocationId(null)}>Show all sites</Button> : undefined}
          />
        </Card>
      ) : (
        <>
          <OccupancyOverview
            locationId={scopeId}
            sites={sites}
            block={values.block}
            onPickBlock={(block) => set({ block })}
            onPickSite={(id) => setLocationId(id)}
          />
          <FilterBar>
            <SearchInput value={values.q} onChange={(v) => set({ q: v })} placeholder="Unit number or occupant" className="sm:max-w-[260px]" />
            {allowAll && sites.length > 1 && (
              <Select
                aria-label="Site"
                className="w-auto max-w-[240px]"
                value={scopeId ?? ''}
                onChange={(e) => setLocationId(e.target.value ? Number(e.target.value) : null)}
                options={[{ value: '', label: 'All sites' }, ...sites.map((s) => ({ value: s.id, label: shortSiteName(s.name) }))]}
              />
            )}
            {scopeId != null && blockOptions.length > 0 && (
              <Select aria-label="Block" className="w-auto" value={values.block} onChange={(e) => set({ block: e.target.value })} placeholder="All blocks" options={blockOptions} />
            )}
            <Select aria-label="Unit type" className="w-auto" value={values.unitType} onChange={(e) => set({ unitType: e.target.value })} placeholder="All types" options={UNIT_TYPES.map((t) => ({ value: t, label: UNIT_TYPE_LABEL[t] }))} />
            <Select
              aria-label="Status"
              className="w-auto"
              value={values.status}
              onChange={(e) => set({ status: e.target.value })}
              placeholder="Occupied or vacant"
              options={UNIT_STATUSES.map((s) => ({ value: s, label: UNIT_STATUS_INFO[s].label }))}
            />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={() => set({ q: '', block: '', unitType: '', status: '' })}>
                Clear filters
              </Button>
            )}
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
                  rowHref={(r) => paths.unit(r.id)}
                  sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
                  onSort={(sort, dir) => set({ sort, dir })}
                  empty={
                    <EmptyState
                      icon={<Building2 className="size-5" />}
                      title={filtered ? 'No units match these filters' : 'No units yet'}
                      description={filtered ? 'Clear the search or filters to see more units.' : manage ? 'Add the flats, villas, offices or shops of this site.' : 'The site office adds units here.'}
                      action={
                        filtered ? (
                          <Button onClick={() => set({ q: '', block: '', unitType: '', status: '' })}>Clear filters</Button>
                        ) : manage ? (
                          <ButtonLink to={paths.unitNew}>Add unit</ButtonLink>
                        ) : undefined
                      }
                    />
                  }
                  columns={[
                    {
                      key: 'unit',
                      header: 'Unit',
                      sortKey: 'code',
                      render: (r) => (
                        <div className="min-w-0">
                          <div className="font-semibold whitespace-nowrap text-ink">{r.code}</div>
                          <div className={cx('text-[13px]', r.occupantName ? 'text-ink-2' : 'text-ink-3')}>{r.occupantName ?? 'No occupant recorded'}</div>
                          {showSite && <div className="text-xs text-ink-3 lg:hidden">{shortSiteName(r.locationName)}</div>}
                          <div className="text-xs text-ink-3 md:hidden">
                            {[unitTypeLabel(r.unitType), r.block].join(' · ')}
                            <span className="sm:hidden"> · {r.hostCount ? `${r.hostCount} app account${r.hostCount === 1 ? '' : 's'}` : 'No app account'}</span>
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'block',
                      header: 'Block',
                      sortKey: 'block',
                      hideBelow: 'md',
                      render: (r) => (
                        <div className="whitespace-nowrap">
                          <div>{r.block}</div>
                          {r.floor != null && r.unitType !== 'VILLA' && <div className="text-xs text-ink-3">Floor {r.floor}</div>}
                        </div>
                      ),
                    },
                    { key: 'type', header: 'Type', sortKey: 'unitType', hideBelow: 'md', render: (r) => unitTypeLabel(r.unitType) },
                    ...(showSite ? [{ key: 'site', header: 'Site', sortKey: 'location', hideBelow: 'lg' as const, render: (r: UnitListItem) => shortSiteName(r.locationName) }] : []),
                    { key: 'people', header: 'People', hideBelow: 'sm', align: 'right', render: (r) => <span className="tabular-nums">{r.peopleCount}</span> },
                    { key: 'hosts', header: 'App accounts', hideBelow: 'sm', render: (r) => <HostsCell count={r.hostCount} /> },
                    { key: 'vehicles', header: 'Vehicles', hideBelow: 'lg', align: 'right', render: (r) => <span className="tabular-nums">{r.vehicleCount}</span> },
                    { key: 'staff', header: 'Staff & vendors', hideBelow: 'lg', align: 'right', render: (r) => <span className="tabular-nums">{r.staffCount}</span> },
                    { key: 'status', header: 'Status', sortKey: 'status', render: (r) => <UnitStatusBadge status={r.status} /> },
                  ]}
                />
                {q.data && q.data.total > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />}
              </>
            )}
          </Card>
        </>
      )}
    </>
  );
}
