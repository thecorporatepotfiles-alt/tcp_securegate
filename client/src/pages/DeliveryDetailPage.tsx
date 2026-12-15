import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Ban, CheckCircle2, DoorOpen, PackageCheck, PackageOpen, Warehouse, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DELIVERY_STATE_INFO, deliveryCategoryLabel, deliveryState, fmtDateTime, fmtRelative, unitLabel } from '../lib/format';
import { paths } from '../lib/paths';
import type { Row } from '../lib/types';
import { DELIVERY_STATUS_INFO, type DeliveryStatus } from '../../../shared/constants';
import { useAction } from '../components/toast';
import { Button, Card, CardHeader, ErrorState, Input, KeyValue, Modal, Notice, PageHeader, Spinner, Textarea, Timeline, cx } from '../components/ui';
import { DeliveryStatusBadge, PresenceBadge, UnitChip } from '../components/status';
import { MovementTable } from '../components/MovementTable';
import { courierText } from '../components/deliveries/deliveryText';
import { keepCodes } from '../components/visitors/keepCodes';

type Act = 'authorize' | 'reject' | 'hold' | 'collect' | 'acknowledge' | 'cancel';
interface ActCfg {
  title: string;
  button: string;
  path: string;
  done: string;
  noteLabel?: string;
  required?: boolean;
  variant: 'primary' | 'danger' | 'gold';
}

