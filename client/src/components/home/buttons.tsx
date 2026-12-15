import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cx } from '../ui';

const TONE = {
  /** The main action on the dark unit card (Invite a guest). */
  gold: 'bg-gold-500 text-forest-950 hover:bg-gold-400 active:bg-[#a5823a]',
  /** A plain secondary choice (Leave at the gate). */
  neutral: 'border border-line-strong bg-white text-ink hover:bg-canvas active:bg-line',
  /** Secondary action that undoes or refuses (Decline): outlined, red label. */
  danger: 'border border-line-strong bg-white text-bad hover:bg-bad-bg active:bg-[#f4d6d3]',
  /** Secondary action on the dark unit card. */
  light: 'border border-white/30 bg-transparent text-white hover:bg-white/10 active:bg-white/15',
} as const;

/**
 * Large touch-friendly buttons for My home, in tones the shared Button has no variant for. Same height as
 * Button size "lg", with tighter side padding on phones and an icon that never shrinks, so two fit side by side at 390 px.
 */
export const OutlineButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { tone: keyof typeof TONE; icon?: ReactNode; loading?: boolean }>(function OutlineButton(
  { tone, icon, loading, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cx(
        'inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-lg px-3 text-base font-medium whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed disabled:opacity-50 sm:px-5',
        TONE[tone],
        className,
      )}
      {...rest}
    >
      <span className="inline-flex shrink-0" aria-hidden>
        {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      </span>
      {children}
    </button>
  );
});
