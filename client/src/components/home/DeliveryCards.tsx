import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCheck, DoorOpen, Package, PackageCheck, Warehouse, X } from 'lucide-react';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { deliveryCategoryLabel, fmtTime } from '../../lib/format';
import { paths } from '../../lib/paths';
import { useAction } from '../toast';
import { Badge, Button, Input, Modal, cx } from '../ui';
import { HOME_KEY, type HomeDelivery } from './homeTypes';
import { keepFocusNear, waitedText, whenInSentence, whenText } from './homeFormat';
import { OptionalReasonDialog } from './OptionalReasonDialog';
import { OutlineButton } from './buttons';

const INVALIDATE = [[...HOME_KEY], ['deliveries'], ['notifications']];

const isHeld = (d: HomeDelivery) => !!d.heldAtGate && !d.collectedAt;

/**
 * A delivery at the gate for this unit. Undecided parcels offer the three choices (allow to the door,
 * leave at the gate, decline); a parcel held at the gate offers "Mark collected".
 */
export function DeliveryCard({ delivery: d }: { delivery: HomeDelivery }) {
  const me = useMe();
  const categories = me.options.deliveryCategories;
  const [declining, setDeclining] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const from = d.company ?? 'Delivery';
  const cardRef = useRef<HTMLElement>(null);
  // Captured before an action: once it succeeds the buttons (or the whole card) are gone.
  const sectionRef = useRef<Element | null>(null);
  const remember = () => {
    sectionRef.current = cardRef.current?.closest('section') ?? null;
  };
  const refocus = () => keepFocusNear(sectionRef.current, '#deliveries h2');
  const allow = useAction(() => api.post(`/deliveries/${d.id}/authorize`, {}), { success: `${from}: the courier may come to your door`, invalidate: INVALIDATE, onSuccess: refocus });
  const hold = useAction(() => api.post(`/deliveries/${d.id}/hold-at-gate`, {}), { success: `${from}: the gate keeps the parcel for you`, invalidate: INVALIDATE, onSuccess: refocus });
  const decline = useAction((reason: string) => api.post(`/deliveries/${d.id}/reject`, { reason }), {
    success: `${from}: delivery declined`,
    invalidate: INVALIDATE,
    onSuccess: () => {
      setDeclining(false);
      refocus();
    },
  });
  const busy = allow.isPending || hold.isPending || decline.isPending;
  const held = isHeld(d);
  const details = [deliveryCategoryLabel(d.category, categories), d.itemCount ? `${d.itemCount} item${d.itemCount === 1 ? '' : 's'}` : null, d.description].filter(Boolean).join(' · ');

  return (
    <article ref={cardRef} className={cx('rounded-xl border bg-card p-4 shadow-[var(--shadow-card)]', held ? 'border-line' : 'border-gold-300')} aria-label={`${from}, ${held ? 'held at the gate' : 'at the gate'}`}>
      <div className="flex items-start gap-3">
        <span className={cx('rounded-xl p-2.5', held ? 'bg-warn-bg text-warn' : 'bg-gold-100 text-gold-600')} aria-hidden>
          {held ? <Warehouse className="size-5" /> : <Package className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Link to={paths.delivery(d.id)} className="text-[15px] leading-snug font-semibold text-ink hover:underline">
              {from}
            </Link>
            {held ? <Badge tone="warning">Held at gate</Badge> : <Badge tone="warning" icon={false}>Waiting for you</Badge>}
          </div>
          <div className="mt-0.5 text-sm text-ink-2">{details || '—'}</div>
          <div className="mt-1.5 text-[13px] text-ink-3">
            {held ? (
              <>
                Kept at {d.gateName ?? 'the gate'} since {whenInSentence(d.receivedAt ?? d.arrivedAt)}
              </>
            ) : (
              <>
                {d.courierName ? `${d.courierName} · ` : ''}At {d.gateName ?? 'the gate'} since {fmtTime(d.arrivedAt)} <span className="whitespace-nowrap">({waitedText(d.arrivedAt)})</span>
              </>
            )}
          </div>
        </div>
      </div>
      {!held && d.canDecide && (
        <div className="mt-3.5 grid grid-cols-5 gap-2 sm:flex sm:flex-wrap">
          <Button variant="primary" size="lg" className="col-span-5" icon={<DoorOpen className="size-5" />} loading={allow.isPending} disabled={busy} onClick={() => {
              remember();
              allow.mutate(undefined);
            }}
            aria-label={`Allow to my door: ${from}`}
          >
            Allow to my door
          </Button>
          {d.canHold && (
            <OutlineButton tone="neutral" className="col-span-3" icon={<PackageCheck className="size-5" />} loading={hold.isPending} disabled={busy} onClick={() => {
                remember();
                hold.mutate(undefined);
              }}
              aria-label={`Leave at the gate: ${from}`}
            >
              Leave at the gate
            </OutlineButton>
          )}
          <OutlineButton tone="danger" className={d.canHold ? 'col-span-2' : 'col-span-5'} icon={<X className="size-5" />} disabled={busy} onClick={() => {
              remember();
              setDeclining(true);
            }}
            aria-label={`Decline: ${from}`}
          >
            Decline
          </OutlineButton>
        </div>
      )}
      {held && d.canCollect && (
        <div className="mt-3.5">
          <Button size="lg" className="w-full sm:w-auto" icon={<CheckCheck className="size-5" />} onClick={() => setCollecting(true)} aria-label={`Mark collected: ${from}`}>
            Mark collected
          </Button>
        </div>
      )}
      <OptionalReasonDialog
        open={declining}
        onClose={() => setDeclining(false)}
        title={`Decline the ${from} delivery?`}
        description="The guard sends the courier away with the parcel."
        quickReasons={['Not ordered by us', 'Wrong address', 'Already received']}
        fallback="Declined by the unit"
        confirmLabel="Decline delivery"
        loading={decline.isPending}
        onConfirm={(reason) => decline.mutate(reason)}
      />
      <CollectDialog delivery={d} open={collecting} onClose={() => setCollecting(false)} />
    </article>
  );
}

/** Record that a parcel held at the gate was picked up, and by whom (defaults to the signed-in host). */
function CollectDialog({ delivery: d, open, onClose }: { delivery: HomeDelivery; open: boolean; onClose: () => void }) {
  const me = useMe();
  const [name, setName] = useState(me.user.displayName);
  useEffect(() => {
    if (open) setName(me.user.displayName);
  }, [open, me.user.displayName]);
  const collect = useAction((collectedByName: string) => api.post(`/deliveries/${d.id}/collected`, { collectedByName }), {
    success: 'Marked as collected',
    invalidate: INVALIDATE,
    onSuccess: onClose,
  });
  const value = name.trim();
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Mark the parcel collected?"
      description={`${d.company ?? 'Parcel'} · ${d.reference}. The gate stops listing it as waiting for collection.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={collect.isPending} disabled={value.length === 0} onClick={() => collect.mutate(value)}>
            Mark collected
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value) collect.mutate(value);
        }}
      >
        <Input label="Collected by" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} hint="Who picked it up from the gate." autoComplete="name" />
      </form>
    </Modal>
  );
}

/** An expected delivery registered for the unit (it needs no decision when it arrives). */
export function ExpectedDeliveryRow({ delivery }: { delivery: { id: number; company: string | null; description: string | null; category: string | null; expectedAt: string | null; itemCount?: number | null } }) {
  const me = useMe();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="rounded-full bg-info-bg p-2 text-info" aria-hidden>
        <Package className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <Link to={paths.delivery(delivery.id)} className="block truncate text-sm font-semibold text-ink hover:underline">
          {delivery.company ?? 'Delivery'}
        </Link>
        <div className="text-[13px] break-words text-ink-2">{[deliveryCategoryLabel(delivery.category, me.options.deliveryCategories), delivery.description].filter(Boolean).join(' · ')}</div>
      </div>
      <span className="shrink-0 text-right text-xs text-ink-3">
        Expected
        <br />
        <span className="font-medium text-ink-2">{delivery.expectedAt ? whenText(delivery.expectedAt) : 'soon'}</span>
      </span>
    </li>
  );
}