export default function DeliveryDetailPage() {
  const id = Number(useParams().id);
  const { me, can } = useAuth();
  const key = ['deliveries', 'detail', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Row>(`/deliveries/${id}`), refetchInterval: 30_000 });
  const [act, setAct] = useState<Act | null>(null);
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const isHost = !!me?.user.unitId;
  const close = () => {
    setAct(null);
    setNote('');
    setName('');
  };
  const ACT: Record<Act, ActCfg> = {
    authorize: { title: isHost ? 'Allow to your door' : 'Allow in', button: isHost ? 'Allow to my door' : 'Allow in', path: 'authorize', done: 'Allowed in. The gate lets the courier through.', noteLabel: 'Note', variant: 'primary' },
    reject: { title: 'Decline delivery', button: 'Decline delivery', path: 'reject', done: 'Delivery declined', noteLabel: 'Reason', required: true, variant: 'danger' },
    hold: { title: 'Leave at the gate', button: 'Leave at the gate', path: 'hold-at-gate', done: 'The parcel is held at the gate for collection', noteLabel: 'Note', variant: 'gold' },
    collect: { title: 'Mark collected', button: 'Mark collected', path: 'collected', done: 'Marked collected', variant: 'primary' },
    acknowledge: { title: 'Confirm receipt', button: 'Confirm receipt', path: 'acknowledge', done: 'Receipt confirmed', noteLabel: 'Note', variant: 'primary' },
    cancel: { title: 'Cancel delivery', button: 'Cancel delivery', path: 'cancel', done: 'Delivery cancelled', noteLabel: 'Reason', required: true, variant: 'danger' },
  };
  const run = useAction(
    (a: Act) => {
      const body =
        a === 'authorize' || a === 'hold'
          ? { note: note.trim() || undefined }
          : a === 'collect'
            ? { collectedByName: name.trim() || undefined }
            : a === 'acknowledge'
              ? { receivedByName: name.trim() || null, note: note.trim() || null }
              : { reason: note.trim() };
      return api.post(`/deliveries/${id}/${ACT[a].path}`, body);
    },
    {
      success: () => (act ? ACT[act].done : 'Updated'),
      invalidate: [key, ['deliveries'], ['me', 'home'], ['notifications']],
      onSuccess: close,
    },
  );

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const p = (d.permissions ?? {}) as Record<string, boolean>;
  const status = d.status as DeliveryStatus;
  const state = deliveryState(d as { status: DeliveryStatus; heldAtGate?: number; collectedAt?: string | null });
  const held = state === 'HELD_AT_GATE';
  const catLabel = deliveryCategoryLabel(d.category, me?.options.deliveryCategories);
  const cfg = act ? ACT[act] : null;
  // Site staff hand a held parcel to someone else, so they must name who collected it; a host may leave it blank for themselves.
  const nameRequired = act === 'collect' && !isHost;
  const confirmDisabled = (!!cfg?.required && note.trim().length < 3) || (nameRequired && name.trim().length < 2);
  const ownUnit = isHost && d.recipientUnitId != null && d.recipientUnitId === me?.user.unitId;
  const unitHref = d.recipientUnitId && (can('units.view') || ownUnit) ? paths.unit(d.recipientUnitId) : null;
  const unitNode = d.recipientUnitCode ? (
    unitHref ? (
      <Link to={unitHref} className="hover:underline">
        <UnitChip code={d.recipientUnitCode} occupant={d.recipientUnitOccupant} />
      </Link>
    ) : (
      <UnitChip code={d.recipientUnitCode} occupant={d.recipientUnitOccupant} />
    )
  ) : null;

  // The decision panel: what the unit (or the site) can do now, as large buttons on phones.
  const buttons: ReactNode[] = [];
  if (p.canAuthorize)
    buttons.push(
      <Button key="authorize" variant="primary" size="lg" icon={<DoorOpen className="size-4" />} onClick={() => setAct('authorize')}>
        {ACT.authorize.button}
      </Button>,
    );
  if (p.canHoldAtGate)
    buttons.push(
      <Button key="hold" variant="gold" size="lg" icon={<Warehouse className="size-4" />} onClick={() => setAct('hold')}>
        Leave at the gate
      </Button>,
    );
  if (p.canReject)
    buttons.push(
      <Button key="reject" variant="danger" size="lg" icon={<XCircle className="size-4" />} onClick={() => setAct('reject')}>
        Decline
      </Button>,
    );
  if (p.canCollect)
    buttons.push(
      <Button key="collect" variant="primary" size="lg" icon={<PackageCheck className="size-4" />} onClick={() => setAct('collect')}>
        Mark collected
      </Button>,
    );
  if (p.canAcknowledge)
    buttons.push(
      <Button key="ack" variant={buttons.length ? 'secondary' : 'primary'} size="lg" icon={<PackageOpen className="size-4" />} onClick={() => setAct('acknowledge')}>
        Confirm receipt
      </Button>,
    );
  const panelTitle = held
    ? `Held at the gate${d.receivedAt ? ` since ${fmtDateTime(d.receivedAt)}` : ''}`
    : status === 'ARRIVED' || status === 'AWAITING_AUTHORIZATION'
      ? `At the gate${d.gateName ? ` (${d.gateName})` : ''}${d.arrivedAt ? `, ${fmtRelative(d.arrivedAt)}` : ''}`
      : status === 'AUTHORIZED'
        ? 'Allowed in'
        : DELIVERY_STATE_INFO[state]?.label;
  const panelText = held
    ? isHost
      ? 'Pick it up at the gate. The guard marks it collected, or you can here.'
      : `Kept at the gate for ${d.recipientUnitCode ? unitLabel(d.recipientUnitCode, d.recipientUnitOccupant) : (d.recipientName ?? 'the recipient')}. When it is handed over, mark it collected with the name of the person who took it.`
    : status === 'ARRIVED' || status === 'AWAITING_AUTHORIZATION'
      ? isHost
        ? 'Choose what the gate should do: let the courier come to your door, keep the parcel at the gate for you, or send it back.'
        : 'Waiting for the unit’s decision. The unit’s hosts were told in the app.'
      : status === 'AUTHORIZED'
        ? 'The courier may go to the unit. Confirm receipt when it is handed over, or ask the gate to keep it if the courier has not gone in yet.'
        : DELIVERY_STATE_INFO[state]?.description;

  return (
    <>
      <PageHeader
        back={{ to: paths.deliveries, label: isHost ? 'My deliveries' : 'Deliveries' }}
        eyebrow={`Delivery · ${catLabel} · ${d.reference}`}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 break-words">{d.company}</span>
            <DeliveryStatusBadge status={status} heldAtGate={d.heldAtGate} collectedAt={d.collectedAt} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {d.recipientUnitCode ? <UnitChip code={d.recipientUnitCode} occupant={d.recipientUnitOccupant} /> : <span>{d.recipientUserName ?? d.recipientName ?? d.recipientDepartment}</span>}
            <span aria-hidden className="text-ink-3">·</span>
            <span>
              {d.itemCount} item{d.itemCount === 1 ? '' : 's'}
            </span>
          </span>
        }
        actions={
          p.canCancel && (
            <Button icon={<Ban className="size-4" />} onClick={() => setAct('cancel')}>
              Cancel delivery
            </Button>
          )
        }
      />

      {(buttons.length > 0 || held || d.collectedAt) && (
        <Card className={cx('no-print mb-5', held ? 'border-gold-500/50' : buttons.length ? 'border-forest-200' : '')}>
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-ink">{d.collectedAt ? `Collected by ${d.collectedByName ?? d.collectedByUser ?? 'the unit'}` : panelTitle}</h2>
              <p className="mt-0.5 text-sm text-ink-2">{d.collectedAt ? `${fmtDateTime(d.collectedAt)}${d.collectedByUser && d.collectedByUser !== d.collectedByName ? ` · recorded by ${d.collectedByUser}` : ''}` : keepCodes(panelText, d.recipientUnitCode)}</p>
            </div>
            {buttons.length > 0 && <div className="grid gap-2 sm:grid-cols-2 md:flex md:shrink-0 md:flex-wrap md:justify-end">{buttons}</div>}
          </div>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader title="Delivery details" subtitle={DELIVERY_STATE_INFO[state]?.description ?? DELIVERY_STATUS_INFO[status]?.description} />
          <KeyValue
            items={[
              { label: 'Unit', value: unitNode, hidden: !d.recipientUnitCode },
              { label: 'Addressed to', value: d.recipientUserName ?? d.recipientName },
              { label: 'Team or department', value: d.recipientDepartment, hidden: !!d.recipientUnitCode || !d.recipientDepartment },
              { label: 'Shop / courier service', value: d.company },
              { label: 'Category', value: catLabel },
              { label: 'What is coming', value: d.description },
              { label: 'Items', value: d.itemCount },
              { label: 'Courier', value: courierText(d) },
              { label: 'Courier phone', value: d.courierPhone, hidden: !d.courierPhone },
              {
                label: 'Vehicle',
                value: d.vehicleId && can('vehicles.view') ? (
                  <Link to={paths.vehicle(d.vehicleId)} className="font-mono text-forest-700 hover:underline">
                    {d.vehicleRegistration}
                  </Link>
                ) : (
                  d.vehicleRegistration
                ),
                hidden: !d.vehicleRegistration,
              },
              { label: 'Site / gate', value: `${d.locationName}${d.gateName ? ` · ${d.gateName}` : ''}` },
              { label: 'Expected', value: fmtDateTime(d.expectedAt), hidden: !d.expectedAt },
              { label: 'Arrived', value: fmtDateTime(d.arrivedAt), hidden: !d.arrivedAt },
              {
                label: 'Decision',
                value: d.authorizedAt
                  ? `${d.authorizationNote === 'Leave at the gate' ? 'Leave at the gate' : 'Allowed in'} · ${fmtDateTime(d.authorizedAt)}${d.authorizedBy ? ` by ${d.authorizedBy}` : ''}${d.authorizationNote && d.authorizationNote !== 'Leave at the gate' ? ` — ${d.authorizationNote}` : ''}`
                  : status === 'REJECTED'
                    ? 'Declined'
                    : 'None yet',
              },
              { label: 'Courier left', value: fmtDateTime(d.departedAt), hidden: !d.departedAt },
              { label: 'Reason', value: d.statusReason, hidden: !d.statusReason },
              { label: 'Notes', value: d.notes, hidden: !d.notes },
              { label: 'Registered by', value: `${d.createdBy ?? '—'} · ${fmtDateTime(d.createdAt)}` },
            ]}
          />
        </Card>
        <div className="grid min-w-0 content-start gap-5">
          <Card>
            <CardHeader title={d.heldAtGate ? 'Held at the gate' : 'Receipt'} />
            {d.heldAtGate ? (
              <div className="space-y-1.5 text-sm">
                <div className="text-ink-2">
                  Kept at the gate{d.receivedAt ? ` since ${fmtDateTime(d.receivedAt)}` : ''}.
                </div>
                {d.collectedAt ? (
                  <div className="flex items-center gap-2 font-medium text-ok">
                    <CheckCircle2 className="size-4" aria-hidden /> Collected by {d.collectedByName ?? d.collectedByUser} · {fmtDateTime(d.collectedAt)}
                  </div>
                ) : (
                  <div className="font-medium text-warn">Not collected yet</div>
                )}
                {d.receiptNote && <p className="text-ink-3">{d.receiptNote}</p>}
              </div>
            ) : d.receivedAt ? (
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center gap-2 font-medium text-ok">
                  <PackageCheck className="size-4" aria-hidden /> Receipt confirmed
                </div>
                <div className="text-ink-2">
                  Received by <span className="font-medium text-ink">{d.receivedByName ?? d.receivedByUser}</span>
                  {d.receivedByUser && d.receivedByName && d.receivedByName !== d.receivedByUser ? ` (recorded by ${d.receivedByUser})` : ''}
                </div>
                <div className="text-ink-3">{fmtDateTime(d.receivedAt)}</div>
                {d.receiptNote && <p className="text-ink-2">{d.receiptNote}</p>}
              </div>
            ) : (
              <p className="text-sm text-ink-3">{status === 'AUTHORIZED' ? 'Waiting for the unit to confirm receipt.' : 'Not received yet.'}</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Courier" subtitle="From the entries and exits recorded at the gate" />
            <PresenceBadge state={d.presenceState} />
          </Card>
        </div>
      </div>
      {!isHost && (
        <p className="mt-4 text-xs text-ink-3">Allowing a delivery in records a decision only. It is not proof of inspection or acceptance; parcels are handled under the site’s own procedures.</p>
      )}
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader title="Status history" />
          <Timeline
            items={(d.history as Row[]).map((h, i) => ({
              id: i,
              tone: DELIVERY_STATUS_INFO[h.toStatus as DeliveryStatus]?.tone ?? 'neutral',
              title: h.fromStatus === h.toStatus ? (h.reason ?? 'Updated') : (DELIVERY_STATUS_INFO[h.toStatus as DeliveryStatus]?.label ?? h.toStatus),
              meta: `${fmtDateTime(h.createdAt)} · ${h.actor}`,
              body: h.fromStatus === h.toStatus ? null : h.reason,
            }))}
          />
        </Card>
        <Card padded={false} className="min-w-0">
          <div className="p-5 pb-0">
            <CardHeader title="Courier entries and exits" />
          </div>
          <MovementTable events={d.events} />
        </Card>
      </div>

      <Modal
        open={!!act}
        onClose={close}
        title={cfg?.title ?? ''}
        description={`${d.company} · ${d.reference}`}
        footer={
          <>
            <Button onClick={close}>Close</Button>
            <Button variant={cfg?.variant ?? 'primary'} loading={run.isPending} disabled={confirmDisabled} onClick={() => act && run.mutate(act)}>
              {cfg?.button}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          {act === 'authorize' && (
            <p className="text-sm text-ink-2">{isHost ? 'The guard lets the courier come to your door.' : 'The gate lets the courier through to the unit.'} This records a decision; it is not an inspection of the parcel.</p>
          )}
          {act === 'hold' && <p className="text-sm text-ink-2">The gate keeps the parcel and the courier leaves. Pick it up from the gate; it is then marked collected.</p>}
          {act === 'reject' && <p className="text-sm text-ink-2">The courier is told to take the delivery back.</p>}
          {act === 'collect' &&
            (isHost ? (
              <Input
                label="Collected by"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={me?.user.displayName}
                hint={`Leave blank if you collected it yourself. Your account is recorded either way.`}
                data-autofocus
              />
            ) : (
              <Input
                label="Collected by"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name of the person who took it"
                hint={`The person the parcel was handed to${d.recipientUnitCode ? ` (from ${d.recipientUnitCode})` : ''}. Your account is recorded as the one who marked it.`}
                autoComplete="off"
                data-autofocus
              />
            ))}
          {act === 'acknowledge' && (
            <Input
              label="Received by"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={me?.user.displayName}
              hint={isHost ? 'Leave blank if you received it yourself. Your account is recorded either way.' : `Leave blank only if you received it yourself (${me?.user.displayName}). Your account is recorded either way.`}
            />
          )}
          {cfg?.noteLabel && (
            <Textarea
              label={cfg.required ? cfg.noteLabel : `${cfg.noteLabel} (optional)`}
              required={cfg.required}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              hint={cfg.required ? 'At least 3 characters.' : undefined}
              placeholder={act === 'reject' ? 'e.g. Not ordered' : act === 'cancel' ? 'e.g. Order cancelled' : undefined}
            />
          )}
        </div>
      </Modal>
    </>
  );
}
