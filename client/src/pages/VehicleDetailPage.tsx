import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CarFront, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLocationScope } from '../lib/location';
import { fmtDate, fmtDateTime, vehicleCategoryLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { ButtonLink, Card, CardHeader, ErrorState, KeyValue, Notice, PageHeader, Pill, Spinner } from '../components/ui';
import { DeliveryStatusBadge, PresenceBadge, VehicleAuthBadge, VisitStatusBadge } from '../components/status';
import { MovementTable } from '../components/MovementTable';
import { UnitLink, useUnitDetail } from '../components/people/unitSummary';
import { vehicleOwnerTypeLabel } from '../components/people/peopleText';

export default function VehicleDetailPage() {
  const id = Number(useParams().id);
  const { me } = useAuth();
  const { locations } = useLocationScope();
  const q = useQuery({ queryKey: ['vehicles', 'detail', id], queryFn: () => api.get<Row>(`/vehicles/${id}`) });
  // The vehicle row carries the unit code only; the unit gives its occupant ("A-1204 · Mehta family").
  const unit = useUnitDetail(q.data?.unitId ?? null);
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const v = q.data;
  const catLabel = vehicleCategoryLabel(v.category, me?.options.vehicleCategories);
  const ownerLink = v.personnelId ? paths.person(v.personnelId) : v.contractorId ? paths.staffMember(v.contractorId) : null;
  const otherSites = (v.authorizedLocations as Row[]).filter((l) => l.id !== v.locationId);
  const linkedVisits = (v.linkedVisits ?? []) as Row[];
  const linkedDeliveries = (v.linkedDeliveries ?? []) as Row[];
  // Only the vehicle's own site can change it; one merely authorized at this account's site is read-only here.
  const canEdit = !!v.canManage && locations.some((l) => l.id === v.locationId);

  return (
    <>
      <PageHeader
        back={{ to: paths.vehicles, label: 'Vehicles' }}
        eyebrow={`Vehicle · ${vehicleOwnerTypeLabel(v.ownerType)}`}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-full bg-forest-100 text-forest-700">
              <CarFront className="size-5" aria-hidden />
            </span>
            <span className="font-mono tracking-wide">{v.registration}</span>
            <VehicleAuthBadge status={v.authorizationStatus} />
          </span>
        }
        subtitle={[catLabel, v.makeModel, v.colour].filter(Boolean).join(' · ')}
        actions={
          canEdit && (
            <ButtonLink to={`${paths.vehicle(id)}/edit`} icon={<Pencil className="size-4" />}>
              Edit
            </ButtonLink>
          )
        }
      />
      <Notice tone="info" className="mb-5">
        Vehicle entries and exits are recorded for the vehicle only and never mark the people in it as inside. Guards check plates against this register; there is no automatic
        number-plate recognition.
      </Notice>
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Vehicle details" />
          <KeyValue
            items={[
              { label: 'Registration', value: <span className="font-mono">{v.registration}</span> },
              { label: 'Category', value: catLabel },
              { label: 'Make / model', value: v.makeModel },
              { label: 'Colour', value: v.colour },
              { label: 'Owner type', value: vehicleOwnerTypeLabel(v.ownerType) },
              {
                label: 'Owner',
                value: ownerLink ? (
                  <Link to={ownerLink} className="text-forest-700 hover:underline">
                    {v.ownerDisplay}
                  </Link>
                ) : (
                  v.ownerDisplay
                ),
              },
              { label: 'Unit', value: <UnitLink id={v.unitId} code={v.unitCode} occupant={unit.data?.occupantName} />, hidden: !v.unitCode },
              { label: 'Parking slot', value: v.parkingSlot ? <span className="font-mono">{v.parkingSlot}</span> : null, hidden: !v.parkingSlot && !v.unitCode },
              { label: 'Site', value: v.locationName },
              {
                label: 'Also authorized at',
                value: otherSites.length ? (
                  <span className="flex flex-wrap gap-1">
                    {otherSites.map((l) => (
                      <Pill key={l.id}>{l.name}</Pill>
                    ))}
                  </span>
                ) : (
                  'Own site only'
                ),
              },
              { label: 'Authorization', value: <VehicleAuthBadge status={v.authorizationStatus} /> },
              { label: 'Authorized until', value: v.authorizedUntil ? fmtDate(v.authorizedUntil) : 'No end date' },
              { label: 'Notes', value: v.notes, hidden: !v.notes },
              { label: 'Last updated', value: fmtDateTime(v.updatedAt) },
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Inside or outside" subtitle="Derived from the latest recorded vehicle event" />
          <PresenceBadge state={v.presenceState} />
          {v.presenceState === 'INSIDE' && (
            <p className="mt-2 text-sm text-ink-2">
              Inside{v.presenceLocation ? ` ${v.presenceLocation}` : ''} since {fmtDateTime(v.presenceSince)}
            </p>
          )}
          {v.presenceState === 'OUTSIDE' && (
            <p className="mt-2 text-sm text-ink-2">
              Last recorded exit {fmtDateTime(v.presenceSince)}
              {v.presenceLocation ? ` at ${v.presenceLocation}` : ''}
            </p>
          )}
          {v.unitCode && unit.data?.parkingSlots && (
            <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
              Parking slots of {v.unitCode}: <span className="font-mono text-ink-2">{unit.data.parkingSlots}</span>
            </p>
          )}
        </Card>
      </div>
      {(linkedVisits.length > 0 || linkedDeliveries.length > 0 || ['VISITOR', 'DELIVERY', 'OTHER'].includes(v.ownerType)) && (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Linked visits" subtitle="Visits that registered this vehicle" />
            {linkedVisits.length === 0 ? (
              <p className="text-sm text-ink-3">No linked visits.</p>
            ) : (
              <ul className="divide-y divide-line">
                {linkedVisits.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <Link to={paths.visit(x.id)} className="text-sm font-medium hover:text-forest-700">
                      {x.visitorName} <span className="font-mono text-xs text-ink-3">{x.reference}</span>
                    </Link>
                    <span className="flex items-center gap-2 text-xs text-ink-3">
                      {fmtDate(x.visitDate)} <VisitStatusBadge status={x.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Linked deliveries" />
            {linkedDeliveries.length === 0 ? (
              <p className="text-sm text-ink-3">No linked deliveries.</p>
            ) : (
              <ul className="divide-y divide-line">
                {linkedDeliveries.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <Link to={paths.delivery(x.id)} className="text-sm font-medium hover:text-forest-700">
                      {x.company} <span className="font-mono text-xs text-ink-3">{x.reference}</span>
                    </Link>
                    <span className="flex items-center gap-2 text-xs text-ink-3">
                      {fmtDateTime(x.arrivedAt)} <DeliveryStatusBadge status={x.status} heldAtGate={x.heldAtGate} collectedAt={x.collectedAt} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      <Card className="mt-5" padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Vehicle movement history" subtitle="Entries and exits recorded at vehicle gates" />
        </div>
        <MovementTable events={v.events} />
      </Card>
    </>
  );
}
