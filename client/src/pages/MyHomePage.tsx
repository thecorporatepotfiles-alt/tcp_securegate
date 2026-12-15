import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, Building2, ChevronRight, Home, Package, UserCheck, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { siteKindLabel, unitTypeLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { MyHome } from '../lib/types';
import type { Permission } from '../../../shared/constants';
import { Card, EmptyState, PageHeader } from '../components/ui';

/**
 * My home: the landing page of host accounts (residents and employees), for their own unit only.
 *
 * PLACEHOLDER (client phase A). Phase B builds the sections on GET /api/me/home: waiting at the gate,
 * deliveries at the gate, expected visitors, visitors inside, daily help today, household, vehicles and
 * recent activity. Until then this page shows the unit and links to the host's visitors and deliveries.
 */
export default function MyHomePage() {
  const me = useMe();
  const { can } = useAuth();
  const unitCode = me.user.unitCode ?? null;
  const site = me.locations.find((l) => l.id === me.user.primaryLocationId) ?? me.locations[0];
  // Optional detail (occupant, unit type) from the host endpoint; older servers answer 404 and the page simply shows the code.
  const home = useQuery({ queryKey: ['me', 'home'], queryFn: () => api.get<MyHome>('/me/home'), enabled: !!unitCode, retry: false, staleTime: 30_000 });
  const unit = home.data?.unit;

  if (!unitCode) {
    return (
      <>
        <PageHeader title="My home" />
        <Card>
          <EmptyState
            icon={<Home className="size-6" />}
            title="No unit is linked to this account"
            description="My home shows the visitors, deliveries and daily help of one flat, villa, office or shop. Ask your site manager to link your account to your unit."
          />
        </Card>
      </>
    );
  }

  const links: { to: string; title: string; hint: string; icon: typeof Home; perms?: Permission[] }[] = [
    { to: paths.visitors, title: 'My visitors', hint: 'Invites, approvals and passes for your unit', icon: UserCheck, perms: ['visitors.view', 'visitors.view_all'] },
    { to: paths.visitorNew, title: 'Invite a guest', hint: 'Register a visitor in advance and share the pass', icon: UserPlus, perms: ['visitors.create'] },
    { to: paths.deliveries, title: 'My deliveries', hint: 'Parcels at the gate, held parcels and expected deliveries', icon: Package, perms: ['deliveries.view', 'deliveries.manage', 'deliveries.acknowledge'] },
    { to: '/notifications', title: 'Notifications', hint: 'Gate updates for your unit', icon: Bell },
  ];

  return (
    <>
      <PageHeader eyebrow={site?.name} title="My home" subtitle="Visitors, deliveries and daily help for your unit only. Other units' records are never shown here." />
      <Card className="mb-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-forest-50 p-2.5 text-forest-700" aria-hidden>
            <Building2 className="size-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-medium text-ink-3">{unit ? unitTypeLabel(unit.unitType) : 'Your unit'}</div>
            <div className="text-xl font-semibold tracking-tight text-ink">{unitCode}</div>
            {unit?.occupantName && <div className="text-sm text-ink-2">{unit.occupantName}</div>}
            {site && (
              <div className="mt-1 text-xs text-ink-3">
                {site.name} · {siteKindLabel(site.kind, unit?.siteType ?? site.siteType)}
              </div>
            )}
          </div>
        </div>
      </Card>
      <h2 className="mb-2.5 text-xs font-semibold tracking-wide text-ink-3 uppercase">Shortcuts</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {links
          .filter((l) => !l.perms || can(...l.perms))
          .map((l) => (
            <li key={l.to}>
              <Link
                to={l.to}
                className="flex min-h-[72px] items-center gap-3 rounded-xl border border-line bg-card p-4 shadow-[var(--shadow-card)] transition-colors hover:border-forest-200 hover:bg-forest-50/40"
              >
                <span className="rounded-lg bg-forest-50 p-2 text-forest-700" aria-hidden>
                  <l.icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-ink">{l.title}</span>
                  <span className="block text-[13px] text-ink-3">{l.hint}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
              </Link>
            </li>
          ))}
      </ul>
    </>
  );
}
