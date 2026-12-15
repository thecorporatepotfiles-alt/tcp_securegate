import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { MyHome } from '../../lib/types';

/**
 * GET /api/me/home for a host account (resident or employee): its unit and the unit options
 * (auto-approval of invites, leave at the gate). Shares the query key with My home, so the
 * cache is reused. Staff accounts have no home (404), so callers pass `enabled` only for hosts.
 */
export function useHostHome(enabled: boolean) {
  return useQuery({
    queryKey: ['me', 'home'],
    queryFn: () => api.get<MyHome>('/me/home'),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}
