import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CarFront, KeyRound, Package, UserCheck } from 'lucide-react';
import { useAuth, useMe } from '../../lib/auth';
import { deliveryCategoryLabel, fmtDate, fmtTime, personSubline, staffCategoryLabel, vehicleCategoryLabel } from '../../lib/format';
import { paths } from '../../lib/paths';
import type { UnitHostRef } from '../../lib/types';
import { Avatar, Badge, Card, cx } from '../ui';
import { ApprovalMethodBadge, DeliveryStatusBadge, PersonStatusBadge, PresenceBadge, VehicleAuthBadge, VisitStatusBadge } from '../status';
import { dayText, hoursText, whenInSentence, whenText } from '../home/homeFormat';
import type { Presence, UnitDelivery, UnitPerson, UnitStaff, UnitVehicle, UnitVisit } from './unitTypes';

/** A card with a heading row and a divided list (or an empty line). */
export function SectionCard({ title, count, subtitle, action, empty, children }: { title: string; count?: number; subtitle?: ReactNode; action?: ReactNode; empty: string; children?: ReactNode[] }) {
  const items = children ?? [];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            {title}
            {count !== undefined && <span className="rounded-full bg-mute-bg px-2 py-0.5 text-[11px] font-semibold text-ink-3 tabular-nums">{count}</span>}
          </h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-ink-3">{subtitle}</p>}
        </div>
        {action}
      </div>
      {items.length ? <ul className="divide-y divide-line/80 border-t border-line/80">{items}</ul> : <p className="border-t border-line/80 px-5 py-4 text-[13px] text-ink-3">{empty}</p>}
    </Card>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <li className={cx('flex items-center gap-3 px-5 py-3', className)}>{children}</li>;
}

