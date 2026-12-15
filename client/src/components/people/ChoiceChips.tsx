import { useId, type ReactNode } from 'react';
import { cx } from '../ui';

/**
 * A single choice shown as chips or cards: a native radio group (fieldset + legend), so arrow keys,
 * Tab, screen readers and form semantics work as for any radio button. Used for person type and a
 * resident's relationship, where three or four options read faster than a select on a phone.
 */
export function ChoiceChips<T extends string>({
  legend,
  value,
  options,
  onChange,
  required,
  hint,
  error,
  layout = 'chips',
  className,
}: {
  legend: string;
  value: T | '';
  options: { value: T; label: string; description?: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  required?: boolean;
  hint?: string;
  error?: string | null;
  /** chips: a wrapping row of compact chips; cards: equal-width cards with a description (stacked on phones). */
  layout?: 'chips' | 'cards';
  className?: string;
}) {
  const name = useId();
  const noteId = useId();
  const cards = layout === 'cards';
  return (
    <fieldset className={cx('min-w-0', className)} aria-describedby={error || hint ? noteId : undefined}>
      <legend className="mb-1.5 text-[13px] font-medium text-ink-2">
        {legend}
        {required && (
          <span className="ml-0.5 text-bad" aria-hidden>
            *
          </span>
        )}
      </legend>
      <div className={cards ? 'grid grid-cols-1 gap-2 sm:grid-cols-3' : 'flex flex-wrap gap-2'}>
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label key={o.value} className="relative block min-w-0 cursor-pointer">
              <input type="radio" name={name} value={o.value} checked={checked} onChange={() => onChange(o.value)} className="peer sr-only" />
              <span
                className={cx(
                  'flex min-w-0 rounded-lg border text-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-forest-500 peer-focus-visible:ring-offset-1',
                  cards ? 'h-full items-start gap-3 px-3.5 py-3' : 'min-h-10 items-center gap-2 px-3.5 py-2',
                  checked
                    ? 'border-forest-600 bg-forest-50 text-ink shadow-[inset_0_0_0_1px_var(--color-forest-600)]'
                    : 'border-line-strong bg-white text-ink-2 hover:border-forest-200 hover:bg-forest-50/50',
                  error && !checked && 'border-bad/60',
                )}
              >
                {o.icon && <span className={cx('shrink-0', cards && 'mt-0.5', checked ? 'text-forest-700' : 'text-ink-3')}>{o.icon}</span>}
                <span className="min-w-0">
                  <span className={cx('block font-medium', checked ? 'text-ink' : 'text-ink-2')}>{o.label}</span>
                  {cards && o.description && <span className="mt-0.5 block text-xs leading-snug text-ink-3">{o.description}</span>}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {error ? (
        <p id={noteId} className="mt-1.5 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={noteId} className="mt-1.5 text-xs text-ink-3">
          {hint}
        </p>
      ) : null}
    </fieldset>
  );
}
