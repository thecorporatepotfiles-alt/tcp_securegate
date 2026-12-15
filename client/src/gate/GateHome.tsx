import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  BellRing,
  CarFront,
  ClipboardList,
  HardHat,
  History,
  KeyRound,
  Package,
  PackageCheck,
  QrCode,
  ShieldAlert,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtTime } from '../lib/format';
import type { Row } from '../lib/types';
import { cx } from '../components/ui';
import { useGate, useGateId } from './GateContext';
import { GateSpinner } from './gateUi';
import { verifyPath } from './modes';

export interface GateHomeData {
  gate: { id: number; code: string; name: string; gateType: string; locationId: number; locationName: string };
  generatedAt: string;
  /** What the gate may offer (organization settings). Absent on older servers. */
  options?: { allowIntercomConfirmation: boolean; allowHoldAtGate: boolean };
  insideByCategory: Record<string, number>;
  counts: {
    eventsToday: number;
    failuresToday: number;
    visitorsWaiting: number;
    visitorsExpectedToday: number;
    deliveriesOpen: number;
    /** Parcels left at the gate and not collected yet. */
    parcelsHeld?: number;
    openAlerts: number | null;
    myPendingReviews: number;
    myApprovedReviews: number;
  };
}

export function useGateHome(gateId: number) {
  return useQuery({ queryKey: ['gate', gateId, 'home'], queryFn: () => api.get<GateHomeData>(`/gate/${gateId}/home`), refetchInterval: 15_000 });
}

interface Tile {
  to: string;
  title: string;
  hint: string;
  icon: LucideIcon;
  primary?: boolean;
  badge?: number | null;
  badgeTone?: 'gold' | 'red';
}

