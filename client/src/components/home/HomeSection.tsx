import { useId, type ReactNode } from 'react';
import { cx } from '../ui';

/**
 * A titled section of My home. Phone-first: the heading row stays on one line with its count,
 * and the optional action moves under the title on very narrow screens.
 */
export function HomeSection({
  id,
  title,
  count,
  hint,
  action,
  tone = 'default',
  children,
  className,
}: {
  id?: string;
  title: string;
  count?: number;
  hint?: ReactNode;
  action?: ReactNode;
  tone?: 'default' | 'attention';
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section id={id} aria-labelledby={headingId} className={cx('min-w-0 scroll-mt-20', className)}>
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id={headingId} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            {tone === 'attention' && count ? <span className="size-2 rounded-full bg-gold-500" aria-hidden /> : null}
            {title}
            {count !== undefined && (
              <span
                className={cx(
                  'rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                  tone === 'attention' && count > 0 ? 'bg-gold-100 text-gold-600' : 'bg-mute-bg text-ink-3',
                )}
              >
                {count}
              </span>
            )}
          </h2>
          {hint && <p className="mt-0.5 text-[13px] text-ink-3">{hint}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** A quiet one-line empty state inside a section card. */
export function QuietEmpty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line-strong bg-white/60 px-4 py-4 text-center text-[13px] text-ink-3">{children}</p>;
}

/** White card list with dividers, used for the household, vehicles, daily help and activity lists. */
export function ListCard({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cx('divide-y divide-line/80 overflow-hidden rounded-xl border border-line bg-card shadow-[var(--shadow-card)]', className)}>{children}</ul>;
}
