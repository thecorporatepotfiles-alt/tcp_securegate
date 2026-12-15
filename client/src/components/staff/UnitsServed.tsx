import { useId } from 'react';
import { Link } from 'react-router-dom';
import { Building2, X } from 'lucide-react';
import { paths } from '../../lib/paths';
import type { ServedUnitRef } from '../../lib/types';
import { UnitPicker } from '../UnitPicker';
import { cx } from '../ui';

const MAX_UNITS = 30;

/**
 * Units a daily help, vendor or contractor serves: a chip per unit (removable) and a unit search to
 * add more, at one site. The hosts of these units see the attendance on My home and are told of
 * entries and exits.
 */
export function UnitsServedPicker({
  locationId,
  value,
  onChange,
  error,
  hint,
}: {
  locationId?: number | null;
  value: ServedUnitRef[];
  onChange: (units: ServedUnitRef[]) => void;
  error?: string | null;
  hint?: string;
}) {
  const headingId = useId();
  const full = value.length >= MAX_UNITS;
  // A group named by its heading (not a <label>: no single control owns it). The unit search below carries the
  // error, so it is marked invalid and the form's "focus the first invalid field" reaches it.
  return (
    <div role="group" aria-labelledby={headingId} className="grid gap-2">
      <div id={headingId} className="text-[13px] font-medium text-ink-2">
        Units served
      </div>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {value.map((u) => (
            <li key={u.id} className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-forest-200 bg-forest-50 py-1 pr-1 pl-2.5 text-[13px]">
              <Building2 className="size-3.5 shrink-0 text-forest-700" aria-hidden />
              <span className="truncate">
                <span className="font-semibold text-ink">{u.code}</span>
                {u.occupantName && <span className="text-ink-2"> · {u.occupantName}</span>}
              </span>
              <button
                type="button"
                className="rounded p-1 text-ink-3 hover:bg-white hover:text-ink"
                aria-label={`Remove ${u.code}`}
                onClick={() => onChange(value.filter((x) => x.id !== u.id))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-3">None yet. Vendors and contractors who work for the site office need no unit.</p>
      )}
      <UnitPicker
        label="Add a unit"
        locationId={locationId}
        value={null}
        disabled={!locationId || full}
        error={error}
        hint={hint}
        placeholder={full ? `Up to ${MAX_UNITS} units` : 'Unit or occupant, e.g. A-1204'}
        onChange={(u) => {
          if (u && !value.some((x) => x.id === u.id)) onChange([...value, { id: u.id, code: u.code, occupantName: u.occupantName }]);
        }}
      />
    </div>
  );
}

/** Read-only list of units served, linked to each unit when the viewer may open units. */
export function UnitsServedList({ units, linked, className, empty = 'No unit (works for the site)' }: { units: ServedUnitRef[]; linked?: boolean; className?: string; empty?: string }) {
  if (!units.length) return <span className={cx('text-sm text-ink-3', className)}>{empty}</span>;
  return (
    <ul className={cx('flex flex-wrap gap-1.5', className)}>
      {units.map((u) => {
        const body = (
          <>
            <span className="font-semibold text-ink">{u.code}</span>
            {u.occupantName && <span className="truncate text-ink-2">· {u.occupantName}</span>}
          </>
        );
        return (
          <li key={u.id} className="max-w-full min-w-0">
            {linked ? (
              <Link to={paths.unit(u.id)} className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-[13px] hover:border-forest-200 hover:bg-forest-50">
                {body}
              </Link>
            ) : (
              <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-[13px]">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "A-1204, A-1203 +1" for table cells. */
export function unitsShort(units: ServedUnitRef[] | undefined, max = 2): string {
  if (!units?.length) return '';
  const shown = units.slice(0, max).map((u) => u.code);
  return units.length > max ? `${shown.join(', ')} +${units.length - max}` : shown.join(', ');
}

/** Unit codes for a table cell, wrapping between codes but never inside one: "A-1204, A-1203 +1". */
export function UnitCodes({ units, max = 2, className }: { units: ServedUnitRef[] | undefined; max?: number; className?: string }) {
  if (!units?.length) return null;
  const shown = units.slice(0, max);
  return (
    <span className={className}>
      {shown.map((u, i) => (
        <span key={u.id} className="whitespace-nowrap">
          {u.code}
          {i < shown.length - 1 ? ', ' : ''}
        </span>
      ))}
      {units.length > max && <span className="whitespace-nowrap"> +{units.length - max}</span>}
    </span>
  );
}