function MaybeLink({ to, children, className }: { to: string | null; children: ReactNode; className?: string }) {
  return to ? (
    <Link to={to} className={cx('hover:underline', className)}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}

/** Presence is shown only where the viewer may see it (site presence, or the unit's own hosts). */
function PresenceCell({ state, show }: { state: Presence; show: boolean }) {
  return show ? <PresenceBadge state={state} /> : null;
}

export function HostsCard({ hosts, unitType }: { hosts: UnitHostRef[]; unitType: string }) {
  const kind = unitType === 'OFFICE' || unitType === 'SHOP' ? 'office' : 'home';
  return (
    <SectionCard
      title="App accounts"
      count={hosts.length}
      subtitle={hosts.length ? 'Each is told when a visitor or parcel arrives, and can approve or decline.' : undefined}
      empty={`No app account for this ${kind}. The guard confirms its visitors by intercom or phone, with the name of the person who answered.`}
    >
      {hosts.map((h) => (
        <Row key={h.userId}>
          <Avatar name={h.name} size={32} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{h.name}</span>
          <Badge tone="info" icon={false}>
            Host
          </Badge>
        </Row>
      ))}
    </SectionCard>
  );
}

export function PeopleCard({ people, showPresence, workplace }: { people: UnitPerson[]; showPresence: boolean; workplace: boolean }) {
  const { can } = useAuth();
  const active = people.filter((p) => p.status === 'ACTIVE').length;
  return (
    <SectionCard title={workplace ? 'Team' : 'Household'} count={active} subtitle={people.length > active ? `${people.length - active} inactive record${people.length - active === 1 ? '' : 's'} listed last` : undefined} empty="Nobody is registered to this unit yet.">
      {people.map((p) => (
        <Row key={p.id}>
          <Avatar name={p.name} size={34} />
          <div className="min-w-0 flex-1">
            <MaybeLink to={can('personnel.view') ? paths.person(p.id) : null} className="block truncate text-sm font-medium text-ink">
              {p.name}
            </MaybeLink>
            <div className="text-xs break-words text-ink-3">
              {personSubline(p.personType, p.relationship)} · <span className="font-mono whitespace-nowrap">{p.memberCode}</span>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {p.status !== 'ACTIVE' ? <PersonStatusBadge status={p.status} /> : <PresenceCell state={p.presenceState} show={showPresence} />}
          </div>
        </Row>
      ))}
    </SectionCard>
  );
}

export function VehiclesCard({ vehicles, showPresence, parkingSlots }: { vehicles: UnitVehicle[]; showPresence: boolean; parkingSlots: string | null }) {
  const { can } = useAuth();
  const me = useMe();
  return (
    <SectionCard title="Vehicles" count={vehicles.length} subtitle={parkingSlots ? `Parking: ${parkingSlots}` : undefined} empty="No vehicles are registered to this unit.">
      {vehicles.map((v) => (
        <Row key={v.id}>
          <span className="rounded-lg bg-forest-50 p-2 text-forest-700" aria-hidden>
            <CarFront className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <MaybeLink to={can('vehicles.view') ? paths.vehicle(v.id) : null} className="block truncate font-mono text-[13px] font-semibold tracking-wide text-ink">
              {v.registration}
            </MaybeLink>
            <div className="text-xs break-words text-ink-3">
              {[vehicleCategoryLabel(v.category, me.options.vehicleCategories), v.makeModel, v.colour].filter(Boolean).join(' · ')}
              {v.parkingSlot && (
                <>
                  {' · '}
                  <span className="whitespace-nowrap">Slot {v.parkingSlot}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {v.authorizationStatus !== 'AUTHORIZED' && <VehicleAuthBadge status={v.authorizationStatus} />}
            <PresenceCell state={v.presenceState} show={showPresence} />
          </div>
        </Row>
      ))}
    </SectionCard>
  );
}

export function StaffCard({ staff, showPresence, workplace }: { staff: UnitStaff[]; showPresence: boolean; workplace: boolean }) {
  const { can } = useAuth();
  return (
    <SectionCard
      title={workplace ? 'Staff & vendors serving this unit' : 'Daily help & vendors'}
      count={staff.length}
      subtitle="Their entries and exits notify the unit’s app accounts."
      empty="No staff or vendors are registered for this unit."
    >
      {staff.map((s) => (
        <Row key={s.id}>
          <Avatar name={s.name} size={34} tone="gold" />
          <div className="min-w-0 flex-1">
            <MaybeLink to={can('contractors.view') ? paths.staffMember(s.id) : null} className="block truncate text-sm font-medium text-ink">
              {s.name}
            </MaybeLink>
            <div className="text-xs break-words text-ink-2">{[s.role, staffCategoryLabel(s.category), s.companyName].filter(Boolean).join(' · ')}</div>
            <div className="text-xs break-words text-ink-3">
              {hoursText(s.windowStart, s.windowEnd, s.allowedDays)}
              {s.validUntil ? ` · until ${fmtDate(s.validUntil)}` : ''}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {s.status !== 'ACTIVE' ? <PersonStatusBadge status={s.status} /> : <PresenceCell state={s.presenceState} show={showPresence} />}
          </div>
        </Row>
      ))}
    </SectionCard>
  );
}

export function VisitsCard({ visits }: { visits: UnitVisit[] }) {
  const { can } = useAuth();
  const canOpen = can('visitors.view', 'visitors.view_all');
  return (
    <SectionCard title="Recent visits" subtitle="The latest 10 visits to this unit." empty="No visits recorded for this unit.">
      {visits.map((v) => (
        <Row key={v.id} className="items-start">
          <span className="mt-0.5 rounded-full bg-gold-100 p-2 text-gold-600" aria-hidden>
            <UserCheck className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <MaybeLink to={canOpen ? paths.visit(v.id) : null} className="block truncate text-sm font-medium text-ink">
              {v.visitorName}
            </MaybeLink>
            <div className="text-xs break-words text-ink-3">
              {dayText(v.visitDate)}
              {v.expectedArrival ? ` · ${fmtTime(v.expectedArrival)}` : ''} · {v.source === 'WALK_IN' ? 'Walk-in' : 'Invited'} · <span className="font-mono whitespace-nowrap">{v.reference}</span>
            </div>
            {v.approvalMethod && (
              <div className="mt-1">
                <ApprovalMethodBadge method={v.approvalMethod} />
              </div>
            )}
          </div>
          <span className="shrink-0">
            <VisitStatusBadge status={v.status} />
          </span>
        </Row>
      ))}
    </SectionCard>
  );
}

export function DeliveriesCard({ deliveries }: { deliveries: UnitDelivery[] }) {
  const { can } = useAuth();
  const me = useMe();
  const canOpen = can('deliveries.view', 'deliveries.manage', 'deliveries.acknowledge');
  return (
    <SectionCard title="Recent deliveries" subtitle="The latest 10 deliveries for this unit." empty="No deliveries recorded for this unit.">
      {deliveries.map((d) => (
        <Row key={d.id} className="items-start">
          <span className="mt-0.5 rounded-full bg-info-bg p-2 text-info" aria-hidden>
            <Package className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <MaybeLink to={canOpen ? paths.delivery(d.id) : null} className="block truncate text-sm font-medium text-ink">
              {d.company ?? 'Delivery'}
            </MaybeLink>
            <div className="text-xs break-words text-ink-3">
              {deliveryCategoryLabel(d.category, me.options.deliveryCategories)} · {d.arrivedAt ? whenText(d.arrivedAt) : 'Not arrived yet'} · <span className="font-mono whitespace-nowrap">{d.reference}</span>
            </div>
            {d.collectedAt && <div className="text-xs text-ink-3">Collected {whenInSentence(d.collectedAt)}</div>}
          </div>
          <span className="shrink-0">
            <DeliveryStatusBadge status={d.status} heldAtGate={d.heldAtGate} collectedAt={d.collectedAt} />
          </span>
        </Row>
      ))}
    </SectionCard>
  );
}

/** What a role without the site-office view still gets, and why the rest is hidden. */
export function RestrictedNote({ hidden, all = false }: { hidden: string[]; all?: boolean }) {
  if (!hidden.length) return null;
  return (
    <div className="flex gap-3 rounded-xl border border-line bg-card px-4 py-3 text-sm shadow-[var(--shadow-card)]">
      <KeyRound className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
      <p className="text-ink-2">
        {all ? 'Your role sees the unit, its app accounts and counts. ' : ''}
        {listText(hidden)} {hidden.length === 1 ? 'is' : 'are'} shown to the site office and to the unit itself.
      </p>
    </div>
  );
}

function listText(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
