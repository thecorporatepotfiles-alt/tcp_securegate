import { VISIT_DECISION_ROUTE_LABEL, type VisitDecisionRoute } from '../../../../shared/constants';
import type { LocationInfo } from '../../lib/types';

/**
 * Who decides a visit that awaits approval, in words for staff and hosts:
 * UNIT → "Waiting for A-1204", APPROVER → "Waiting for Rohit Verma",
 * GATE → "To be confirmed by intercom at the gate".
 */
export function decisionRouteTitle(route: VisitDecisionRoute | string | null | undefined, v: { hostUnitCode?: string | null; approvingOfficerName?: string | null }): string | null {
  if (!route) return null;
  if (route === 'UNIT') return v.hostUnitCode ? `Waiting for ${v.hostUnitCode}` : VISIT_DECISION_ROUTE_LABEL.UNIT;
  if (route === 'APPROVER') return v.approvingOfficerName ? `Waiting for ${v.approvingOfficerName}` : VISIT_DECISION_ROUTE_LABEL.APPROVER;
  if (route === 'GATE') return VISIT_DECISION_ROUTE_LABEL.GATE;
  return null;
}

/** One sentence on how the decision is made, for the decision banner. */
export function decisionRouteDetail(route: VisitDecisionRoute | string | null | undefined, v: { hostUnitCode?: string | null; approvingOfficerName?: string | null }): string | null {
  if (route === 'UNIT') return `Any host account of ${v.hostUnitCode ?? 'the unit'} can approve or decline it in the app.`;
  if (route === 'APPROVER') return `${v.approvingOfficerName ?? 'The assigned approver'} approves or declines it in the app.`;
  if (route === 'GATE')
    return 'Nobody can approve this visit in the app. When the visitor is at the gate, the guard calls the unit by intercom or phone and records the name of the person who confirmed.';
  return null;
}

/** Short form for tight rows (waiting list, tables): "A-1204 decides", "Intercom at the gate". */
export function decisionRouteShort(route: VisitDecisionRoute | string | null | undefined, v: { hostUnitCode?: string | null; approvingOfficerName?: string | null }): string | null {
  if (route === 'UNIT') return v.hostUnitCode ? `Waiting for ${v.hostUnitCode}` : 'Waiting for the unit';
  if (route === 'APPROVER') return v.approvingOfficerName ? `Waiting for ${v.approvingOfficerName}` : 'Waiting for the approver';
  if (route === 'GATE') return 'Intercom at the gate';
  return null;
}

/** Sites where visitors, deliveries, staff and passes are registered: real sites first, the management office last. */
export function sitesFirst(locations: LocationInfo[]): LocationInfo[] {
  return [...locations.filter((l) => l.kind !== 'HQ'), ...locations.filter((l) => l.kind === 'HQ')];
}

/** The site a new record defaults to: the selected site, else the user's own site, else the first real site (never the management office first). */
export function defaultSiteId(locations: LocationInfo[], selected: number | null, primary: number | null | undefined): number | undefined {
  const real = locations.filter((l) => l.kind !== 'HQ');
  if (selected != null && locations.some((l) => l.id === selected)) return selected;
  if (primary != null && real.some((l) => l.id === primary)) return primary;
  return real[0]?.id ?? locations[0]?.id;
}

/** Whether a site keeps units (residential, commercial or mixed); the management office does not. */
export function siteHasUnits(loc?: LocationInfo | null): boolean {
  return !!loc && loc.kind !== 'HQ' && !!loc.siteType;
}
