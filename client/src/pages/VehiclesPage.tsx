import { useQuery } from '@tanstack/react-query';
import { CarFront, Plus } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { fmtDate, fmtDateTime, unitLabel, vehicleCategoryLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { VEHICLE_AUTH_INFO, VEHICLE_AUTH_STATUSES, VEHICLE_OWNER_TYPES } from '../../../shared/constants';
import { ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, PageHeader, Pagination, SearchInput, Select } from '../components/ui';
import { PresenceBadge, VehicleAuthBadge } from '../components/status';
import { UnitPicker } from '../components/UnitPicker';
import { UnitLink, useUnitOccupants } from '../components/people/unitSummary';
import { FILTER_SELECT, FILTER_UNIT, vehicleOwnerTypeLabel } from '../components/people/peopleText';

// unitCode only labels the unit chip; the server filters by unitId.
const DEFAULTS = { q: '', category: '', authorizationStatus: '', presence: '', ownerType: '', unitId: '', unitCode: '', sort: '', dir: 'desc', locationId: '' };

/** "Slot B1-059" */
const slotText = (slot?: string | null) => (slot ? `Slot ${slot}` : null);

/** Vehicle register: residents’ and employees’ vehicles with their unit and parking slot, plus site, staff, visitor and delivery vehicles. */
export default function VehiclesPage() {
  const { can, me } = useAuth();
  const { locationId } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const { unitCode, ...filters } = values;
  const pageSize = 25;
  const categories = me?.options.vehicleCategories ?? [];
  const siteId = filters.locationId ? Number(filters.locationId) : locationId;
  const query = { ...filters, page, pageSize, locationId: siteId ?? undefined };
  const q = useQuery({
    queryKey: ['vehicles', 'list', query],
    queryFn: () => api.get<Page<Row>>('/vehicles', query),
  });
  const newLink = filters.unitId
    ? `${paths.vehicles}/new?${new URLSearchParams({ unitId: filters.unitId, ...(unitCode ? { unitCode } : {}) }).toString()}`
    : `${paths.vehicles}/new`;
  const showSite = siteId == null;
  // Vehicle rows carry the unit code only; the occupant comes from the site's units ("A-1204 · Mehta family").
  const occupants = useUnitOccupants(siteId).data ?? {};
  const unitText = (r: Row) => (r.unitCode ? unitLabel(r.unitCode, occupants[r.unitId]) : null);

  return (
    <>
      <PageHeader
        eyebrow="Vehicles & deliveries"
        title="Vehicles"
        subtitle="Residents’ and employees’ vehicles with their unit and parking slot, plus site, staff, visitor and delivery vehicles. Guards check plates against this register; there is no automatic number-plate recognition."
        actions={
          can('vehicles.manage') && (
            <ButtonLink to={newLink} variant="primary" icon={<Plus className="size-4" />}>
              Register vehicle
            </ButtonLink>
          )
        }
      />
      <FilterBar>
        <SearchInput value={filters.q} onChange={(v) => set({ q: v })} placeholder="Plate, owner, unit or slot" className="sm:min-w-[260px]" />
        {can('units.view') && (
          <UnitPicker
            compact
            className={FILTER_UNIT}
            label="Unit"
            locationId={siteId}
            placeholder="Unit, e.g. A-1204"
            value={filters.unitId ? { id: Number(filters.unitId), code: unitCode || `Unit ${filters.unitId}` } : null}
            onChange={(u) => set(u ? { unitId: String(u.id), unitCode: u.code } : { unitId: '', unitCode: '' })}
          />
        )}
        <Select
          aria-label="Owner type"
          className={FILTER_SELECT}
          value={filters.ownerType}
          onChange={(e) => set({ ownerType: e.target.value })}
          placeholder="Any owner type"
          options={VEHICLE_OWNER_TYPES.map((o) => ({ value: o, label: vehicleOwnerTypeLabel(o) }))}
        />
        <Select
          aria-label="Category"
          className={FILTER_SELECT}
          value={filters.category}
          onChange={(e) => set({ category: e.target.value })}
          placeholder="All categories"
          options={categories.map((c) => ({ value: c.code, label: c.label }))}
        />
        <Select
          aria-label="Authorization"
          className={FILTER_SELECT}
          value={filters.authorizationStatus}
          onChange={(e) => set({ authorizationStatus: e.target.value })}
          placeholder="All statuses"
          options={VEHICLE_AUTH_STATUSES.map((s) => ({ value: s, label: VEHICLE_AUTH_INFO[s].label }))}
        />
        <Select
          aria-label="Inside or outside"
          className={FILTER_SELECT}
          value={filters.presence}
          onChange={(e) => set({ presence: e.target.value })}
          options={[
            { value: '', label: 'Inside or outside' },
            { value: 'INSIDE', label: 'Recorded inside' },
            { value: 'OUTSIDE', label: 'Not inside' },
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
              rowHref={(r) => paths.vehicle(r.id)}
              sort={{ key: filters.sort, dir: filters.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<CarFront className="size-5" />}
                  title="No vehicles match"
                  description="Clear the filters, or register a vehicle. Guards can also add an unregistered vehicle at the gate; it then waits for review."
                  action={can('vehicles.manage') ? <ButtonLink to={newLink}>Register vehicle</ButtonLink> : undefined}
                />
              }
              columns={[
                {
                  key: 'registration',
                  header: 'Registration',
                  sortKey: 'registration',
                  render: (r) => (
                    <div className="min-w-0">
                      <div className="font-mono text-[13px] font-semibold tracking-wide whitespace-nowrap">{r.registration}</div>
                      <div className="text-xs text-ink-3">{[vehicleCategoryLabel(r.category, categories), r.makeModel, r.colour].filter(Boolean).join(' · ')}</div>
                      {/* Phones: owner, unit and slot sit under the plate, as their columns are hidden. */}
                      <div className="text-xs text-ink-2 md:hidden">{[unitText(r) ?? r.ownerDisplay, slotText(r.parkingSlot)].filter(Boolean).join(' · ')}</div>
                    </div>
                  ),
                },
                {
                  key: 'owner',
                  header: 'Owner',
                  hideBelow: 'md',
                  render: (r) => (
                    <div className="min-w-0">
                      <div>{r.ownerDisplay ?? '—'}</div>
                      <div className="text-xs text-ink-3">{vehicleOwnerTypeLabel(r.ownerType)}</div>
                    </div>
                  ),
                },
                {
                  key: 'unit',
                  header: 'Unit & parking',
                  hideBelow: 'md',
                  render: (r) =>
                    r.unitCode || r.parkingSlot ? (
                      <div className="min-w-0">
                        {r.unitCode ? (
                          <UnitLink id={r.unitId} code={r.unitCode} occupant={occupants[r.unitId]} className="font-normal" />
                        ) : (
                          <span className="text-ink-3">No unit</span>
                        )}
                        {r.parkingSlot && <div className="text-xs text-ink-3">{slotText(r.parkingSlot)}</div>}
                      </div>
                    ) : (
                      <span className="text-ink-3">{r.ownerType === 'PERSONNEL' ? <span className="text-xs">No unit</span> : <span aria-label="None">—</span>}</span>
                    ),
                },
                ...(showSite ? [{ key: 'location', header: 'Site', hideBelow: 'lg' as const, render: (r: Row) => r.locationName }] : []),
                {
                  key: 'auth',
                  header: 'Authorization',
                  render: (r) => (
                    <div>
                      <VehicleAuthBadge status={r.authorizationStatus} />
                      {r.authorizedUntil && <div className="mt-0.5 text-xs text-ink-3">until {fmtDate(r.authorizedUntil)}</div>}
                    </div>
                  ),
                },
                {
                  key: 'presence',
                  header: 'Recorded status',
                  sortKey: 'presenceSince',
                  hideBelow: 'sm',
                  render: (r) => (
                    <div>
                      <PresenceBadge state={r.presenceState} />
                      {r.presenceState === 'INSIDE' && <div className="mt-0.5 text-xs whitespace-nowrap text-ink-3">since {fmtDateTime(r.presenceSince)}</div>}
                    </div>
                  ),
                },
              ]}
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
