import { useQueries, useQuery } from '@tanstack/react-query';
import { api, type Page } from '../../lib/api';
import { shortSiteName } from '../../lib/format';
import type { LocationInfo, UnitBlock } from '../../lib/types';
import { cx } from '../ui';

interface Tile {
  key: string;
  label: string;
  sub?: string;
  units: number;
  occupied: number | undefined;
  selected: boolean;
  onPick: () => void;
}

/** Number of occupied units in a block or at a site (a one-row page; only its total is read). */
const occupiedQuery = (locationId: number, block?: string) => ({
  queryKey: ['units', 'occupied', locationId, block ?? null],
  queryFn: () => api.get<Page<unknown>>('/units', { locationId, block, status: 'OCCUPIED', pageSize: 1 }).then((p) => p.total),
  staleTime: 60_000,
});

/**
 * Occupancy at a glance: one tile per block when a site is chosen (tap to filter by that block),
 * or one tile per site when all sites are shown (tap to choose the site).
 */
export function OccupancyOverview({
  locationId,
  sites,
  block,
  onPickBlock,
  onPickSite,
}: {
  locationId: number | null;
  sites: LocationInfo[];
  block: string;
  onPickBlock: (block: string) => void;
  onPickSite: (locationId: number) => void;
}) {
  const blocksQ = useQuery({
    queryKey: ['units', 'blocks', locationId],
    queryFn: () => api.get<UnitBlock[]>('/units/blocks', { locationId: locationId ?? undefined }),
    staleTime: 300_000,
    retry: false,
  });
  const blocks = (blocksQ.data ?? []).filter((b) => locationId == null || b.locationId == null || b.locationId === locationId);
  const bySite = sites
    .map((s) => ({ site: s, units: blocks.filter((b) => b.locationId === s.id).reduce((n, b) => n + b.units, 0) }))
    .filter((s) => s.units > 0);
  const perBlock = locationId != null;
  const occupied = useQueries({
    queries: perBlock ? blocks.map((b) => occupiedQuery(locationId, b.block)) : bySite.map((s) => occupiedQuery(s.site.id)),
  });

  if (blocksQ.isError || (blocksQ.isSuccess && blocks.length === 0)) return null;
  if (!blocksQ.data) return <div className="mb-4 h-[76px] animate-pulse rounded-xl bg-white/70" aria-hidden />;

  const tiles: Tile[] = perBlock
    ? blocks.map((b, i) => ({
        key: b.block,
        label: b.block,
        units: b.units,
        occupied: occupied[i]?.data,
        selected: block === b.block,
        onPick: () => onPickBlock(block === b.block ? '' : b.block),
      }))
    : bySite.map((s, i) => ({
        key: String(s.site.id),
        label: shortSiteName(s.site.name),
        sub: `${blocks.filter((b) => b.locationId === s.site.id).length} blocks`,
        units: s.units,
        occupied: occupied[i]?.data,
        selected: false,
        onPick: () => onPickSite(s.site.id),
      }));

  const total = tiles.reduce((n, t) => n + t.units, 0);
  const occ = tiles.every((t) => t.occupied !== undefined) ? tiles.reduce((n, t) => n + (t.occupied ?? 0), 0) : undefined;

  return (
    <section aria-label="Occupancy" className="mb-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[13px] font-semibold text-ink-2">{perBlock ? 'Occupancy by block' : 'Occupancy by site'}</h2>
        <p className="text-[13px] text-ink-3 tabular-nums">
          {occ !== undefined ? (
            <>
              <span className="font-semibold text-ink">{occ.toLocaleString('en-IN')}</span> of {total.toLocaleString('en-IN')} units occupied · {(total - occ).toLocaleString('en-IN')} vacant
            </>
          ) : (
            `${total.toLocaleString('en-IN')} units`
          )}
        </p>
      </div>
      <ul className={cx('grid grid-cols-2 gap-2', perBlock ? 'sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6' : 'sm:grid-cols-2 lg:grid-cols-4')}>
        {tiles.map((t) => {
          const pct = t.occupied !== undefined && t.units ? Math.round((t.occupied / t.units) * 100) : null;
          return (
            <li key={t.key}>
              <button
                type="button"
                onClick={t.onPick}
                aria-pressed={perBlock ? t.selected : undefined}
                title={perBlock ? (t.selected ? `Show all blocks` : `Show only ${t.label}`) : `Show units at ${t.label}`}
                className={cx(
                  'block h-full w-full rounded-xl border bg-card px-3 py-2.5 text-left shadow-[var(--shadow-card)] transition-colors',
                  t.selected ? 'border-forest-600 ring-2 ring-forest-200' : 'border-line hover:border-forest-200 hover:bg-forest-50/40',
                )}
              >
                <span className={cx('flex gap-x-2', t.sub ? 'flex-col' : 'items-baseline justify-between')}>
                  <span className="truncate text-[13px] font-semibold text-ink" title={t.label}>
                    {t.label}
                  </span>
                  {t.sub && <span className="text-[11px] text-ink-3">{t.sub}</span>}
                </span>
                <span className="mt-0.5 block text-xs text-ink-2 tabular-nums">
                  {t.occupied !== undefined ? `${t.occupied} of ${t.units} occupied` : `${t.units} units`}
                </span>
                <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-forest-100" aria-hidden>
                  <span className="block h-full rounded-full bg-forest-600 transition-[width]" style={{ width: `${pct ?? 0}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
