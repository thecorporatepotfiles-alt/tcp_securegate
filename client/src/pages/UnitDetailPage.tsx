import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, CarFront, ClipboardList, HardHat, Pencil, UserRound, Users } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime, siteKindLabel, unitTypeLabel } from '../lib/format';
import { paths } from '../lib/paths';
import { ButtonLink, Card, CardHeader, EmptyState, ErrorState, KeyValue, PageHeader, Spinner, StatTile } from '../components/ui';
import { UnitStatusBadge } from '../components/status';
import type { UnitView } from '../components/units/unitTypes';
import { DeliveriesCard, HostsCard, PeopleCard, RestrictedNote, StaffCard, VehiclesCard, VisitsCard } from '../components/units/UnitSections';

/**
 * One unit: its app accounts, people, vehicles, staff serving it, and recent visits and deliveries.
 * Staff with units.view open any unit at their sites; a host account opens only its own unit. Each
 * section needs its own view permission on the server and comes back null otherwise (a guard sees the
 * unit, its app accounts and counts), so hidden sections are left out and named in a short note.
 */
export default function UnitDetailPage() {
  const id = Number(useParams().id);
  const { can, me } = useAuth();
  const own = me?.user.unitId === id;
  const q = useQuery({
    queryKey: ['units', 'detail', id],
    queryFn: () => api.get<UnitView>(`/units/${id}`),
    enabled: Number.isInteger(id) && id > 0,
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 403)) && n < 2,
  });
  const back = can('units.view') ? { to: paths.units, label: 'Units' } : { to: paths.home, label: 'My home' };

  if (q.isLoading) return <Spinner />;
  if (q.error instanceof ApiError && q.error.status === 404) {
    return (
      <>
        <PageHeader back={back} title="Unit not found" />
        <Card>
          <EmptyState icon={<Building2 className="size-6" />} title="This unit does not exist or is not at your sites" description="Check the unit number, or open it from the units list." />
        </Card>
      </>
    );
  }
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const u = q.data;
  const workplace = u.unitType === 'OFFICE' || u.unitType === 'SHOP';
  const showPresence = own || can('presence.view');
  const hidden = [
    u.people === null && (workplace ? 'the team' : 'the household'),
    u.vehicles === null && 'vehicles',
    u.staff === null && 'staff & vendors',
    u.recentVisits === null && 'visits',
    u.recentDeliveries === null && 'deliveries',
  ].filter((x): x is string => !!x);
  const hiddenText = hidden.length ? [hidden[0].charAt(0).toUpperCase() + hidden[0].slice(1), ...hidden.slice(1)] : [];
  const restricted = !u.people && !u.vehicles && !u.staff && !u.recentVisits && !u.recentDeliveries;
  const details = (
    <Card>
      <CardHeader title="Unit details" />
      <KeyValue
        items={[
          { label: 'Site', value: `${u.locationName} · ${siteKindLabel('LOCATION', u.siteType)}` },
          { label: 'Block / tower / building', value: u.block },
          { label: 'Floor', value: u.floor ?? '—', hidden: u.floor == null },
          { label: 'Unit number', value: u.number },
          { label: 'Type', value: unitTypeLabel(u.unitType) },
          { label: workplace ? 'Occupant (tenant company)' : 'Occupant (household)', value: u.occupantName ?? 'Not recorded' },
          { label: 'Parking slots', value: u.parkingSlots ?? 'None recorded' },
          { label: 'Notes', value: u.notes, hidden: !u.notes },
          { label: 'Last updated', value: fmtDateTime(u.updatedAt), hidden: !u.updatedAt },
        ]}
      />
    </Card>
  );
  const place = [unitTypeLabel(u.unitType), u.block, u.floor != null && u.unitType !== 'VILLA' ? `Floor ${u.floor}` : null].filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={`${place} · ${u.locationName}`}
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {u.code}
              {u.occupantName && <span className="font-normal text-ink-2"> · {u.occupantName}</span>}
            </span>
            <UnitStatusBadge status={u.status} />
          </span>
        }
        subtitle={own ? 'Your unit, as the site office sees it.' : undefined}
        actions={
          <>
            {can('events.view') && (
              <ButtonLink to={`/register?unitId=${u.id}&unitCode=${encodeURIComponent(u.code)}`} icon={<ClipboardList className="size-4" />}>
                Gate register
              </ButtonLink>
            )}
            {u.canManage && can('units.manage') && (
              <ButtonLink to={paths.unitEdit(u.id)} variant="primary" icon={<Pencil className="size-4" />}>
                Edit unit
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={workplace ? 'Team' : 'People'} value={u.peopleCount} icon={<Users className="size-4" />} />
        <StatTile label="App accounts" value={u.hostCount} hint={u.hostCount ? undefined : 'Confirm visitors by intercom'} tone={u.hostCount ? 'neutral' : 'warning'} icon={<UserRound className="size-4" />} />
        <StatTile label="Vehicles" value={u.vehicleCount} icon={<CarFront className="size-4" />} />
        <StatTile label="Staff & vendors" value={u.staffCount} icon={<HardHat className="size-4" />} />
      </div>

      {hiddenText.length > 0 && (
        <div className="mb-5">
          <RestrictedNote hidden={hiddenText} all={restricted} />
        </div>
      )}

      {restricted ? (
        // Gate staff: the unit's app accounts first (who to notify, or confirm by intercom), then the details.
        <div className="grid max-w-3xl grid-cols-1 gap-5 lg:grid-cols-2">
          <HostsCard hosts={u.hosts} unitType={u.unitType} />
          {details}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="grid min-w-0 grid-cols-1 content-start gap-5">
            {u.people && <PeopleCard people={u.people} showPresence={showPresence} workplace={workplace} />}
            {u.staff && <StaffCard staff={u.staff} showPresence={showPresence} workplace={workplace} />}
            {u.recentVisits && <VisitsCard visits={u.recentVisits} />}
            {u.recentDeliveries && <DeliveriesCard deliveries={u.recentDeliveries} />}
          </div>
          <div className="grid min-w-0 grid-cols-1 content-start gap-5">
            {details}
            <HostsCard hosts={u.hosts} unitType={u.unitType} />
            {u.vehicles && <VehiclesCard vehicles={u.vehicles} showPresence={showPresence} parkingSlots={u.parkingSlots} />}
          </div>
        </div>
      )}
    </>
  );
}
