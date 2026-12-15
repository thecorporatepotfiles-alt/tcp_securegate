import type { ReactNode } from 'react';
import { UserCheck } from 'lucide-react';
import { fmtDate, fmtTime } from '../../lib/format';
import { paths } from '../../lib/paths';
import type { Row } from '../../lib/types';
import { Avatar, DataTable, EmptyState, Pill, type Column } from '../ui';
import { UnitChip, VisitStatusBadge } from '../status';
import { decisionRouteShort } from './visitText';
import { keepCodes } from './keepCodes';

/**
 * Columns of a visit list. On phones only the visitor, the time and the status show, so the
 * visitor cell also carries the unit; from md the unit has its own column.
 */
export function visitColumns(opts: { showLocation?: boolean; showUnit?: boolean; extra?: Column<Row>[] } = {}): Column<Row>[] {
  const showUnit = opts.showUnit ?? true;
  return [
    {
      key: 'visitor',
      header: 'Visitor',
      sortKey: 'visitorName',
      render: (r) => (
        <div className="flex items-center gap-3">
          <span className="hidden sm:block">
            <Avatar name={r.visitorName} size={34} tone="gold" />
          </span>
          <div className="min-w-0">
            <div className="font-medium break-words">{r.visitorName}</div>
            <div className="line-clamp-2 text-xs break-words text-ink-3">{r.visitorCompany ?? r.purpose ?? 'Individual'}</div>
            {showUnit && r.hostUnitCode && <div className="text-xs font-medium whitespace-nowrap text-ink-2 md:hidden">{r.hostUnitCode}</div>}
            <div className="text-xs text-ink-3 sm:hidden">
              {fmtDate(r.visitDate)}, {fmtTime(r.expectedArrival)}–{fmtTime(r.expectedDeparture)}
            </div>
          </div>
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
              r.hostUnitCode ? (
                <div className="max-w-[220px]">
                  <UnitChip code={r.hostUnitCode} occupant={r.hostUnitOccupant} />
                </div>
              ) : (
                <span className="text-ink-3">—</span>
              ),
          },
        ]
      : []),
    {
      key: 'when',
      header: 'Expected',
      sortKey: 'expectedArrival',
      hideBelow: 'sm',
      render: (r) => (
        <div className="whitespace-nowrap">
          <div>{fmtDate(r.visitDate)}</div>
          <div className="text-xs text-ink-3">
            {fmtTime(r.expectedArrival)}–{fmtTime(r.expectedDeparture)}
          </div>
        </div>
      ),
    },
    {
      key: 'purpose',
      header: 'Purpose',
      hideBelow: 'lg',
      render: (r) => (
        <div className="max-w-[240px]">
          <div className="truncate">{r.purpose}</div>
          <div className="truncate text-xs text-ink-3">
            <span className="font-mono">{r.reference}</span>
            {r.source === 'WALK_IN' ? ' · Walk-in' : ''}
          </div>
        </div>
      ),
    },
    ...(opts.showLocation ? [{ key: 'location', header: 'Site', hideBelow: 'lg' as const, render: (r: Row) => r.locationName }] : []),
    {
      key: 'status',
      header: 'Status',
      sortKey: 'status',
      render: (r) => {
        const route = decisionRouteShort(r.decisionRoute, r);
        return (
          <div className="flex flex-col items-start gap-1">
            <VisitStatusBadge status={r.status} />
            {route && <span className="text-[11px] leading-tight text-ink-3">{keepCodes(route, r.hostUnitCode)}</span>}
            {r.source === 'WALK_IN' && !route && <Pill className="lg:hidden">Walk-in</Pill>}
          </div>
        );
      },
    },
    ...(opts.extra ?? []),
  ];
}

export function VisitTable({
  rows,
  loading,
  sort,
  onSort,
  showLocation,
  showUnit,
  extra,
  empty,
}: {
  rows: Row[];
  loading?: boolean;
  sort?: { key?: string; dir?: 'asc' | 'desc' };
  onSort?: (key: string, dir: 'asc' | 'desc') => void;
  showLocation?: boolean;
  showUnit?: boolean;
  extra?: Column<Row>[];
  empty?: ReactNode;
}) {
  return (
    <DataTable
      loading={loading}
      rows={rows}
      rowKey={(r) => r.id}
      rowHref={(r) => paths.visit(r.id)}
      sort={sort}
      onSort={onSort}
      columns={visitColumns({ showLocation, showUnit, extra })}
      empty={empty ?? <EmptyState icon={<UserCheck className="size-5" />} title="No visits match" description="Adjust the filters or search." />}
    />
  );
}
