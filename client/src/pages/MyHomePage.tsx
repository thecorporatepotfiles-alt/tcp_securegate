import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, Home, Package, PackagePlus, UserPlus } from 'lucide-react';
import { ApiError, api, type Page } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { siteKindLabel, unitTypeLabel } from '../lib/format';
import { paths } from '../lib/paths';
import { Button, ButtonLink, Card, EmptyState, ErrorState, Spinner, cx } from '../components/ui';
import { HOME_KEY, isWorkplace, type HomeData, type HomeUpcomingVisit } from '../components/home/homeTypes';
import { HomeSection, ListCard, QuietEmpty } from '../components/home/HomeSection';
import { InsideVisitRow, PendingVisitCard, UpcomingVisitRow, isAtGate } from '../components/home/VisitorCards';
import { DeliveryCard, ExpectedDeliveryRow } from '../components/home/DeliveryCards';
import { ActivityList, MembersList, StaffTodayList, VehiclesList } from '../components/home/HomeLists';
import { InviteGuestDialog } from '../components/home/InviteGuestDialog';
import { ExpectDeliveryDialog } from '../components/home/ExpectDeliveryDialog';
import { VisitPassDialog } from '../components/home/VisitPassDialog';
import { OutlineButton } from '../components/home/buttons';

interface ExpectedDelivery {
  id: number;
  company: string | null;
  description: string | null;
  category: string | null;
  expectedAt: string | null;
  itemCount: number | null;
}

/**
 * My home: the landing page of host accounts (residents and employees), for their own unit only.
 * Phone-first: what needs an answer comes first (visitors at the gate, parcels at the gate), then
 * expected guests, who is inside, daily help, the household, vehicles and recent gate activity.
 */
