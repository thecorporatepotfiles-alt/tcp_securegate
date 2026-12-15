import { useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * List filters live in the URL so dashboard links open pre-filtered views and
 * refresh/back keep the reader's place.
 */
export function useListParams<T extends Record<string, string>>(defaults: T) {
  const [sp, setSp] = useSearchParams();
  // The latest params, including a change not yet rendered, so two quick set() calls (Clear filters,
  // then typing) build on each other instead of the second undoing the first.
  const latest = useRef(sp);
  latest.current = sp;
  const values = useMemo(() => {
    const out: Record<string, string> = { ...defaults };
    sp.forEach((v, k) => {
      out[k] = v;
    });
    return out as T & { page: string };
  }, [sp, defaults]);

  const set = useCallback(
    (patch: Partial<Record<string, string | number | null | undefined>>, resetPage = true) => {
      const next = new URLSearchParams(latest.current);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || v === '' || (defaults[k] !== undefined && String(v) === defaults[k] && k !== 'page')) next.delete(k);
        else next.set(k, String(v));
      }
      if (resetPage && !('page' in patch)) next.delete('page');
      latest.current = next;
      setSp(next, { replace: true });
    },
    [setSp, defaults],
  );

  const page = Number(values.page ?? '1') || 1;
  return { values, set, page, setPage: (p: number) => set({ page: p }, false) };
}
