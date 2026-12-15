import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Package, PackagePlus, Plus } from 'lucide-react';
import { api, type Page } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { useListParams } from '../lib/useListParams';
import { deliveryCategoryLabel, fmtDateTime, unitLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { DELIVERY_STATUSES, DELIVERY_STATUS_INFO } from '../../../shared/constants';
import { Button, ButtonLink, Card, DataTable, EmptyState, ErrorState, FilterBar, Input, Notice, PageHeader, Pagination, SearchInput, Select, Tabs } from '../components/ui';
import { DeliveryStatusBadge, UnitChip } from '../components/status';
import { UnitPicker } from '../components/UnitPicker';
import { ExpectDeliveryDialog } from '../components/home/ExpectDeliveryDialog';
import { useHostHome } from '../components/visitors/hostHome';
import { DELIVERY_VIEWS, courierText, deliveryViewQuery, isHeld, isUnknownCourier, type DeliveryView } from '../components/deliveries/deliveryText';

const DEFAULTS = { view: '', q: '', status: '', category: '', from: '', to: '', mine: '', unitId: '', unitCode: '', sort: '', dir: 'desc', locationId: '' };

export default function DeliveriesPage() {
  const { can, me } = useAuth();
  const { locationId, allowAll } = useLocationScope();
  const { values, set, page, setPage } = useListParams(DEFAULTS);
  const pageSize = 25;
  const isHost = !!me?.user.unitId;
  const home = useHostHome(isHost);
  const [expecting, setExpecting] = useState(false);
  const fullRegister = can('deliveries.view', 'deliveries.manage');
  const categories = me?.options.deliveryCategories;
  const view: DeliveryView | '' = values.status ? '' : ((values.view as DeliveryView) || 'ALL');
  const q = useQuery({
    queryKey: ['deliveries', 'list', values, page, locationId],
    queryFn: () =>
      api.get<Page<Row>>('/deliveries', {
        ...(values.status ? { status: values.status } : deliveryViewQuery(values.view)),
        q: values.q,
        category: values.category,
        from: values.from,
        to: values.to,
        mine: values.mine || undefined,
        unitId: isHost ? undefined : values.unitId,
        sort: values.sort,
        dir: values.dir,
        page,
        pageSize,
        locationId: values.locationId || locationId,
      }),
    refetchInterval: 30_000,
  });
  const homeUnit = home.data?.unit;
  const heldCount = (home.data?.deliveriesAtGate ?? []).filter((d) => isHeld(d)).length;
  const showUnit = !isHost;
  const showSite = allowAll && !locationId;
  const canExpect = isHost && can('deliveries.acknowledge') && !!homeUnit;

  return (
    <>
      <PageHeader
        title={isHost ? 'My deliveries' : 'Deliveries'}
        subtitle={
          isHost
            ? `Parcels and deliveries for ${unitLabel(homeUnit?.code ?? me?.user.unitCode, homeUnit?.occupantName)}. Open one to allow it to your door, leave it at the gate or decline it.`
            : fullRegister
              ? 'Courier, food and supplier deliveries by unit, from arrival to collection. Allowing a delivery in is not proof of inspection or acceptance.'
              : 'Deliveries addressed to you or that you sponsor.'
        }
        actions={
          <>
            {canExpect && (
              <Button variant="primary" icon={<PackagePlus className="size-4" />} onClick={() => setExpecting(true)}>
                Expect a delivery
              </Button>
            )}
            {can('deliveries.manage') && (
              <ButtonLink to={paths.deliveryNew} variant="primary" icon={<Plus className="size-4" />}>
                Register expected delivery
              </ButtonLink>
            )}
          </>
        }
      />
      {isHost && heldCount > 0 && (
        <Notice tone="warning" className="mb-4" title={heldCount === 1 ? '1 parcel is waiting at the gate' : `${heldCount} parcels are waiting at the gate`}>
          Pick {heldCount === 1 ? 'it' : 'them'} up at the gate; the guard marks {heldCount === 1 ? 'it' : 'them'} collected, or you can from the delivery.
        </Notice>
      )}
      <Tabs<DeliveryView> value={view as DeliveryView} onChange={(v) => set({ view: v === 'ALL' ? '' : v, status: '' })} tabs={DELIVERY_VIEWS.map((t) => ({ value: t.value, label: t.label }))} />
      <FilterBar>
        <SearchInput className="max-sm:basis-full sm:min-w-[20rem]" value={values.q} onChange={(v) => set({ q: v })} placeholder={isHost ? 'Search company, courier or reference' : 'Search unit, company or courier'} />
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
        {!isHost && (
          <Select aria-label="Status" className="w-auto" value={values.status} onChange={(e) => set({ status: e.target.value, view: '' })} placeholder="Any status" options={DELIVERY_STATUSES.map((s) => ({ value: s, label: DELIVERY_STATUS_INFO[s].label }))} />
        )}
        <Select aria-label="Category" className="w-auto" value={values.category} onChange={(e) => set({ category: e.target.value })} placeholder="All categories" options={(categories ?? []).map((c) => ({ value: c.code, label: c.label }))} />
        <Input aria-label="From date" type="date" className="w-auto" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        <Input aria-label="To date" type="date" className="w-auto" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        {!isHost && fullRegister && can('deliveries.acknowledge') && (
          <Select
            aria-label="Scope"
            className="w-auto"
            value={values.mine}
            onChange={(e) => set({ mine: e.target.value })}
            options={[
              { value: '', label: 'All deliveries' },
              { value: 'true', label: 'Addressed to me' },
            ]}
          />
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
              rowHref={(r) => paths.delivery(r.id)}
              sort={{ key: values.sort, dir: values.dir as 'asc' | 'desc' }}
              onSort={(sort, dir) => set({ sort, dir })}
              empty={
                <EmptyState
                  icon={<Package className="size-5" />}
                  title={isHost ? 'No deliveries here' : 'No deliveries match'}
                  description={
                    isHost
                      ? 'Deliveries for your unit appear here when the gate registers them. Expecting one? Tell the gate in advance.'
                      : fullRegister
                        ? 'Clear the filters. The gate registers arrivals; the site office can register expected deliveries.'
                        : 'Deliveries addressed to you appear here once registered.'
                  }
                  action={
                    canExpect ? (
                      <Button onClick={() => setExpecting(true)}>Expect a delivery</Button>
                    ) : can('deliveries.manage') ? (
                      <ButtonLink to={paths.deliveryNew}>Register expected delivery</ButtonLink>
                    ) : undefined
                  }
                />
              }
              columns={[
                {
                  key: 'company',
                  header: 'Delivery',
                  sortKey: 'company',
                  render: (r) => (
                    <div className="min-w-0">
                      <div className="font-medium break-words">{r.company}</div>
                      <div className="text-xs text-ink-3">
                        {deliveryCategoryLabel(r.category, categories)}
                        {r.itemCount ? ` · ${r.itemCount} item${r.itemCount === 1 ? '' : 's'}` : ''}
                      </div>
                      {showUnit && r.recipientUnitCode && <div className="text-xs font-medium whitespace-nowrap text-ink-2 md:hidden">{r.recipientUnitCode}</div>}
                      <div className="text-xs text-ink-3 sm:hidden">{whenText(r)}</div>
                    </div>
                  ),
                },
                ...(showUnit
                  ? [
                      {
                        key: 'unit',
                        header: 'Unit',
                        sortKey: 'unit',
                        hideBelow: 'md' as const,
                        render: (r: Row) =>
                          r.recipientUnitCode ? (
                            <div className="max-w-[220px]">
                              <UnitChip code={r.recipientUnitCode} occupant={r.recipientUnitOccupant} />
                            </div>
                          ) : (
                            <div className="max-w-[200px] text-[13px]">
                              <div className="truncate">{r.recipientUserName ?? r.recipientName ?? '—'}</div>
                              <div className="truncate text-xs text-ink-3">{r.recipientDepartment}</div>
                            </div>
                          ),
                      },
                    ]
                  : []),
                {
                  key: 'courier',
                  header: 'Courier',
                  hideBelow: 'lg',
                  render: (r) => (
                    <div>
                      <div className={isUnknownCourier(r.courierName) ? 'text-ink-3' : undefined}>{courierText(r)}</div>
                      <div className="text-xs text-ink-3">
                        <span className="font-mono">{r.reference}</span>
                        {r.vehicleRegistration ? <span className="font-mono"> · {r.vehicleRegistration}</span> : null}
                      </div>
                    </div>
                  ),
                },
                { key: 'arrivedAt', header: 'When', sortKey: 'arrivedAt', hideBelow: 'sm', render: (r) => <span className="text-[13px] whitespace-nowrap">{whenText(r)}</span> },
                { key: 'status', header: 'Status', sortKey: 'status', render: (r) => <DeliveryStatusBadge status={r.status} heldAtGate={r.heldAtGate} collectedAt={r.collectedAt} /> },
                ...(showSite ? [{ key: 'location', header: 'Site', hideBelow: 'lg' as const, render: (r: Row) => r.locationName }] : []),
              ]}
            />
            {q.data && <Pagination page={page} pageSize={pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      {canExpect && homeUnit && <ExpectDeliveryDialog open={expecting} onClose={() => setExpecting(false)} unit={{ floor: null, status: 'OCCUPIED', parkingSlots: null, ...homeUnit }} />}
    </>
  );
}

/** "Collected 15 Dec, 10:20", "Arrived …", "Expected …" for a delivery row. */
function whenText(r: Row): string {
  if (r.collectedAt) return `Collected ${fmtDateTime(r.collectedAt)}`;
  if (r.arrivedAt) return fmtDateTime(r.arrivedAt);
  if (r.expectedAt) return `Expected ${fmtDateTime(r.expectedAt)}`;
  return r.status === 'EXPECTED' ? 'Expected' : '—';
}
