import { addDaysStr, fmtDate, fmtTime, nowLocalTime, timezone, todayLocal } from '../../lib/format';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "Every day", "Mon–Sat" or "Mon, Wed, Fri" from a Monday-first 7-character mask ("1111110"). */
export function allowedDaysText(mask?: string | null): string {
  if (!mask) return 'Any day';
  if (mask === '1111111') return 'Every day';
  if (mask === '1111100') return 'Mon–Fri';
  if (mask === '1111110') return 'Mon–Sat';
  const d = WEEKDAYS.filter((_, i) => mask[i] === '1');
  return d.length ? d.join(', ') : 'No days';
}

/** "08:00–12:00 · Every day", or "Any time · Mon–Sat". */
export function hoursText(start?: string | null, end?: string | null, mask?: string | null): string {
  const window = !start || !end || (start === '00:00' && end === '23:59') ? 'Any time' : `${start}–${end}`;
  return `${window} · ${allowedDaysText(mask)}`;
}

/** Monday-first weekday index (0–6) of a YYYY-MM-DD date. */
function weekdayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Whether a permitted-days mask allows today (in the sites' time zone). */
export function allowedToday(mask?: string | null): boolean {
  if (!mask) return true;
  return mask[weekdayIndex(todayLocal())] === '1';
}

/** "Today", "Tomorrow" or "Wed, 17 Dec 2026" for a visit date. */
export function dayText(date?: string | null): string {
  if (!date) return '—';
  const today = todayLocal();
  if (date === today) return 'Today';
  if (date === addDaysStr(today, 1)) return 'Tomorrow';
  if (date === addDaysStr(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS[weekdayIndex(date)];
  return `${wd}, ${fmtDate(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)}`;
}

/** "15:30 – 17:30" for a visit window. */
export function windowText(from?: string | null, to?: string | null): string {
  if (!from) return '—';
  return to ? `${fmtTime(from)} – ${fmtTime(to)}` : fmtTime(from);
}

/** Minutes since an ISO instant (never negative). */
export function minutesSince(iso?: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

/** "just now", "12 min", "2 h 5 min". */
export function waitedText(iso?: string | null): string {
  const m = minutesSince(iso);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** The local calendar date (YYYY-MM-DD) of an instant, in the sites' time zone. */
export function localDateOf(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timezone() }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** "Today 15:30", "Yesterday 09:10" or "12 Dec 2026, 09:10" for an instant. */
export function whenText(iso?: string | null): string {
  if (!iso) return '—';
  const day = localDateOf(iso);
  const today = todayLocal();
  if (day === today) return `Today ${fmtTime(iso)}`;
  if (day === addDaysStr(today, -1)) return `Yesterday ${fmtTime(iso)}`;
  return `${fmtDate(day)}, ${fmtTime(iso)}`;
}

/** whenText for use inside a sentence: "since today 17:55", "collected yesterday 09:10". */
export function whenInSentence(iso?: string | null): string {
  const t = whenText(iso);
  return t.startsWith('Today ') || t.startsWith('Yesterday ') ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

/** A time (HH:MM) rounded up to the next quarter hour, `offsetMin` from now, capped at 23:45. */
export function roundedTime(offsetMin: number): string {
  const [h, m] = nowLocalTime(offsetMin).split(':').map(Number);
  const total = Math.min(23 * 60 + 45, Math.ceil((h * 60 + m) / 15) * 15);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Add minutes to HH:MM, capped at 23:59. */
export function addToTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Field errors from a 400 response ({details: {fields: [{path, message}]}}), keyed by field path. */
export function apiFieldErrors(err: unknown): Record<string, string> {
  const details = (err as { details?: { fields?: { path: string; message: string }[] } })?.details;
  if (!details?.fields) return {};
  return Object.fromEntries(details.fields.map((f) => [f.path, f.message]));
}

/**
 * After an action removes the control that had focus (an Approve button whose card disappears),
 * move focus to the heading of the section it was in, or to `fallback` when that section is gone too,
 * so keyboard and screen-reader users are not dropped back at the top of the page.
 */
export function keepFocusNear(el: Element | null, fallback = 'main h1'): void {
  const section = el?.closest('section') ?? null;
  const target = (): HTMLElement | null =>
    (section?.isConnected ? section.querySelector<HTMLElement>('h2') : null) ?? document.querySelector<HTMLElement>(fallback);
  const started = performance.now();
  const tick = () => {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      const h = target();
      if (h) {
        if (!h.hasAttribute('tabindex')) h.tabIndex = -1;
        h.focus({ preventScroll: true });
        return;
      }
    }
    if (performance.now() - started < 4000) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

/** Move focus to the first invalid field of a form once the errors have rendered. */
export function focusFirstInvalid(formId: string): void {
  window.requestAnimationFrame(() => (document.querySelector(`#${formId} [aria-invalid="true"]`) as HTMLElement | null)?.focus());
}
