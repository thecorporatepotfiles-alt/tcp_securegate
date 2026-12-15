import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Info, Loader2, PhoneCall, Search, Smartphone, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { serverCopy } from '../lib/edition';
import { unitStatusLabel, unitTypeLabel } from '../lib/format';
import type { UnitLookup } from '../lib/types';
import type { SiteType } from '../../../shared/constants';
import { isUnitsUnavailable } from '../components/UnitPicker';
import { cx } from '../components/ui';
import { GateLabel } from './gateUi';
import { unitSearchHint } from './gateTypes';

export type UnitPickerPurpose = 'visit' | 'delivery';

/** What happens for a unit without an app account: a visit is usually confirmed by intercom, a parcel is decided by the site office. */
function noAccountText(purpose: UnitPickerPurpose, intercomAllowed: boolean): string {
  if (purpose === 'delivery') return 'No app account for this unit, so nobody there is notified in the app.';
  return intercomAllowed
    ? 'No app account for this unit, so nobody there is asked in the app. After registering, you usually confirm with the unit by intercom or phone.'
    : 'No app account for this unit, so nobody there is asked in the app. Confirmation by intercom is turned off: the site office has to approve.';
}

/** Who will be told about a visitor or parcel for this unit: its app accounts, or what happens when it has none. */
export function UnitHostsLine({
  unit,
  purpose,
  intercomAllowed = true,
  className,
  id,
}: {
  unit: Pick<UnitLookup, 'hosts' | 'hostCount'>;
  purpose: UnitPickerPurpose;
  intercomAllowed?: boolean;
  className?: string;
  id?: string;
}) {
  const hosts = unit.hosts ?? [];
  if (hosts.length === 0) {
    const Icon = purpose === 'visit' && intercomAllowed ? PhoneCall : Info;
    return (
      <p id={id} className={cx('flex items-start gap-2 text-sm text-gold-200', className)}>
        <Icon className="mt-0.5 size-4 shrink-0 text-gold-400" aria-hidden />
        <span>{noAccountText(purpose, intercomAllowed)}</span>
      </p>
    );
  }
  return (
    <p id={id} className={cx('flex items-start gap-2 text-sm text-forest-200/90', className)}>
      <Smartphone className="mt-0.5 size-4 shrink-0 text-[#5fd39a]" aria-hidden />
      <span>
        App account{hosts.length === 1 ? '' : 's'}: <span className="font-medium text-white">{hosts.map((h) => h.name).join(', ')}</span>
        <span className="text-forest-200/70"> · {hosts.length === 1 ? 'notified in the app' : 'all are notified in the app'}</span>
      </span>
    </p>
  );
}

/**
 * Touch-first unit lookup for the gate (dark theme, 56 px targets), on GET /api/lookups/units
 * (by code, with or without the dash, or by occupant). Results are listed under the field rather
 * than in a floating menu, so they stay readable on a phone or wall tablet.
 * ARIA combobox: type, then ArrowUp/ArrowDown and Enter, or tap a result; Escape closes the list.
 */
