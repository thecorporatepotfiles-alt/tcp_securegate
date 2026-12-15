import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, CarFront } from 'lucide-react';
import { useMe } from '../../lib/auth';
import { fmtTime, personSubline, registerCategoryLabel, vehicleCategoryLabel } from '../../lib/format';
import { recordPath } from '../../lib/paths';
import { Avatar, Badge, Button, cx } from '../ui';
import { VehicleAuthBadge } from '../status';
import type { HomeActivity, HomeMember, HomeStaff, HomeVehicle } from './homeTypes';
import { allowedToday, hoursText, whenText } from './homeFormat';
import { ListCard } from './HomeSection';

/** Inside / Outside, from recorded gate movement. */
function HereBadge({ inside }: { inside: boolean }) {
  return inside ? <Badge tone="success">Inside</Badge> : <Badge tone="neutral" icon={false}>Outside</Badge>;
}

/** Today's attendance of the unit's daily help (or an office's staff & vendors): in and out times. */
export function StaffTodayList({ staff }: { staff: HomeStaff[] }) {
  return (
    <ListCard>
      {staff.map((s) => {
        const expected = allowedToday(s.allowedDays);
        const attendance = s.firstEntryAt ? `In ${fmtTime(s.firstEntryAt)}${s.lastExitAt && !s.inside ? ` · Out ${fmtTime(s.lastExitAt)}` : ''}` : null;
        return (
          <li key={s.contractorId} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={s.name} size={36} tone="gold" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">{s.name}</div>
              <div className="text-[13px] break-words text-ink-2">{[s.role, hoursText(s.windowStart, s.windowEnd, s.allowedDays)].filter(Boolean).join(' · ')}</div>
              <div className={cx('text-xs', attendance ? 'font-medium text-ink-2' : 'text-ink-3')}>{attendance ?? (expected ? 'Not in yet today' : 'Not expected today')}</div>
            </div>
            {s.inside ? <Badge tone="success">Inside</Badge> : s.firstEntryAt ? <Badge tone="neutral" icon={false}>Left</Badge> : <Badge tone="neutral" icon={false}>{expected ? 'Not in' : 'Day off'}</Badge>}
          </li>
        );
      })}
    </ListCard>
  );
}

/** The household (or, for an office, the team) linked to the unit. */
export function MembersList({ members, meName }: { members: HomeMember[]; meName?: string }) {
  const [all, setAll] = useState(false);
  const limit = 6;
  const shown = all ? members : members.slice(0, limit);
  return (
    <>
      <ListCard>
        {shown.map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
            <Avatar name={m.name} size={34} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-ink">
                {m.name}
                {meName && m.name === meName && <span className="ml-1 text-xs font-normal text-ink-3">(you)</span>}
              </div>
              <div className="truncate text-xs text-ink-3">{personSubline(m.personType, m.relationship)}</div>
            </div>
            <HereBadge inside={m.presence === 'INSIDE'} />
          </li>
        ))}
      </ListCard>
      {members.length > limit && (
        <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${members.length}`}
        </Button>
      )}
    </>
  );
}

/** Vehicles registered to the unit, with their parking slot and recorded status. */
export function VehiclesList({ vehicles }: { vehicles: HomeVehicle[] }) {
  const me = useMe();
  return (
    <ListCard>
      {vehicles.map((v) => (
        <li key={v.id} className="flex items-center gap-3 px-4 py-2.5">
          <span className="rounded-lg bg-forest-50 p-2 text-forest-700" aria-hidden>
            <CarFront className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-mono text-[13px] font-semibold tracking-wide text-ink">{v.registration}</div>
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
            <HereBadge inside={v.presence === 'INSIDE'} />
            {v.authorizationStatus !== 'AUTHORIZED' && <VehicleAuthBadge status={v.authorizationStatus} />}
          </div>
        </li>
      ))}
    </ListCard>
  );
}

/** Links a host may open: its own visits and deliveries. People, staff, vehicle and register pages are site-staff screens. */
const HOST_LINKABLE = new Set(['VISITOR', 'DELIVERY']);

/** Recent gate movement linked to the unit (its people, visitors, daily help, vehicles and deliveries). */
export function ActivityList({ items, workplace }: { items: HomeActivity[]; workplace?: boolean }) {
  const [all, setAll] = useState(false);
  // Seen from the unit: its own people are the household (or team); service staff are its daily help.
  const kind = (category: string) => (category === 'PERSONNEL' ? (workplace ? 'Team' : 'Household') : category === 'SERVICE' && !workplace ? 'Daily help' : registerCategoryLabel(category));
  const limit = 8;
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      <ListCard>
        {shown.map((e) => {
          const entry = e.eventType === 'ENTRY';
          const href = HOST_LINKABLE.has(e.subjectType) ? recordPath(e.subjectType, e.subjectId) : null;
          const name = e.subjectName ?? kind(e.category);
          return (
            <li key={e.id} className={cx('flex items-center gap-3 px-4 py-2.5', e.voided ? 'opacity-70' : null)}>
              <span className={cx('rounded-full p-1.5', entry ? 'bg-ok-bg text-ok' : 'bg-info-bg text-info')} aria-hidden>
                {entry ? <ArrowDownLeft className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cx('truncate text-sm text-ink', !!e.voided && 'line-through')}>
                  {href ? (
                    <Link to={href} className="font-medium hover:underline">
                      {name}
                    </Link>
                  ) : (
                    <span className="font-medium">{name}</span>
                  )}{' '}
                  <span className="text-ink-2">{entry ? 'entered' : 'left'}</span>
                </div>
                <div className="truncate text-xs text-ink-3">
                  {kind(e.category)}
                  {e.gateName ? ` · ${e.gateName}` : ''}
                  {e.voided ? ' · Corrected (voided)' : ''}
                </div>
              </div>
              <span className="shrink-0 text-right text-xs text-ink-3 tabular-nums">{whenText(e.recordedAt)}</span>
            </li>
          );
        })}
      </ListCard>
      {items.length > limit && (
        <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </Button>
      )}
    </>
  );
}
