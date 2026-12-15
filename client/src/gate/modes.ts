import { BadgeCheck, CarFront, HardHat, KeyRound, Package, QrCode, type LucideIcon } from 'lucide-react';
import type { GateMode, SiteType } from '../../../shared/constants';

export interface ModeInfo {
  mode: GateMode;
  title: string;
  short: string;
  instruction: string;
  inputLabel: string;
  placeholder: string;
  icon: LucideIcon;
  camera: boolean;
  keypad: boolean;
  uppercase: boolean;
}

export const MODES: Record<GateMode, ModeInfo> = {
  PERSONNEL: {
    mode: 'PERSONNEL',
    title: 'Verify resident / staff card',
    short: 'Resident / staff',
    instruction: 'Tap the card on the mock reader, or enter the card number printed on the card.',
    inputLabel: 'Card number',
    placeholder: 'e.g. RF-8F3A21C4',
    icon: BadgeCheck,
    camera: false,
    keypad: true,
    uppercase: true,
  },
  VISITOR: {
    mode: 'VISITOR',
    title: 'Scan visitor QR',
    short: 'Visitor',
    instruction: 'Scan the QR on the visitor pass. If the code will not scan, enter the visit reference printed on the pass.',
    inputLabel: 'Visit reference or pass code',
    placeholder: 'e.g. VR-2026-00042',
    icon: QrCode,
    camera: true,
    keypad: false,
    uppercase: false,
  },
  CONTRACTOR: {
    mode: 'CONTRACTOR',
    title: 'Verify staff & vendors',
    short: 'Staff & vendors',
    instruction: 'Scan their QR pass, tap their card, or enter their reference (CW-…).',
    inputLabel: 'Reference, card number or pass code',
    placeholder: 'e.g. CW-2026-00007',
    icon: HardHat,
    camera: true,
    keypad: false,
    uppercase: false,
  },
  TEMPORARY: {
    mode: 'TEMPORARY',
    title: 'Verify temporary pass',
    short: 'Temporary pass',
    instruction: 'Scan the temporary pass QR or enter the pass reference (TA-…).',
    inputLabel: 'Temporary pass reference or pass code',
    placeholder: 'e.g. TA-2026-00003',
    icon: KeyRound,
    camera: true,
    keypad: false,
    uppercase: false,
  },
  VEHICLE: {
    mode: 'VEHICLE',
    title: 'Vehicle entry & exit',
    short: 'Vehicle',
    instruction: 'Enter the registration number shown on the plate. No automatic number-plate recognition is used.',
    inputLabel: 'Registration number',
    placeholder: 'e.g. DM 21 AX 4821',
    icon: CarFront,
    camera: false,
    keypad: false,
    uppercase: true,
  },
  DELIVERY: {
    mode: 'DELIVERY',
    title: 'Delivery / courier',
    short: 'Courier',
    instruction: 'Enter the delivery reference (DL-…) to verify the courier for entry or exit. Register new couriers under Deliveries.',
    inputLabel: 'Delivery reference',
    placeholder: 'e.g. DL-2026-00012',
    icon: Package,
    camera: false,
    keypad: false,
    uppercase: true,
  },
};

export const RECORDABLE_MODES: GateMode[] = ['PERSONNEL', 'VISITOR', 'CONTRACTOR', 'TEMPORARY', 'VEHICLE', 'DELIVERY'];

export function isGateMode(v: string | undefined): v is GateMode {
  return !!v && v in MODES;
}

/** Readable URL segment for each mode: /gate/verify/card, /gate/verify/staff, … */
const MODE_SLUG: Record<GateMode, string> = { PERSONNEL: 'card', VISITOR: 'visitor', CONTRACTOR: 'staff', TEMPORARY: 'temporary', VEHICLE: 'vehicle', DELIVERY: 'delivery' };

export function verifyPath(mode: GateMode): string {
  return `/gate/verify/${MODE_SLUG[mode]}`;
}

/** The mode for a URL segment: the readable slug, or the older code form (/gate/verify/personnel) kept for bookmarks. */
export function modeFromSlug(slug: string | undefined): GateMode | null {
  if (!slug) return null;
  const s = slug.toLowerCase();
  const bySlug = (Object.keys(MODE_SLUG) as GateMode[]).find((m) => MODE_SLUG[m] === s);
  if (bySlug) return bySlug;
  const code = s.toUpperCase();
  return isGateMode(code) ? code : null;
}

/**
 * The mode wording for the gate's site: card checks are for residents at a residential site,
 * employees at an office complex, and both at a mixed site (site staff everywhere).
 */
export function modeInfo(mode: GateMode, siteType?: SiteType | null): ModeInfo {
  const info = MODES[mode];
  if (mode !== 'PERSONNEL') return info;
  if (siteType === 'COMMERCIAL') return { ...info, title: 'Verify employee / staff card', short: 'Employee / staff' };
  if (siteType === 'MIXED' || siteType == null) return { ...info, title: 'Verify resident, employee or staff card', short: 'Resident / employee' };
  return info;
}