export default function MyHomePage() {
  const me = useMe();
  const { can } = useAuth();
  const hasUnit = me.user.unitId != null || !!me.user.unitCode;
  const home = useQuery({
    queryKey: HOME_KEY,
    queryFn: () => api.get<HomeData>('/me/home'),
    enabled: hasUnit,
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 403)) && n < 2,
    refetchInterval: 20_000,
  });
  const canExpectDelivery = can('deliveries.acknowledge');
  const expected = useQuery({
    queryKey: ['deliveries', 'list', 'home-expected'],
    queryFn: () => api.get<Page<ExpectedDelivery>>('/deliveries', { status: 'EXPECTED', pageSize: 10 }),
    enabled: hasUnit && canExpectDelivery && home.isSuccess,
    refetchInterval: 60_000,
  });
  const [inviting, setInviting] = useState(false);
  const [expecting, setExpecting] = useState(false);
  const [passFor, setPassFor] = useState<HomeUpcomingVisit | null>(null);

  const noUnit = !hasUnit || (home.error instanceof ApiError && home.error.status === 404);
  if (noUnit) {
    const host = me.user.role === 'HOST';
    return (
      <>
        <h1 className="mb-6 text-2xl font-semibold tracking-tight text-ink">My home</h1>
        <Card>
          <EmptyState
            icon={<Home className="size-6" />}
            title="No unit is linked to this account"
            description={
              host
                ? 'My home shows the visitors, deliveries and daily help of one flat, villa, office or shop. Ask your site office to link your account to your unit.'
                : 'My home is for resident and employee accounts, for their own flat, villa, office or shop. Your role works from its own screens.'
            }
            action={
              host ? undefined : (
                <ButtonLink to="/" variant="primary">
                  Go to my start page
                </ButtonLink>
              )
            }
          />
        </Card>
      </>
    );
  }
  if (home.isLoading) return <Spinner label="Loading your home…" />;
  if (home.isError || !home.data) return <ErrorState error={home.error} onRetry={() => home.refetch()} />;

  const d = home.data;
  const u = d.unit;
  const workplace = isWorkplace(u.unitType);
  const atGate = d.pendingApprovals.filter(isAtGate);
  const inAdvance = d.pendingApprovals.filter((v) => !isAtGate(v));
  // Requests this account can answer, and its own invites that someone else decides (another host,
  // the approver, or the guard by intercom): those are shown, but not as something to act on.
  const toApprove = inAdvance.filter((v) => v.canDecide);
  const awaitingOthers = inAdvance.filter((v) => !v.canDecide);
  const undecidedParcels = d.deliveriesAtGate.filter((x) => !x.heldAtGate || x.collectedAt);
  const heldParcels = d.deliveriesAtGate.filter((x) => !!x.heldAtGate && !x.collectedAt);
  const canInvite = can('visitors.create');
  const otherHosts = d.hosts.filter((h) => h.userId !== me.user.id);
  const place = [unitTypeLabel(u.unitType), u.block, u.floor != null && u.unitType !== 'VILLA' ? `Floor ${u.floor}` : null].filter(Boolean).join(' · ');
  const expectedDeliveries = [...(expected.data?.items ?? [])].sort((a, b) => (a.expectedAt ?? '9').localeCompare(b.expectedAt ?? '9'));

  const stats = [
    {
      // Visitors first; when only parcels are waiting, the tile opens the deliveries section.
      href: atGate.length || !undecidedParcels.length ? '#waiting' : '#deliveries',
      label: 'At the gate',
      value: atGate.length + undecidedParcels.length,
      urgent: atGate.length + undecidedParcels.length > 0,
    },
    { href: '#deliveries', label: 'Parcels held', value: heldParcels.length, urgent: false },
    { href: '#inside', label: 'Guests inside', value: d.visitorsInside.length, urgent: false },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      {/* Unit card: who this home is, and the two things a host starts from here. */}
      <section className="relative mb-6 overflow-hidden rounded-2xl bg-forest-900 px-5 py-5 text-white shadow-[var(--shadow-card)] sm:px-6">
        <div className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-forest-700/40" aria-hidden />
        <div className="relative">
          <div className="text-[11px] font-semibold tracking-[0.14em] text-gold-400 uppercase">My home · {siteKindLabel('LOCATION', u.siteType)}</div>
          <div className="mt-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[28px] leading-tight font-semibold tracking-tight">
                <span className="sr-only">My home: </span>
                {u.code}
              </h1>
              {u.occupantName && <div className="text-base font-medium text-forest-100">{u.occupantName}</div>}
              <div className="mt-1 text-[13px] text-forest-200">
                {place} · {u.locationName}
              </div>
            </div>
            <Link
              to={paths.unit(u.id)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/20 px-2.5 py-1.5 text-[13px] font-medium text-forest-100 hover:bg-white/10"
            >
              <Building2 className="size-4" aria-hidden />
              <span className="hidden sm:inline">Unit details</span>
              <span className="sm:hidden">Details</span>
            </Link>
          </div>
          <p className="mt-2 text-[13px] text-forest-200">
            {otherHosts.length
              ? `You and ${otherHosts.map((h) => h.name).join(', ')} answer for this ${unitTypeLabel(u.unitType).toLowerCase()} in the app.`
              : `You are the only app account for this ${unitTypeLabel(u.unitType).toLowerCase()}.`}{' '}
            Only your unit’s records are shown here.
          </p>
          <ul className="mt-4 grid grid-cols-3 gap-2">
            {stats.map((s) => (
              <li key={s.label}>
                <a
                  href={s.href}
                  onClick={(e) => {
                    e.preventDefault();
                    document.querySelector(s.href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    const heading = document.querySelector<HTMLElement>(`${s.href} h2`);
                    if (heading) {
                      heading.tabIndex = -1;
                      heading.focus({ preventScroll: true });
                    }
                  }}
                  className={cx('block rounded-xl px-3 py-2.5 transition-colors', s.urgent ? 'bg-gold-500 text-forest-950 hover:bg-gold-400' : 'bg-white/10 hover:bg-white/15')}
                >
                  <span className="block text-2xl leading-none font-semibold tabular-nums">{s.value}</span>
                  <span className={cx('mt-1 block text-[12px] leading-tight font-medium', s.urgent ? 'text-forest-950' : 'text-forest-100')}>{s.label}</span>
                </a>
              </li>
            ))}
          </ul>
          {(canInvite || canExpectDelivery) && (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:flex">
              {canInvite && (
                <OutlineButton tone="gold" icon={<UserPlus className="size-5" />} onClick={() => setInviting(true)}>
                  Invite a guest
                </OutlineButton>
              )}
              {canExpectDelivery && (
                <OutlineButton tone="light" icon={<PackagePlus className="size-5" />} onClick={() => setExpecting(true)}>
                  Expect a delivery
                </OutlineButton>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-x-6 gap-y-7 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-7">
          <HomeSection
            id="waiting"
            title="Waiting at the gate"
            count={atGate.length}
            tone="attention"
            hint={atGate.length ? (workplace ? 'Approve or decline: reception is waiting for your answer.' : 'Approve or decline: the guard is waiting for your answer.') : undefined}
          >
            {atGate.length ? (
              <div className="grid grid-cols-1 gap-3">
                {atGate.map((v) => (
                  <PendingVisitCard key={v.id} visit={v} unitType={u.unitType} />
                ))}
              </div>
            ) : (
              <QuietEmpty>Nobody is waiting for you at the gate.</QuietEmpty>
            )}
          </HomeSection>

          {toApprove.length > 0 && (
            <HomeSection title="Visitors to approve" count={toApprove.length} tone="attention" hint="Registered for your unit in advance. A pass is issued once approved.">
              <div className="grid grid-cols-1 gap-3">
                {toApprove.map((v) => (
                  <PendingVisitCard key={v.id} visit={v} unitType={u.unitType} />
                ))}
              </div>
            </HomeSection>
          )}

          {awaitingOthers.length > 0 && (
            <HomeSection title="Waiting for a decision" count={awaitingOthers.length} hint="Invites you registered that someone else decides. Each card says who.">
              <div className="grid grid-cols-1 gap-3">
                {awaitingOthers.map((v) => (
                  <PendingVisitCard key={v.id} visit={v} unitType={u.unitType} />
                ))}
              </div>
            </HomeSection>
          )}

          <HomeSection
            id="deliveries"
            title="Deliveries at the gate"
            count={d.deliveriesAtGate.length}
            tone={undecidedParcels.length ? 'attention' : 'default'}
            hint={d.options.allowHoldAtGate ? 'Let the courier come to your door, leave the parcel at the gate, or decline.' : 'Let the courier come to your door, or decline.'}
            action={
              <Link to={paths.deliveries} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-forest-700 hover:underline">
                All deliveries
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            }
          >
            {d.deliveriesAtGate.length ? (
              <div className="grid grid-cols-1 gap-3">
                {[...undecidedParcels, ...heldParcels].map((x) => (
                  <DeliveryCard key={x.id} delivery={x} />
                ))}
              </div>
            ) : (
              <QuietEmpty>No parcels at the gate for you.</QuietEmpty>
            )}
            {expectedDeliveries.length > 0 && (
              <div className="mt-4">
                <h3 className="mb-2 text-[13px] font-semibold text-ink-2">Expected deliveries</h3>
                <ListCard>
                  {expectedDeliveries.map((x) => (
                    <ExpectedDeliveryRow key={x.id} delivery={x} />
                  ))}
                </ListCard>
              </div>
            )}
          </HomeSection>

          <HomeSection
            title="Expected visitors"
            count={d.upcomingVisits.length}
            hint="Approved visits for the next 7 days. Share the pass as a QR image."
            action={
              canInvite ? (
                <Button size="sm" icon={<UserPlus className="size-4" />} onClick={() => setInviting(true)}>
                  Invite a guest
                </Button>
              ) : undefined
            }
          >
            {d.upcomingVisits.length ? (
              <ListCard>
                {d.upcomingVisits.map((v) => (
                  <UpcomingVisitRow key={v.id} visit={v} onShowPass={setPassFor} />
                ))}
              </ListCard>
            ) : (
              <QuietEmpty>No visitors expected. Invite a guest to give them a pass.</QuietEmpty>
            )}
          </HomeSection>

          <HomeSection id="inside" title="Visitors inside now" count={d.visitorsInside.length}>
            {d.visitorsInside.length ? (
              <ListCard>
                {d.visitorsInside.map((v) => (
                  <InsideVisitRow key={v.id} visit={v} />
                ))}
              </ListCard>
            ) : (
              <QuietEmpty>None of your visitors is inside right now.</QuietEmpty>
            )}
          </HomeSection>
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-7">
          <HomeSection
            title={workplace ? 'Staff & vendors today' : 'Daily help today'}
            count={d.staffToday.length}
            hint={d.staffToday.length ? 'In and out times recorded at the gate today.' : undefined}
          >
            {d.staffToday.length ? (
              <StaffTodayList staff={d.staffToday} />
            ) : (
              <QuietEmpty>{workplace ? 'No staff or vendors are registered for your office.' : 'No daily help is registered for your home.'} The site office registers them.</QuietEmpty>
            )}
          </HomeSection>

          <HomeSection title={workplace ? 'Our team' : 'My household'} count={d.household.length}>
            {d.household.length ? <MembersList members={d.household} meName={me.user.displayName} /> : <QuietEmpty>Nobody is registered to this unit yet.</QuietEmpty>}
          </HomeSection>

          <HomeSection title="My vehicles" count={d.vehicles.length} hint={u.parkingSlots ? `Parking: ${u.parkingSlots}` : undefined}>
            {d.vehicles.length ? <VehiclesList vehicles={d.vehicles} /> : <QuietEmpty>No vehicles are registered to this unit.</QuietEmpty>}
          </HomeSection>

          <HomeSection title="Recent activity" hint="Gate entries and exits linked to your unit.">
            {d.recentActivity.length ? <ActivityList items={d.recentActivity} workplace={workplace} /> : <QuietEmpty>No gate activity recorded for your unit yet.</QuietEmpty>}
          </HomeSection>

          <p className="flex items-start gap-2 text-xs text-ink-3">
            <Package className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Notifications are in-app. The guard always verifies passes and records entry and exit at the gate.
          </p>
        </div>
      </div>

      {canInvite && <InviteGuestDialog open={inviting} onClose={() => setInviting(false)} unit={u} autoApprove={d.options.autoApproveHostInvites} />}
      {canExpectDelivery && <ExpectDeliveryDialog open={expecting} onClose={() => setExpecting(false)} unit={u} />}
      <VisitPassDialog visitId={passFor?.id ?? null} visitorName={passFor?.visitorName} unit={u} onClose={() => setPassFor(null)} />
    </div>
  );
}
