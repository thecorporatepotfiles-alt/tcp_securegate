/**
 * Client routes. Records link here instead of spelling paths out, and links that arrive from
 * the server (register rows, dashboard tiles, notifications) go through `appPath`, because the
 * server still uses the original internal paths (/personnel, /contractors/people, /temporary-access).
 * App.tsx also redirects those old paths, so a bookmark keeps working.
 */
export const paths = {
  home: '/home',
  units: '/units',
  unitNew: '/units/new',
  unit: (id: number | string) => `/units/${id}`,
  unitEdit: (id: number | string) => `/units/${id}/edit`,
  people: '/people',
  personNew: '/people/new',
  person: (id: number | string) => `/people/${id}`,
  personEdit: (id: number | string) => `/people/${id}/edit`,
  staff: '/staff',
  staffNew: '/staff/new',
  /** The agencies / companies tab of Staff & vendors. */
  staffAgencies: '/staff?tab=organizations',
  staffMember: (id: number | string) => `/staff/${id}`,
  staffEdit: (id: number | string) => `/staff/${id}/edit`,
  tempPasses: '/temporary-passes',
  tempPassNew: '/temporary-passes/new',
  tempPass: (id: number | string) => `/temporary-passes/${id}`,
  visitors: '/visitors',
  visitorNew: '/visitors/new',
  visit: (id: number | string) => `/visitors/${id}`,
  deliveries: '/deliveries',
  deliveryNew: '/deliveries/new',
  delivery: (id: number | string) => `/deliveries/${id}`,
  vehicles: '/vehicles',
  vehicle: (id: number | string) => `/vehicles/${id}`,
  event: (id: number | string) => `/events/${id}`,
} as const;

/** Old path prefixes and their replacements, most specific first. */
const LEGACY_PREFIXES: [RegExp, string][] = [
  [/^\/contractors\/people(?=\/|$)/, '/staff'],
  [/^\/contractors(?=[/?#]|$)/, '/staff'],
  [/^\/personnel(?=[/?#]|$)/, '/people'],
  [/^\/temporary-access(?=[/?#]|$)/, '/temporary-passes'],
];

/** Rewrite a server-supplied in-app link (e.g. "/personnel/12") to the current route ("/people/12"). Other links pass through. */
export function appPath(link: string): string;
export function appPath(link: string | null | undefined): string | null;
export function appPath(link: string | null | undefined): string | null {
  if (!link) return null;
  for (const [re, to] of LEGACY_PREFIXES) if (re.test(link)) return link.replace(re, to);
  return link;
}

/** Client route of a record by its subject or related type (PERSONNEL, VISITOR/VISIT, CONTRACTOR, TEMPORARY, DELIVERY, VEHICLE, UNIT, ...). */
export function recordPath(type?: string | null, id?: number | null): string | null {
  if (!type || !id) return null;
  switch (type.toUpperCase()) {
    case 'PERSONNEL':
      return paths.person(id);
    case 'VISITOR':
    case 'VISIT':
      return paths.visit(id);
    case 'CONTRACTOR':
      return paths.staffMember(id);
    case 'TEMPORARY':
    case 'TEMPORARY_ACCESS':
      return paths.tempPass(id);
    case 'DELIVERY':
      return paths.delivery(id);
    case 'VEHICLE':
      return paths.vehicle(id);
    case 'UNIT':
      return paths.unit(id);
    case 'ADMIN_EXCEPTION':
      return `/exceptions/${id}`;
    case 'EVENT':
      return paths.event(id);
    default:
      return null;
  }
}