export function GateUnitPicker({
  label,
  locationId,
  siteType,
  purpose,
  intercomAllowed = true,
  value,
  onChange,
  required,
  autoFocus,
}: {
  label: string;
  locationId: number | null;
  siteType?: SiteType | null;
  /** Visits and deliveries treat a unit without an app account differently (intercom or site office). */
  purpose: UnitPickerPurpose;
  intercomAllowed?: boolean;
  value: UnitLookup | null;
  onChange: (unit: UnitLookup | null) => void;
  required?: boolean;
  autoFocus?: boolean;
}) {
  const inputId = useId();
  const listId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);
  const selectedId = useId();
  // The search field and the selected-unit card replace each other: focus follows to whichever is shown
  // (the card after picking, so a screen reader announces the unit; the field after "Change").
  const refocus = useRef(false);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (value) selectedRef.current?.focus();
    else inputRef.current?.focus();
  }, [value]);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text.trim()), 200);
    return () => window.clearTimeout(t);
  }, [text]);
  useEffect(() => setActive(0), [debounced]);

  const q = useQuery({
    queryKey: ['gate', 'units', locationId, debounced],
    queryFn: () => api.get<UnitLookup[]>('/lookups/units', { locationId: locationId ?? undefined, q: debounced }),
    enabled: !value && debounced.length >= 1,
    retry: false,
    staleTime: 30_000,
  });
  const items = q.data ?? [];

  const pick = (u: UnitLookup) => {
    refocus.current = true;
    onChange(u);
    setText('');
    setDebounced('');
  };

  if (value) {
    return (
      <div>
        <GateLabel required={required}>{label}</GateLabel>
        <div
          ref={selectedRef}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${selectedId} ${selectedId}-unit`}
          aria-describedby={`${selectedId}-hosts`}
          className="rounded-xl border border-gold-400/50 bg-forest-950/70 p-3.5 outline-none focus-visible:ring-2 focus-visible:ring-gold-400 sm:p-4"
        >
          <div className="flex items-start gap-3">
            <Building2 className="mt-1 size-6 shrink-0 text-gold-400" aria-hidden />
            <div className="min-w-0 flex-1">
              <span id={selectedId} className="sr-only">
                {label} selected:
              </span>
              <div id={`${selectedId}-unit`} className="text-xl leading-tight font-semibold break-words text-white">
                {value.code}
                {value.occupantName && <span className="font-normal text-forest-200"> · {value.occupantName}</span>}
              </div>
              <div className="mt-0.5 text-sm text-forest-200/70">
                {unitTypeLabel(value.unitType)}
                {value.block ? ` · ${value.block}` : ''}
                {value.status && value.status !== 'OCCUPIED' ? ` · ${unitStatusLabel(value.status)}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                refocus.current = true;
                onChange(null);
              }}
              className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-sm font-semibold text-white hover:bg-white/[0.08]"
              aria-label={`Change ${label.toLowerCase()} (${value.code})`}
            >
              <X className="size-4" aria-hidden />
              Change
            </button>
          </div>
          <UnitHostsLine id={`${selectedId}-hosts`} unit={value} purpose={purpose} intercomAllowed={intercomAllowed} className="mt-3 border-t border-white/10 pt-3" />
        </div>
      </div>
    );
  }

  const showList = open && debounced.length >= 1;
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (items.length) setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length));
    } else if (e.key === 'Enter') {
      // Enter never submits the surrounding form from the search field.
      e.preventDefault();
      if (showList && items[active]) pick(items[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div>
      <GateLabel htmlFor={inputId} required={required}>
        {label}
      </GateLabel>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-forest-200/60" aria-hidden />
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-describedby={hintId}
          aria-activedescendant={showList && items[active] ? `${listId}-${items[active].id}` : undefined}
          aria-required={required}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus={autoFocus}
          value={text}
          placeholder={siteType === 'COMMERCIAL' ? 'e.g. B2-305 or Acme' : siteType === 'RESIDENTIAL' ? 'e.g. A-1204 or Mehta' : 'e.g. S-04 or a name'}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          className="h-14 w-full rounded-xl border border-white/15 bg-forest-950/70 pr-11 pl-12 text-lg text-white placeholder:text-forest-200/60 focus:border-gold-400 focus:ring-2 focus:ring-gold-400/30 focus:outline-none"
        />
        {q.isFetching && <Loader2 className="absolute top-1/2 right-4 size-5 -translate-y-1/2 animate-spin text-forest-200/70" aria-hidden />}
      </div>
      <p id={hintId} className="mt-1 text-xs text-forest-200/60">
        {unitSearchHint(siteType)}
      </p>
      {/* The listbox stays in the DOM (aria-controls must resolve); it is hidden until there is something to show. */}
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label}: matching units`}
        hidden={!showList || q.isFetching || q.isError || items.length === 0}
        className="mt-2 max-h-[22rem] space-y-1.5 overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-forest-950/60 p-1.5"
      >
        {items.map((u, i) => (
          <li
            key={u.id}
            id={`${listId}-${u.id}`}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(u)}
            className={cx('flex min-h-14 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors', i === active ? 'bg-gold-400/15 ring-1 ring-gold-400/60' : 'hover:bg-white/[0.06]')}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-[16px] text-white">
                <span className="font-semibold">{u.code}</span>
                {u.occupantName && <span className="text-forest-200"> · {u.occupantName}</span>}
              </div>
              <div className="truncate text-xs text-forest-200/70">
                {unitTypeLabel(u.unitType)}
                {u.block ? ` · ${u.block}` : ''}
                {u.status && u.status !== 'OCCUPIED' ? ` · ${unitStatusLabel(u.status)}` : ''}
              </div>
            </div>
            {u.hosts?.length ? (
              <span className="shrink-0 text-xs text-[#5fd39a]">
                {u.hosts.length} app account{u.hosts.length === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="shrink-0 text-xs text-gold-300">No app account</span>
            )}
          </li>
        ))}
      </ul>
      {showList && (
        <div className="mt-2 text-sm" role="status" aria-live="polite">
          {q.isFetching ? (
            <span className="sr-only">Searching…</span>
          ) : q.isError ? (
            <span className="text-[#ff9b9b]">
              {isUnitsUnavailable(q.error)
                ? serverCopy('Unit search is not available on this server.', 'Unit search is not available in this version.')
                : `Units could not be searched: ${errorMessage(q.error)}`}
            </span>
          ) : items.length === 0 ? (
            <span className="text-forest-200/80">No unit matches “{debounced}” at this site. Check the number or try the occupant’s name.</span>
          ) : (
            <span className="sr-only">
              {items.length} unit{items.length === 1 ? '' : 's'} found. Use the arrow keys and Enter, or tap a unit.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
