import { deliveryState } from '../../lib/format';

/** A delivery row or detail as the server sends it (the fields these screens read). */
export interface DeliveryLike {
  status: string;
  heldAtGate?: boolean | number | null;
  collectedAt?: string | null;
  arrivedAt?: string | null;
  expectedAt?: string | null;
  receivedAt?: string | null;
}

/** Held at the gate and not yet collected. */
export const isHeld = (d: DeliveryLike) => deliveryState(d) === 'HELD_AT_GATE';

/** List views of the delivery register, kept in the URL as `view`. Each maps to API filters. */
export const DELIVERY_VIEWS = [
  { value: 'ALL', label: 'All' },
  { value: 'GATE', label: 'At the gate' },
  { value: 'HELD', label: 'Held at gate' },
  { value: 'EXPECTED', label: 'Expected' },
  { value: 'CLOSED', label: 'Closed' },
] as const;
export type DeliveryView = (typeof DELIVERY_VIEWS)[number]['value'];

export function deliveryViewQuery(view: string): Record<string, string | undefined> {
  switch (view) {
    case 'GATE':
      return { statusGroup: 'AWAITING_COMPLETION' };
    case 'HELD':
      return { heldAtGate: 'true' };
    case 'EXPECTED':
      return { status: 'EXPECTED' };
    case 'CLOSED':
      return { statusGroup: 'CLOSED' };
    default:
      return {};
  }
}

/**
 * The courier name stored when it is not known in advance (the server requires one, and recording the
 * arrival at the gate does not update it). The host's "Expect a delivery" dialog stores the same text.
 */
export const UNKNOWN_COURIER = 'Not known yet';

/** Whether the stored courier name is the placeholder above (or missing). */
export const isUnknownCourier = (name?: string | null) => !name?.trim() || name.trim().toLowerCase() === UNKNOWN_COURIER.toLowerCase();

/** The courier's name for display: the placeholder reads "Not known yet" before arrival and "Not recorded" after. */
export function courierText(d: { courierName?: string | null; arrivedAt?: string | null }): string {
  if (!isUnknownCourier(d.courierName)) return String(d.courierName).trim();
  return d.arrivedAt ? 'Not recorded' : 'Not known yet';
}