function TileLink({ t }: { t: Tile }) {
  return (
    <Link
      to={t.to}
      className={cx(
        'group relative flex min-h-[132px] flex-col justify-between rounded-2xl border p-4 transition-colors sm:min-h-[150px] sm:p-5',
        t.primary ? 'border-gold-400/70 bg-gold-400 text-forest-950 hover:bg-gold-300' : 'border-white/10 bg-forest-900 text-white hover:border-gold-400/50 hover:bg-forest-800',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <t.icon className={cx('size-9 sm:size-10', t.primary ? 'text-forest-900' : 'text-gold-400')} aria-hidden />
        {t.badge ? (
          <span className={cx('min-w-7 rounded-full px-2 py-0.5 text-center text-sm font-bold', t.badgeTone === 'red' ? 'bg-[#e34948] text-white' : 'bg-gold-400 text-forest-950')}>{t.badge}</span>
        ) : null}
      </div>
      <div>
        <div className="text-[17px] leading-tight font-semibold sm:text-lg">{t.title}</div>
        <div className={cx('mt-0.5 text-[13px] leading-snug', t.primary ? 'text-forest-900/80' : 'text-forest-200/70')}>{t.hint}</div>
      </div>
    </Link>
  );
}

export function GateHome() {
  const gateId = useGateId();
  const { site } = useGate();
  const { can } = useAuth();
  const home = useGateHome(gateId);
  const reviews = useQuery({
    queryKey: ['gate', gateId, 'my-reviews'],
    queryFn: () => api.get<{ items: Row[] }>('/manual-reviews', { mine: true, pageSize: 20 }),
    refetchInterval: 15_000,
  });
  const c = home.data?.counts;
  const inside = home.data?.insideByCategory ?? {};
  const staffInside = (inside.CONTRACTOR ?? 0) + (inside.VENDOR ?? 0) + (inside.SERVICE ?? 0);
  const approved = (reviews.data?.items ?? []).filter((r) => r.status === 'APPROVED');
  const pending = (reviews.data?.items ?? []).filter((r) => r.status === 'PENDING');

  const commercial = site?.siteType === 'COMMERCIAL';
  const byUnit = commercial ? 'By office or company' : site?.siteType === 'RESIDENTIAL' ? 'By flat or family' : 'By unit or occupant';
  const holdAllowed = home.data?.options?.allowHoldAtGate !== false;
  const tiles: Tile[] = [
    {
      to: verifyPath('PERSONNEL'),
      title: commercial ? 'Verify Employee / Staff' : site?.siteType === 'RESIDENTIAL' ? 'Verify Resident / Staff' : 'Verify Access Card',
      hint: commercial || site?.siteType === 'RESIDENTIAL' ? 'Access card / mock reader' : 'Residents, employees, staff',
      icon: BadgeCheck,
      primary: true,
    },
    { to: verifyPath('VISITOR'), title: 'Scan Visitor QR', hint: 'Pass QR or visit reference', icon: QrCode, primary: true },
    { to: '/gate/record/ENTRY', title: 'Record Entry', hint: 'Choose type, verify, record', icon: ArrowDownLeft },
    { to: '/gate/record/EXIT', title: 'Record Exit', hint: 'Choose type, verify, record', icon: ArrowUpRight },
    { to: '/gate/walk-in', title: 'Walk-in Visitor', hint: `${byUnit}; unit is asked`, icon: UserPlus },
    { to: '/gate/visitors', title: 'Visitor Queue', hint: 'Waiting for units, intercom, inside', icon: Users, badge: c?.visitorsWaiting },
    { to: verifyPath('CONTRACTOR'), title: 'Verify Staff & Vendors', hint: 'Daily help, vendors, contractors', icon: HardHat },
    { to: verifyPath('TEMPORARY'), title: 'Verify Temporary Pass', hint: 'Movers, interiors, forgotten cards', icon: KeyRound },
    { to: '/gate/deliveries', title: 'Register Delivery', hint: `${byUnit}; couriers in & out`, icon: Package, badge: c?.deliveriesOpen },
  ];
  if (holdAllowed || (c?.parcelsHeld ?? 0) > 0)
    tiles.push({ to: '/gate/deliveries?tab=held', title: 'Held Parcels', hint: 'Left at the gate; mark collected', icon: PackageCheck, badge: c?.parcelsHeld });
  tiles.push(
    { to: verifyPath('VEHICLE'), title: 'Vehicle Entry & Exit', hint: 'Plate check against the register', icon: CarFront },
    { to: '/gate/recent', title: 'View Recent Events', hint: 'This gate, latest first', icon: History },
  );
  if (can('alerts.view')) tiles.push({ to: '/gate/alerts', title: 'Review Alerts', hint: 'Open alerts at this site', icon: ShieldAlert, badge: c?.openAlerts, badgeTone: 'red' });

  return (
    <div className="space-y-5">
      {/* The tiles are the visual title; screen-reader and heading navigation still need one. */}
      <h1 className="sr-only">Gate home{home.data ? ` · ${home.data.gate.name}` : ''}</h1>
      {approved.length > 0 && (
        <Link to="/gate/reviews" className="flex items-center gap-3 rounded-2xl border border-[#5fd39a]/40 bg-[#1f8a5f]/20 px-4 py-3 text-white hover:bg-[#1f8a5f]/30">
          <ClipboardList className="size-6 text-[#5fd39a]" aria-hidden />
          <span className="text-[15px]">
            <strong>
              {approved.length} manual review{approved.length > 1 ? 's' : ''} approved
            </strong>{' '}
            — record the approved movement now.
          </span>
        </Link>
      )}
      {pending.length > 0 && (
        <Link to="/gate/reviews" className="flex items-center gap-3 rounded-2xl border border-gold-400/40 bg-gold-400/10 px-4 py-3 text-gold-200 hover:bg-gold-400/15">
          <BellRing className="size-6 text-gold-400" aria-hidden />
          <span className="text-[15px]">
            {pending.length} manual review{pending.length > 1 ? 's' : ''} awaiting a supervisor decision.
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {tiles.map((t) => (
          <TileLink key={t.to} t={t} />
        ))}
      </div>

      <section aria-label="Site status" className="rounded-2xl border border-white/10 bg-forest-900/70 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-semibold tracking-[0.12em] text-forest-200/70 uppercase">Recorded inside now · {home.data?.gate.locationName ?? '…'}</h2>
          {home.data && <span className="text-xs text-forest-200/70">Updated {fmtTime(home.data.generatedAt)} · refreshes every 15 s</span>}
        </div>
        {home.isLoading ? (
          <GateSpinner />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-9">
            {[
              [commercial ? 'Employees & staff' : site?.siteType === 'RESIDENTIAL' ? 'Residents & staff' : 'Residents, employees & staff', inside.PERSONNEL ?? 0],
              ['Visitors', inside.VISITOR ?? 0],
              ['Staff & vendors', staffInside],
              ['Temporary passes', inside.TEMPORARY ?? 0],
              ['Couriers', inside.DELIVERY ?? 0],
              ['Vehicles', inside.VEHICLE ?? 0],
              ['Parcels held', c?.parcelsHeld ?? 0],
              ['Gate events today', c?.eventsToday ?? 0],
              ['Failed checks today', c?.failuresToday ?? 0],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div className="text-2xl font-semibold text-white tabular-nums">{value}</div>
                <div className="text-xs text-forest-200/70">{label}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
