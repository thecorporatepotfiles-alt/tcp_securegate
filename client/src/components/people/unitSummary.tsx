import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { personSubline, unitLabel, unitStatusLabel, unitTypeLabel } from '../../lib/format';
import { paths } from '../../lib/paths';
import type { UnitDetail } from '../../lib/types';
import { Card, CardHeader, cx } from '../ui';
import { PresenceBadge } from '../status';

/**
 * GET /api/units/:id for accounts with units.view. Sections the caller may not see come back null
 * (e.g. people without personnel.view), so read them with `?? []`. Errors (403/404, or an older
 * server without units) are not retried; callers fall back to the code and occupant they already have.
 */
export function useUnitDetail(unitId: number | null | undefined) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['units', 'detail', unitId],
    queryFn: () => api.get<UnitDetail>(`/units/${unitId}`),
    enabled: !!unitId && can('units.view'),
    retry: false,
    staleTime: 60_000,
  });
}

/** "Flat · Tower A · Floor 12" */
export function unitMeta(u: { unitType?: string | null; block?: string | null; floor?: number | null }): string {
  return [u.unitType ? unitTypeLabel(u.unitType) : null, u.block, u.floor != null ? `Floor ${u.floor}` : null].filter(Boolean).join(' · ');
}

/** A unit code plus occupant that links to the unit page when the account may open it. */
export function UnitLink({ id, code, occupant, className }: { id?: number | null; code?: string | null; occupant?: string | null; className?: string }) {
  const { can } = useAuth();
  if (!code) return <span className={className}>—</span>;
  const text = unitLabel(code, occupant);
  if (!id || !can('units.view')) return <span className={className}>{text}</span>;
  return (
    <Link to={paths.unit(id)} onClick={(e) => e.stopPropagation()} className={cx('font-medium text-forest-700 hover:underline', className)}>
      {text}
    </Link>
  );
}

/**
 * The unit a resident or employee belongs to, with the other people registered there and the unit's
 * app accounts (hosts). Shown on a person's record.
 */
export function UnitSummaryCard({
  unitId,
  unitCode,
  unitOccupant,
  excludePersonId,
  personType,
}: {
  unitId: number;
  unitCode: string;
  unitOccupant?: string | null;
  excludePersonId?: number;
  personType?: string;
}) {
  const { can } = useAuth();
  const q = useUnitDetail(unitId);
  const u = q.data;
  const others = (u?.people ?? []).filter((p) => p.id !== excludePersonId);
  const shown = others.slice(0, 6);
  const hosts = u?.hosts ?? [];
  const office = personType === 'EMPLOYEE' || u?.unitType === 'OFFICE' || u?.unitType === 'SHOP';
  const listLink = `${paths.people}?${new URLSearchParams({ unitId: String(unitId), unitCode }).toString()}`;

  return (
    <Card>
      <CardHeader
        title={office ? 'Office / shop' : 'Home unit'}
        actions={
          can('units.view') && (
            <Link to={paths.unit(unitId)} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-forest-700 hover:underline">
              Open unit
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          )
        }
      />
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-forest-50 text-forest-700">
          <Building2 className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="text-base leading-tight font-semibold text-ink">{unitCode}</div>
          {(u?.occupantName ?? unitOccupant) && <div className="text-sm text-ink-2">{u?.occupantName ?? unitOccupant}</div>}
          {u && <div className="mt-0.5 text-xs text-ink-3">{[unitMeta(u), u.status ? unitStatusLabel(u.status) : null].filter(Boolean).join(' · ')}</div>}
          {u?.parkingSlots && <div className="mt-0.5 text-xs text-ink-3">Parking: {u.parkingSlots}</div>}
        </div>
      </div>

      {u && (
        <>
          {u.people !== null && (
            <div className="mt-4 border-t border-line pt-3">
              <h3 className="text-xs font-semibold text-ink-3">{others.length === 0 ? 'Nobody else is registered at this unit' : `Also at this unit (${others.length})`}</h3>
              {shown.length > 0 && (
                <ul className="mt-1.5 divide-y divide-line/70">
                  {shown.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <Link to={paths.person(p.id)} className="block truncate text-sm font-medium text-ink hover:text-forest-700 hover:underline">
                          {p.name}
                        </Link>
                        <div className="truncate text-xs text-ink-3">{personSubline(p.personType, p.relationship)}</div>
                      </div>
                      {p.presenceState !== undefined && p.presenceState !== null && <PresenceBadge state={p.presenceState} />}
                    </li>
                  ))}
                </ul>
              )}
              {others.length > shown.length && (
                <Link to={listLink} className="mt-1 inline-block text-[13px] font-medium text-forest-700 hover:underline">
                  See all {others.length + 1} people at {unitCode}
                </Link>
              )}
            </div>
          )}
          <div className="mt-3 border-t border-line pt-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
              <Smartphone className="size-3.5" aria-hidden />
              App accounts (hosts)
            </h3>
            {hosts.length ? (
              <p className="mt-1 text-sm text-ink-2">{hosts.map((h) => h.name).join(', ')}</p>
            ) : (
              <p className="mt-1 text-sm text-ink-2">No app account. The gate confirms this unit’s visitors by intercom or phone.</p>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

/**
 * Occupant names of the units at a site (or at all the account's sites), by unit id, for lists whose rows
 * carry only the unit code (vehicles). Loaded in pages of 200, at most 1,000 units, and kept for five minutes.
 */
export function useUnitOccupants(locationId: number | null) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['units', 'occupants', locationId],
    queryFn: async () => {
      const out: Record<number, string | null> = {};
      for (let page = 1; page <= 5; page++) {
        const r = await api.get<{ items: { id: number; occupantName: string | null }[]; total: number }>('/units', {
          locationId: locationId ?? undefined,
          page,
          pageSize: 200,
          sort: 'code',
          dir: 'asc',
        });
        for (const u of r.items) out[u.id] = u.occupantName;
        if (page * 200 >= r.total) break;
      }
      return out;
    },
    enabled: can('units.view'),
    staleTime: 300_000,
    retry: false,
  });
}
