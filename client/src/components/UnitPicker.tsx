import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Loader2, Search, X } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { unitLabel, unitTypeLabel } from '../lib/format';
import type { UnitLookup } from '../lib/types';
import { Field, cx } from './ui';

/** Whether a lookup failed because this server has no units API yet (older server): callers hide unit features. */
export function isUnitsUnavailable(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 405);
}

/**
 * Search-and-pick of one unit (flat, villa, office or shop) by code or occupant, on
 * GET /api/lookups/units?locationId&q (up to 15 matches, scoped by the server to the user's sites).
 * Keyboard: type, then ArrowUp/ArrowDown to move, Enter to pick, Escape to close.
 *
 * - `locationId`: limit to one site (recommended; the same code can exist at two sites).
 * - `compact`: filter-bar size with the label visually hidden.
 * - `showHosts`: list the unit's host accounts under each match (walk-ins, deliveries).
 */
export function UnitPicker({
  label,
  locationId,
  value,
  onChange,
  required,
  error,
  hint,
  placeholder = 'Unit code or occupant, e.g. A-1204',
  compact = false,
  showHosts = false,
  disabled = false,
  className,
}: {
  label: string;
  locationId?: number | null;
  value: Pick<UnitLookup, 'id' | 'code'> & Partial<UnitLookup> | null;
  onChange: (unit: UnitLookup | null) => void;
  required?: boolean;
  error?: string | null;
  hint?: string;
  placeholder?: string;
  compact?: boolean;
  showHosts?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const inputId = useId();
  const listId = useId();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Clearing the picked unit swaps the chip for the search input; focus follows once the parent has re-rendered.
  const refocus = useRef(false);
  useEffect(() => {
    if (!value && refocus.current) {
      refocus.current = false;
      inputRef.current?.focus();
    }
  }, [value]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text.trim()), 200);
    return () => window.clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const close = (e: MouseEvent) => rootRef.current && !rootRef.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const q = useQuery({
    queryKey: ['lookup', 'units', locationId ?? null, debounced],
    queryFn: () => api.get<UnitLookup[]>('/lookups/units', { locationId: locationId ?? undefined, q: debounced }),
    enabled: !value && debounced.length >= 1,
    placeholderData: undefined,
    retry: false,
  });
  const items = q.data ?? [];
  useEffect(() => setActive(0), [debounced]);

  const pick = (u: UnitLookup) => {
    onChange(u);
    setText('');
    setDebounced('');
    setOpen(false);
  };

  const labelEl = compact ? undefined : label;

  if (value) {
    return (
      <Field label={labelEl} hint={compact ? undefined : hint} error={error} required={required} className={className}>
        <div
          className={cx(
            'flex items-center justify-between gap-2 rounded-lg border border-forest-200 bg-forest-50 px-3 text-sm',
            compact ? 'h-10 min-w-[180px]' : 'min-h-10 py-1.5',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Building2 className="size-4 shrink-0 text-forest-700" aria-hidden />
            {compact && <span className="sr-only">{label}:</span>}
            <span className="truncate">
              <span className="font-semibold text-ink">{value.code}</span>
              {value.occupantName && <span className="text-ink-2"> · {value.occupantName}</span>}
            </span>
          </span>
          <button
            type="button"
            disabled={disabled}
            className="rounded p-1 text-ink-3 hover:bg-white hover:text-ink"
            aria-label={`Clear ${label.toLowerCase()} ${value.code}`}
            onClick={() => {
              refocus.current = true;
              onChange(null);
            }}
          >
            <X className="size-4" />
          </button>
        </div>
      </Field>
    );
  }

  const showList = open && debounced.length >= 1;
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (items.length) setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length));
    } else if (e.key === 'Enter' && showList && items[active]) {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <Field label={labelEl} hint={compact ? undefined : hint} error={error} required={required} htmlFor={inputId} className={className}>
      <div className={cx('relative', compact && 'min-w-[200px]')} ref={rootRef}>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          aria-label={compact ? label : undefined}
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showList && items[active] ? `${listId}-${items[active].id}` : undefined}
          aria-invalid={!!error}
          autoComplete="off"
          disabled={disabled}
          value={text}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          className={cx(
            'h-10 w-full rounded-lg border border-line-strong bg-white pr-9 pl-9 text-sm text-ink placeholder:text-ink-3 focus:border-forest-500 focus:ring-2 focus:ring-forest-200 focus:outline-none disabled:bg-canvas',
            error && 'border-bad',
          )}
        />
        {q.isFetching && <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-ink-3" aria-hidden />}
        {showList && !q.isFetching && (
          <ul id={listId} role="listbox" aria-label={label} className="absolute z-30 mt-1 max-h-72 w-full min-w-[240px] overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-[var(--shadow-pop)]">
            {q.isError ? (
              <li className="px-3 py-3 text-sm text-ink-3">{isUnitsUnavailable(q.error) ? 'Unit search is not available on this server.' : 'Units could not be searched. Try again.'}</li>
            ) : items.length === 0 ? (
              <li className="px-3 py-3 text-sm text-ink-3">No unit matches “{debounced}” at your sites.</li>
            ) : (
              items.map((u, i) => (
                <li
                  key={u.id}
                  id={`${listId}-${u.id}`}
                  role="option"
                  aria-selected={i === active}
                  className={cx('cursor-pointer px-3 py-2 text-sm', i === active ? 'bg-forest-50' : 'hover:bg-forest-50/60')}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(u)}
                >
                  <span className="block truncate">
                    <span className="font-semibold text-ink">{u.code}</span>
                    {u.occupantName && <span className="text-ink-2"> · {u.occupantName}</span>}
                  </span>
                  <span className="block truncate text-xs text-ink-3">
                    {unitTypeLabel(u.unitType)}
                    {u.block ? ` · ${u.block}` : ''}
                    {showHosts && (u.hosts?.length ? ` · Hosts: ${u.hosts.map((h) => h.name).join(', ')}` : ' · No app account (confirm by intercom)')}
                  </span>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </Field>
  );
}

/** Text for a picked unit in summaries: "A-1204 · Mehta family". */
export const pickedUnitLabel = (u: Pick<UnitLookup, 'code'> & Partial<UnitLookup>) => unitLabel(u.code, u.occupantName);

/**
 * Block and unit filters for list screens (register, reports), kept in the URL as `block`, `unitId`
 * and `unitCode` (the code only labels the chip). Hidden for accounts without units.view and when the
 * server has no units API. The block list needs one site: with "All sites" only the unit search shows.
 */
export function UnitFilters({
  locationId,
  block,
  unitId,
  unitCode,
  onChange,
}: {
  locationId: number | null;
  block: string;
  unitId: string;
  unitCode: string;
  onChange: (patch: { block?: string; unitId?: string; unitCode?: string }) => void;
}) {
  const blocks = useQuery({
    queryKey: ['units', 'blocks', locationId],
    queryFn: () => api.get<{ block: string; units: number; locationId?: number }[]>('/units/blocks', { locationId: locationId ?? undefined }),
    staleTime: 300_000,
    retry: false,
  });
  if (blocks.isError && isUnitsUnavailable(blocks.error)) return null;
  const blockList = locationId ? (blocks.data ?? []).filter((b) => b.locationId == null || b.locationId === locationId) : [];
  return (
    <>
      {locationId && blockList.length > 0 && (
        <select
          aria-label="Block"
          value={block}
          onChange={(e) => onChange({ block: e.target.value, unitId: '', unitCode: '' })}
          className="h-10 w-auto max-w-[200px] rounded-lg border border-line-strong bg-white px-3 pr-8 text-sm text-ink focus:border-forest-500 focus:ring-2 focus:ring-forest-200 focus:outline-none"
        >
          <option value="">All blocks</option>
          {blockList.map((b) => (
            <option key={b.block} value={b.block}>
              {b.block}
            </option>
          ))}
        </select>
      )}
      <UnitPicker
        compact
        label="Unit"
        locationId={locationId}
        placeholder="Unit, e.g. A-1204"
        value={unitId ? { id: Number(unitId), code: unitCode || `#${unitId}` } : null}
        onChange={(u) => onChange(u ? { unitId: String(u.id), unitCode: u.code, block: '' } : { unitId: '', unitCode: '' })}
      />
    </>
  );
}
