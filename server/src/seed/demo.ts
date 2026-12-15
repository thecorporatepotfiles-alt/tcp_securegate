/**
 * Synthetic demonstration dataset: one facility-management company running a
 * residential complex, a gated community, a business park and a mixed-use
 * plaza.
 *
 * Every name, company, plate and identifier below is fictional and generated
 * for demonstration only. Organizations are marked "(Demo)", plates use the
 * "DM" prefix and no phone numbers are generated. Nothing here represents real
 * people, credentials, vehicles or records.
 *
 * Idempotency: the whole seed runs in one transaction and records a marker in
 * app_meta. If the marker — or any people data — already exists, it does
 * nothing, so running it repeatedly never creates duplicates.
 */
import type { DB } from '../db/connection.js';
import type { AppConfig } from '../config.js';
import { clock } from '../clock.js';
import { hashPassword, newNonce } from '../lib/crypto.js';
import { addDays, localDate, zonedParts, zonedToUtc } from '../lib/time.js';
import { dropAll, migrate } from '../db/migrate.js';
import { writeAudit } from '../services/audit.js';
import { raiseAlert } from '../services/alerts.js';
import { invalidatePermissionCache } from '../auth/permissions.js';
import { invalidateSettingsCache } from '../services/settings.js';
import { runScheduledChecks } from '../services/scheduler.js';
import { systemActor } from '../auth/context.js';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLES,
  ROLE_INFO,
  type ApprovalMethod,
  type PersonType,
  type RoleCode,
  type SiteType,
  type UnitType,
} from '../../../shared/constants.js';

export const DEMO_PASSWORD = 'SecureGate-Demo-2026';
const SEED_VERSION = '2';

/** Demo accounts the sign-in page lists first, in this order; the others follow by role. */
export const FEATURED_DEMO_ACCOUNTS = ['admin', 'mgmt.admin', 'gm.manager', 'gm.a1204', 'gm.guard', 'obp.reception', 'obp.host', 'auditor'];

/** Roles and permissions are system data required in every mode. */
export function ensureBaseline(db: DB): void {
  db.transaction(() => {
    // Names and descriptions follow the shipped vocabulary, also on existing databases.
    const role = db.prepare(
      `INSERT INTO roles (code, name, description, rank) VALUES (?, ?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET name = excluded.name, description = excluded.description, rank = excluded.rank`,
    );
    for (const r of ROLES) role.run(r, ROLE_INFO[r].name, ROLE_INFO[r].description, ROLE_INFO[r].rank);
    const known = new Set((db.prepare('SELECT code FROM permissions').all() as { code: string }[]).map((p) => p.code));
    const perm = db.prepare(
      `INSERT INTO permissions (code, group_name, description) VALUES (?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET group_name = excluded.group_name, description = excluded.description`,
    );
    for (const p of ALL_PERMISSIONS) perm.run(p, PERMISSIONS[p].group, PERMISSIONS[p].description);
    // Default grants are applied once; afterwards role permissions are administrator-managed.
    // A permission added to the catalogue later receives its default grants once, when it first appears.
    const seeded = db.prepare("SELECT 1 FROM app_meta WHERE key = 'role_defaults_applied'").get();
    const rp = db.prepare('INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)');
    for (const r of ROLES) for (const p of DEFAULT_ROLE_PERMISSIONS[r]) if (!seeded || !known.has(p)) rp.run(r, p);
    if (!seeded) db.prepare("INSERT INTO app_meta (key, value, updated_at) VALUES ('role_defaults_applied', '1', ?)").run(clock.nowIso());
  })();
  invalidatePermissionCache(db);
}

// ---------------------------------------------------------------------------
// Deterministic pseudo-random generator so the dataset is reproducible
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  'Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Sai', 'Reyansh', 'Krishna', 'Ishaan', 'Rohan', 'Kabir', 'Dev', 'Karan', 'Nikhil', 'Rahul', 'Sameer',
  'Vikram', 'Anil', 'Manoj', 'Rajesh', 'Suresh', 'Imran', 'Farhan', 'Joseph', 'Thomas', 'Harpreet', 'Gurdeep', 'Pranav', 'Siddharth', 'Varun', 'Yash',
  'Abhay', 'Bharat', 'Chetan', 'Dhruv', 'Gautam', 'Hari', 'Jatin', 'Kunal', 'Mohit', 'Naveen', 'Ananya', 'Diya', 'Priya', 'Neha', 'Kavya', 'Meera',
  'Isha', 'Pooja', 'Sneha', 'Ritu', 'Anjali', 'Sunita', 'Fatima', 'Mary', 'Simran', 'Lakshmi', 'Deepa', 'Nandini', 'Tanvi', 'Shreya', 'Aditi',
  'Bhavna', 'Charu', 'Divya', 'Esha', 'Gauri', 'Hema', 'Jaya', 'Kiran', 'Leela', 'Madhu', 'Nisha', 'Pallavi', 'Rashmi', 'Sana', 'Trisha', 'Uma',
  'Vidya', 'Zoya', 'Farah',
];
const LAST = [
  'Sharma', 'Verma', 'Nair', 'Menon', 'Iyer', 'Rao', 'Reddy', 'Patel', 'Shah', 'Mehta', 'Joshi', 'Kulkarni', 'Deshpande', 'Gupta', 'Singh', 'Yadav',
  'Chauhan', 'Thakur', 'Bhat', 'Pillai', 'Das', 'Ghosh', 'Mukherjee', 'Banerjee', 'Khan', 'Qureshi', 'Fernandes', 'DSouza', 'Gill', 'Sandhu', 'Naidu',
  'Hegde', 'Kamath', 'Mishra', 'Pandey', 'Tiwari', 'Saxena', 'Bose', 'Chopra', 'Malhotra', 'Agarwal', 'Bhatia', 'Chatterjee', 'Dutta', 'Goyal',
  'Jain', 'Kapoor', 'Mathur', 'Nambiar', 'Oberoi', 'Prabhu', 'Rastogi', 'Sethi', 'Trivedi', 'Varghese',
];
const HELP_FIRST = ['Sunita', 'Kamala', 'Radha', 'Geeta', 'Savitri', 'Rekha', 'Shanti', 'Pushpa', 'Asha', 'Meena', 'Parvati', 'Lata', 'Sarita', 'Usha', 'Ramesh', 'Raju', 'Mohan', 'Babu', 'Ganesh', 'Venkat'];
const HELP_LAST = ['Devi', 'Bai', 'Kumari', 'Kumar', 'Yadav', 'Das', 'Naik', 'Gowda', 'Prasad', 'Singh', 'Rao', 'Mondal'];

const OFFICE_TENANTS = [
  'Acme Analytics Pvt Ltd (Demo)', 'Bluefin Software Labs (Demo)', 'Cedarpoint Consulting LLP (Demo)', 'Driftwood Design Studio (Demo)',
  'Emberline Fintech Pvt Ltd (Demo)', 'Fernhill Legal Associates (Demo)', 'Graniteworks Engineering (Demo)', 'Harborview Health Services (Demo)',
  'Indigo Pixel Media (Demo)', 'Junction Logistics Pvt Ltd (Demo)', 'Kestrel Robotics (Demo)', 'Lumen Learning Systems (Demo)',
  'Marigold Travel Desk (Demo)', 'Nimbus Cloud Services (Demo)', 'Orbitline Telecom (Demo)', 'Pinecrest Accounting (Demo)',
  'Quillstone Publishing (Demo)', 'Redwood Data Labs (Demo)', 'Saffron Foods Pvt Ltd (Demo)', 'Tidewater Insurance Brokers (Demo)',
  'Upland Agritech (Demo)', 'Verdant Energy Solutions (Demo)', 'Willowbrook HR Solutions (Demo)', 'Yarrow Biotech (Demo)',
  'Zephyr Mobility (Demo)', 'Amberleaf Architects (Demo)', 'Brightwater Capital Advisors (Demo)', 'Coralbay Shipping Agents (Demo)',
  'Dunewood Market Research (Demo)', 'Evergreen Payroll Services (Demo)', 'Foxglove Creative Agency (Demo)', 'Glacier Systems Integration (Demo)',
  'Hilltop Recruitment (Demo)', 'Ironbark Infrastructure (Demo)', 'Juniper Tax Consultants (Demo)', 'Larkspur Clinical Research (Demo)',
  'Moonstone Games Studio (Demo)', 'Nettlefield Translations (Demo)', 'Oakridge Wealth Partners (Demo)', 'Peregrine Flight Training (Demo)',
  'Quartzline Semiconductors (Demo)', 'Riverstone Realty (Demo)', 'Silverfern Insights (Demo)', 'Tamarind Events Co (Demo)',
];
const SHOPS = [
  'Green Basket Grocers (Demo)', 'Chai Corner Cafe (Demo)', 'Sparkle Laundry (Demo)', 'CareWell Pharmacy (Demo)', 'Page Turner Books (Demo)',
  'Stitch Perfect Tailors (Demo)', 'Fresh Crust Bakery (Demo)', 'Glow Salon & Spa (Demo)', 'Kids Corner Toys (Demo)', 'Spice Route Kitchen (Demo)',
  'FitZone Studio (Demo)', 'Handy Hardware (Demo)', 'Bloom Florist (Demo)', 'Pixel Mobile Repairs (Demo)', 'Sweet Tooth Desserts (Demo)',
  'Bright Smile Dental Clinic (Demo)',
];
const OFFICE_ROLES = ['Analyst', 'Software Engineer', 'Associate', 'Manager', 'Accountant', 'Designer', 'Sales Executive', 'Consultant', 'HR Executive', 'Team Lead', 'Intern', 'Office Assistant'];
const OFFICE_TEAMS = ['Engineering', 'Finance', 'Operations', 'Sales', 'People & HR', 'Design', 'Office administration', 'Research'];
const SHOP_ROLES = ['Store Associate', 'Cashier', 'Store Manager', 'Technician', 'Chef', 'Stylist'];
const STAFF_ROLES: { department: string; designation: string; relationship: string; weight: number }[] = [
  { department: 'Housekeeping', designation: 'Housekeeping Staff', relationship: 'Housekeeping staff', weight: 35 },
  { department: 'Maintenance', designation: 'Electrician', relationship: 'Maintenance technician', weight: 10 },
  { department: 'Maintenance', designation: 'Plumber', relationship: 'Maintenance technician', weight: 10 },
  { department: 'Maintenance', designation: 'Lift Technician', relationship: 'Maintenance technician', weight: 5 },
  { department: 'Landscaping', designation: 'Gardener', relationship: 'Gardener', weight: 10 },
  { department: 'Security', designation: 'Security Supervisor', relationship: 'Supervisor', weight: 8 },
  { department: 'Facility office', designation: 'Facility Executive', relationship: 'Facility office staff', weight: 10 },
  { department: 'Facility office', designation: 'Helpdesk Executive', relationship: 'Facility office staff', weight: 7 },
];
const HELP_ROLES: { role: string; windows: [string, string][]; weight: number }[] = [
  { role: 'Cook', windows: [['06:30', '10:30'], ['16:30', '20:30']], weight: 30 },
  { role: 'Maid', windows: [['07:00', '11:00'], ['08:00', '12:00'], ['14:00', '18:00']], weight: 40 },
  { role: 'Driver', windows: [['07:30', '20:30']], weight: 12 },
  { role: 'Nanny', windows: [['08:30', '18:30']], weight: 10 },
  { role: 'Cleaner', windows: [['09:00', '13:00']], weight: 8 },
];
const RESIDENT_PURPOSES = ['Family visit', 'Friends visiting', 'Home tutor', 'Dinner guest', 'Relative staying over', 'Appliance repair technician', 'Property viewing', 'Birthday party guest'];
const OFFICE_PURPOSES = ['Client meeting', 'Interview', 'Vendor meeting', 'Audit visit', 'Training session', 'Product demo', 'Courier pick-up'];
const SHOP_PURPOSES = ['Supplier meeting', 'Stock delivery discussion', 'Maintenance survey', 'Interview'];
const VISITOR_COMPANIES = ['Orbit Software Pvt Ltd (Demo)', 'Sunrise Medical Supplies (Demo)', 'Bluewave Consulting (Demo)', 'Civic Training Institute (Demo)', 'Lotus Publications (Demo)'];
const CAR_BODIES = ['Hatchback', 'Sedan', 'Compact SUV', 'SUV', 'MPV', 'Electric hatchback'];
const TWO_WHEELERS = ['Scooter', 'Motorcycle', 'Electric scooter'];
const COLOURS = ['White', 'Silver', 'Grey', 'Red', 'Blue', 'Black'];
/** No I, O, Q or Z, so seeded plates never collide with the ZZ/QQ plates tests register. */
const PLATE_LETTERS = [...'ABCDEFGHJKLMNPRSTUVWXY'];

interface SiteRec {
  id: number;
  code: string;
  name: string;
  siteType: SiteType | null;
  gates: { id: number; code: string; name: string; type: string }[];
}
interface UnitRec {
  id: number;
  site: SiteRec;
  code: string;
  block: string;
  unitType: UnitType;
  occupied: boolean;
  occupant: string | null;
  surname: string | null;
  tenure: 'Owner' | 'Tenant' | null;
  slots: string[];
  natural: number;
  people: PersonRec[];
  hosts: number[];
}
interface PersonRec {
  id: number;
  site: SiteRec;
  unit: UnitRec | null;
  type: PersonType;
  name: string;
  relationship: string;
  active: boolean;
  accessExpired: boolean;
  cardId: number | null;
  cardNumber: string | null;
  featured: boolean;
  /** Also authorized at another site. */
  crossSite: boolean;
  nightShift: boolean;
  shop: boolean;
}
interface FeaturedUnit {
  occupant: string;
  surname?: string;
  tenure?: 'Owner' | 'Tenant';
  /** [name, relationship, has an access card] */
  members?: [string, string, boolean][];
  minPeople: number;
  /** Always has a car (My home and the vehicle gate walkthrough show it). */
  car?: boolean;
}
/** Units the demo walkthrough relies on (host accounts, privacy checks). Always occupied, never vacant or expired. */
const FEATURED_UNITS: Record<string, FeaturedUnit> = {
  'GMR:A-1204': {
    occupant: 'Mehta family',
    surname: 'Mehta',
    tenure: 'Owner',
    members: [['Ananya Mehta', 'Owner', true], ['Rohan Mehta', 'Family member', true], ['Diya Mehta', 'Family member', false], ['Vivaan Mehta', 'Family member', false]],
    minPeople: 4,
    car: true,
  },
  'GMR:A-1203': { occupant: 'Nair family', surname: 'Nair', tenure: 'Owner', members: [['Rakesh Nair', 'Owner', true], ['Smita Nair', 'Family member', true]], minPeople: 2 },
  'GMR:B-0703': { occupant: 'Qureshi family', surname: 'Qureshi', tenure: 'Tenant', members: [['Farhan Qureshi', 'Tenant', true], ['Fatima Qureshi', 'Family member', true]], minPeople: 2 },
  'LVV:V-12': {
    occupant: 'Pillai family',
    surname: 'Pillai',
    tenure: 'Owner',
    members: [['Lakshmi Pillai', 'Owner', true], ['Arjun Pillai', 'Family member', true], ['Meera Pillai', 'Family member', true]],
    minPeople: 3,
    car: true,
  },
  'OBP:B2-305': { occupant: 'Acme Analytics Pvt Ltd (Demo)', members: [['Karan Malhotra', 'Employee', true]], minPeople: 4 },
};

export function seedDemo(db: DB, config: AppConfig): { seeded: boolean; summary: string } {
  if (config.mode !== 'demo') throw new Error('Demo data can only be seeded in demo mode');
  if (db.prepare("SELECT 1 FROM app_meta WHERE key = 'demo_seed_version'").get()) return { seeded: false, summary: 'already seeded' };
  if (db.prepare('SELECT 1 FROM personnel LIMIT 1').get()) return { seeded: false, summary: 'existing data present' };

  const tz = config.timezone;
  const rand = mulberry32(20261024);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const weighted = <T extends { weight: number }>(xs: readonly T[]) => {
    let r = rand() * xs.reduce((s, x) => s + x.weight, 0);
    for (const x of xs) if ((r -= x.weight) < 0) return x;
    return xs[xs.length - 1];
  };
  /** Stochastic rounding keeps scaled totals close to the requested size. */
  const sround = (x: number) => Math.floor(x) + (rand() < x - Math.floor(x) ? 1 : 0);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const now = clock.now();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const today = localDate(now, tz);
  const iso = (ms: number) => new Date(ms).toISOString();
  const atLocal = (date: string, hh: number, mm: number) => zonedToUtc(date, `${pad(hh)}:${pad(mm)}`, tz).getTime();
  const atHm = (date: string, hm: string) => zonedToUtc(date, hm, tz).getTime();
  const weekdayOf = (date: string) => zonedParts(new Date(atLocal(date, 12, 0)), tz).weekday;
  const passwordHash = hashPassword(DEMO_PASSWORD);
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => (counts[k] = (counts[k] ?? 0) + n);
  const H = 3_600_000;
  const MIN = 60_000;

  db.transaction(() => {
    // ---- Organization, sites & gates -----------------------------------------
    const org = Number(
      db.prepare("INSERT INTO organizations (code, name, created_at) VALUES ('SKYLINE-DEMO', 'Skyline Community Management (Demo)', ?)").run(nowIso).lastInsertRowid,
    );
    const siteDefs: { code: string; name: string; kind: 'HQ' | 'LOCATION'; siteType: SiteType | null; note: string; gates: [string, string, string][] }[] = [
      { code: 'MGT', name: 'Management Office (Demo)', kind: 'HQ', siteType: null, note: 'Central facility-management office (synthetic)', gates: [] },
      {
        code: 'GMR',
        name: 'Green Meadows Residency (Demo)',
        kind: 'LOCATION',
        siteType: 'RESIDENTIAL',
        note: 'Apartment complex, Towers A–D (synthetic)',
        gates: [['GMR-MAIN', 'Main Gate', 'MAIN'], ['GMR-SERVICE', 'Service Gate', 'SERVICE'], ['GMR-VEHICLE', 'Vehicle Gate', 'VEHICLE']],
      },
      {
        code: 'LVV',
        name: 'Lakeview Villas (Demo)',
        kind: 'LOCATION',
        siteType: 'RESIDENTIAL',
        note: 'Gated community, 40 villas and Tower 1 (synthetic)',
        gates: [['LVV-MAIN', 'Main Gate', 'MAIN'], ['LVV-VEHICLE', 'Vehicle Gate', 'VEHICLE']],
      },
      {
        code: 'OBP',
        name: 'Orchid Business Park (Demo)',
        kind: 'LOCATION',
        siteType: 'COMMERCIAL',
        note: 'Business park, Buildings 1–3 (synthetic)',
        gates: [['OBP-RECEPTION', 'Main Reception', 'MAIN'], ['OBP-VEHICLE', 'Vehicle Gate', 'VEHICLE'], ['OBP-GOODS', 'Goods Entry', 'SERVICE']],
      },
      {
        code: 'PPZ',
        name: 'Palm Plaza (Demo)',
        kind: 'LOCATION',
        siteType: 'MIXED',
        note: 'Shops, offices and flats (synthetic)',
        gates: [['PPZ-MAIN', 'Main Gate', 'MAIN'], ['PPZ-SERVICE', 'Service Gate', 'SERVICE']],
      },
    ];
    const insLocation = db.prepare(
      'INSERT INTO locations (organization_id, code, name, kind, address_note, is_active, site_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)',
    );
    const insGate = db.prepare('INSERT INTO gates (location_id, code, name, gate_type, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
    const sites: SiteRec[] = siteDefs.map((d) => {
      const id = Number(insLocation.run(org, d.code, d.name, d.kind, d.note, d.siteType, nowIso, nowIso).lastInsertRowid);
      bump('sites');
      const gates = d.gates.map(([code, name, type]) => {
        bump('gates');
        return { id: Number(insGate.run(id, code, name, type, nowIso, nowIso).lastInsertRowid), code, name, type };
      });
      return { id, code: d.code, name: d.name, siteType: d.siteType, gates };
    });
    const [MGT, GMR, LVV, OBP, PPZ] = sites;
    const operational = [GMR, LVV, OBP, PPZ];
    const mainGate = (s: SiteRec) => s.gates.find((g) => g.type === 'MAIN')!.id;
    const vehicleGate = (s: SiteRec) => (s.gates.find((g) => g.type === 'VEHICLE') ?? s.gates[0]).id;
    const serviceGate = (s: SiteRec) => (s.gates.find((g) => g.type === 'SERVICE') ?? s.gates.find((g) => g.type === 'MAIN')!).id;

    // ---- Staff accounts ----------------------------------------------------------
    const users: Record<string, number> = {};
    const insUser = db.prepare(
      `INSERT INTO users (organization_id, username, display_name, designation, department, role_code, password_hash, all_locations,
         primary_location_id, assigned_gate_id, unit_id, is_active, is_demo, password_changed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
    );
    const insUserLoc = db.prepare('INSERT OR IGNORE INTO user_locations (user_id, location_id) VALUES (?, ?)');
    const addUser = (username: string, name: string, role: RoleCode, designation: string, department: string | null, site: SiteRec, gate?: number, unitId?: number) => {
      const id = Number(
        insUser.run(org, username, name, designation, department, role, passwordHash, ROLE_INFO[role].allLocations ? 1 : 0, site.id, gate ?? null, unitId ?? null, nowIso, nowIso, nowIso)
          .lastInsertRowid,
      );
      insUserLoc.run(id, site.id);
      users[username] = id;
      bump('users');
      return id;
    };
    addUser('admin', 'Meera Iyer', 'SYSTEM_ADMIN', 'System Administrator', 'IT', MGT);
    addUser('mgmt.admin', 'Vikram Rao', 'HQ_ADMIN', 'Head of Facility Management', 'Management office', MGT);
    addUser('auditor', 'Anita Kulkarni', 'AUDITOR', 'Owners’ Association Committee Member', 'Audit committee', MGT);
    addUser('gm.manager', 'Rohit Verma', 'LOCATION_ADMIN', 'Estate Manager', 'Estate office', GMR);
    addUser('gm.guard', 'Suresh Yadav', 'GUARD', 'Security Guard', 'Security', GMR, mainGate(GMR));
    addUser('gm.guard2', 'Imran Khan', 'GUARD', 'Security Guard (Vehicle Gate)', 'Security', GMR, vehicleGate(GMR));
    addUser('lv.manager', 'Kavita Joshi', 'LOCATION_ADMIN', 'Estate Manager', 'Estate office', LVV);
    addUser('lv.guard', 'Prakash Singh', 'GUARD', 'Security Guard', 'Security', LVV, mainGate(LVV));
    addUser('obp.manager', 'Farah Sheikh', 'LOCATION_ADMIN', 'Facility Manager', 'Facility office', OBP);
    addUser('obp.reception', 'Joseph Thomas', 'GUARD', 'Receptionist', 'Reception', OBP, mainGate(OBP));
    addUser('pp.manager', 'Harpreet Sandhu', 'LOCATION_ADMIN', 'Facility Manager', 'Facility office', PPZ);
    addUser('pp.guard', 'Manoj Pandey', 'GUARD', 'Security Guard', 'Security', PPZ, mainGate(PPZ));
    const managerOf: Record<number, number> = { [MGT.id]: users['admin'], [GMR.id]: users['gm.manager'], [LVV.id]: users['lv.manager'], [OBP.id]: users['obp.manager'], [PPZ.id]: users['pp.manager'] };
    const guardOf: Record<number, number> = { [GMR.id]: users['gm.guard'], [LVV.id]: users['lv.guard'], [OBP.id]: users['obp.reception'], [PPZ.id]: users['pp.guard'] };
    const opAt = (site: SiteRec, gate: number) => (site === GMR && gate === vehicleGate(GMR) ? users['gm.guard2'] : guardOf[site.id]);

    // ---- Units -------------------------------------------------------------------
    const units: UnitRec[] = [];
    const unitByCode = (site: SiteRec, code: string) => units.find((u) => u.site === site && u.code === code)!;
    const insUnit = db.prepare(
      `INSERT INTO units (organization_id, location_id, block, floor, number, code, unit_type, occupant_name, status, parking_slots, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let tenantIdx = 0;
    let shopIdx = 0;
    const slotSeq: Record<string, number> = {};
    const slot = (prefix: string, width = 3) => `${prefix}${pad((slotSeq[prefix] = (slotSeq[prefix] ?? 0) + 1), width)}`;
    const addUnit = (site: SiteRec, block: string, floor: number | null, number: string, code: string, unitType: UnitType, slots: () => string[], vacancy: number) => {
      const featured = FEATURED_UNITS[`${site.code}:${code}`];
      const occupied = !!featured || !chance(vacancy);
      let occupant: string | null = null;
      let surname: string | null = null;
      let tenure: 'Owner' | 'Tenant' | null = null;
      if (occupied) {
        if (unitType === 'FLAT' || unitType === 'VILLA') {
          surname = featured?.surname ?? pick(LAST);
          tenure = featured?.tenure ?? (chance(0.3) ? 'Tenant' : 'Owner');
          occupant = featured?.occupant ?? `${surname} family`;
        } else if (unitType === 'OFFICE') {
          occupant = featured?.occupant ?? OFFICE_TENANTS[tenantIdx++ % OFFICE_TENANTS.length];
          if (occupant === FEATURED_UNITS['OBP:B2-305'].occupant && !featured) occupant = OFFICE_TENANTS[tenantIdx++ % OFFICE_TENANTS.length];
        } else {
          occupant = SHOPS[shopIdx++ % SHOPS.length];
        }
      }
      const s = slots();
      const id = Number(
        insUnit.run(org, site.id, block, floor, number, code, unitType, occupant, occupied ? 'OCCUPIED' : 'VACANT', s.length ? s.join(', ') : null, null, users['admin'], nowIso, nowIso)
          .lastInsertRowid,
      );
      const natural = !occupied
        ? 0
        : unitType === 'FLAT' || unitType === 'VILLA'
          ? weighted([{ n: 1, weight: 12 }, { n: 2, weight: 25 }, { n: 3, weight: 30 }, { n: 4, weight: 22 }, { n: 5, weight: 11 }]).n
          : unitType === 'OFFICE'
            ? between(4, 22)
            : between(3, 7);
      units.push({ id, site, code, block, unitType, occupied, occupant, surname, tenure, slots: s, natural, people: [], hosts: [] });
      bump('units');
    };
    // Green Meadows: Towers A–D, floors 1–12, four flats per floor.
    ['A', 'B', 'C', 'D'].forEach((tower, ti) => {
      for (let floor = 1; floor <= 12; floor++)
        for (let flat = 1; flat <= 4; flat++) {
          const number = `${pad(floor)}${pad(flat)}`;
          addUnit(GMR, `Tower ${tower}`, floor, number, `${tower}-${number}`, 'FLAT', () => Array.from({ length: chance(0.25) ? 2 : 1 }, () => slot(ti < 2 ? 'B1-' : 'B2-')), 0.1);
        }
    });
    // Lakeview Villas: 40 villas and Tower 1 (six floors, four flats each).
    for (let v = 1; v <= 40; v++) addUnit(LVV, 'Villas', null, pad(v), `V-${pad(v)}`, 'VILLA', () => ['Driveway'], 0.06);
    for (let floor = 1; floor <= 6; floor++)
      for (let flat = 1; flat <= 4; flat++) addUnit(LVV, 'Tower 1', floor, `${floor}${pad(flat)}`, `T1-${floor}${pad(flat)}`, 'FLAT', () => [slot('T1-P', 2)], 0.1);
    // Orchid Business Park: Buildings 1–3; ground floor has two offices beside reception, floors 2–3 five each.
    for (let b = 1; b <= 3; b++)
      for (const [floor, n] of [[1, 2], [2, 5], [3, 5]] as const)
        for (let k = 1; k <= n; k++) addUnit(OBP, `Building ${b}`, floor, `${floor}${pad(k)}`, `B${b}-${floor}${pad(k)}`, 'OFFICE', () => Array.from({ length: between(2, 4) }, () => slot(`L${b}-`)), 0.08);
    // Palm Plaza: ground-floor shops, second-floor offices, flats above.
    for (let k = 1; k <= 16; k++) addUnit(PPZ, 'Shops', 0, pad(k), `S-${pad(k)}`, 'SHOP', () => [], 0.06);
    for (let k = 1; k <= 8; k++) addUnit(PPZ, 'Offices', 2, `2${pad(k)}`, `O-2${pad(k)}`, 'OFFICE', () => [slot('PK-', 2)], 0.1);
    for (let floor = 3; floor <= 6; floor++)
      for (let flat = 1; flat <= 4; flat++) addUnit(PPZ, 'Residences', floor, `${floor}${pad(flat)}`, `P-${floor}${pad(flat)}`, 'FLAT', () => [slot('PK-', 2)], 0.1);

    // ---- Host accounts (one unit each) ------------------------------------------
    const addHost = (username: string, name: string, designation: string, site: SiteRec, code: string) => {
      const unit = unitByCode(site, code);
      const id = addUser(username, name, 'HOST', designation, unit.code, site, undefined, unit.id);
      unit.hosts.push(id);
      return id;
    };
    addHost('gm.a1204', 'Ananya Mehta', 'Resident (owner)', GMR, 'A-1204');
    addHost('gm.a1204b', 'Rohan Mehta', 'Resident (family member)', GMR, 'A-1204');
    addHost('gm.b0703', 'Farhan Qureshi', 'Resident (tenant)', GMR, 'B-0703');
    addHost('lv.v12', 'Lakshmi Pillai', 'Resident (owner)', LVV, 'V-12');
    addHost('obp.host', 'Karan Malhotra', 'Employee, Acme Analytics Pvt Ltd (Demo)', OBP, 'B2-305');
    const hostOrManager = (u: UnitRec) => u.hosts[0] ?? managerOf[u.site.id];

    // ---- Reference helpers (sequential, set ref_sequences at end) -----------------
    const seq: Record<string, number> = {};
    const year = now.getUTCFullYear();
    const ref = (prefix: string) => {
      seq[prefix] = (seq[prefix] ?? 0) + 1;
      const width = prefix === 'EV' ? 7 : 5;
      return `${prefix}-${year}-${String(seq[prefix]).padStart(width, '0')}`;
    };

    // ---- People (residents, employees, site staff) & access cards ---------------------
    const target = Math.max(100, Math.min(config.demoPersonnelCount, 15000));
    const staffNatural: Record<number, number> = { [GMR.id]: 28, [LVV.id]: 14, [OBP.id]: 18, [PPZ.id]: 10 };
    const natural = units.reduce((s, u) => s + u.natural, 0) + Object.values(staffNatural).reduce((s, n) => s + n, 0);
    const factor = target / natural;
    const usedNames = new Set<string>();
    for (const f of Object.values(FEATURED_UNITS)) for (const [n] of f.members ?? []) usedNames.add(n);
    const uniqueName = (surname?: string) => {
      for (let i = 0; i < 25; i++) {
        const n = `${pick(FIRST)} ${surname ?? pick(LAST)}`;
        if (!usedNames.has(n)) {
          usedNames.add(n);
          return n;
        }
      }
      return `${pick(FIRST)} ${surname ?? pick(LAST)}`;
    };
    const usedCreds = new Set<string>();
    const credNumber = (prefix: string) => {
      let n: string;
      do n = `${prefix}-${Math.floor(rand() * 0xffffffff).toString(16).toUpperCase().padStart(8, '0')}`;
      while (usedCreds.has(n));
      usedCreds.add(n);
      return n;
    };
    const insPerson = db.prepare(
      `INSERT INTO personnel (organization_id, member_code, full_name, person_type, unit_id, relationship, designation, department, primary_location_id, status,
         status_reason, access_valid_from, access_valid_until, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insPL = db.prepare('INSERT OR IGNORE INTO personnel_locations (personnel_id, location_id) VALUES (?, ?)');
    const insCred = db.prepare(
      `INSERT INTO credentials (organization_id, credential_number, credential_type, holder_type, personnel_id, contractor_id, status, is_temporary,
         valid_from, valid_until, status_reason, replaces_id, replaced_by_id, issued_by, issued_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insCredHist = db.prepare(
      'INSERT INTO credential_history (credential_id, action, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const people: PersonRec[] = [];
    const memberSeq: Record<string, number> = {};
    const longAgo = iso(nowMs - 400 * 86_400_000);
    const sibling: Record<number, SiteRec> = { [GMR.id]: LVV, [LVV.id]: GMR, [OBP.id]: PPZ, [PPZ.id]: OBP };
    const addPerson = (o: {
      site: SiteRec;
      unit: UnitRec | null;
      type: PersonType;
      name: string;
      relationship: string;
      designation?: string | null;
      department?: string | null;
      card: boolean;
      featured?: boolean;
      validFrom?: string | null;
      validUntil?: string | null;
      extraSites?: SiteRec[];
      nightShift?: boolean;
    }) => {
      const letter = o.type === 'RESIDENT' ? 'R' : o.type === 'EMPLOYEE' ? 'E' : 'S';
      const key = `${o.site.code}-${letter}`;
      memberSeq[key] = (memberSeq[key] ?? 0) + 1;
      const inactive = !o.featured && chance(0.02);
      const reason = inactive ? (o.type === 'RESIDENT' ? 'Moved out (synthetic)' : o.type === 'EMPLOYEE' ? 'Left the company (synthetic)' : 'No longer on staff (synthetic)') : null;
      const id = Number(
        insPerson.run(
          org,
          `${key}-${pad(memberSeq[key], 5)}`,
          o.name,
          o.type,
          o.unit?.id ?? null,
          o.relationship,
          o.designation ?? null,
          o.department ?? null,
          o.site.id,
          inactive ? 'INACTIVE' : 'ACTIVE',
          reason,
          o.validFrom ?? null,
          o.validUntil ?? null,
          users['admin'],
          users['admin'],
          longAgo,
          longAgo,
        ).lastInsertRowid,
      );
      insPL.run(id, o.site.id);
      for (const s of o.extraSites ?? []) insPL.run(id, s.id);
      const p: PersonRec = {
        id,
        site: o.site,
        unit: o.unit,
        type: o.type,
        name: o.name,
        relationship: o.relationship,
        active: !inactive,
        accessExpired: !!o.validUntil && o.validUntil < today,
        cardId: null,
        cardNumber: null,
        featured: !!o.featured,
        crossSite: !!o.extraSites?.length,
        nightShift: !!o.nightShift,
        shop: o.unit?.unitType === 'SHOP',
      };
      if (o.card) {
        const type = chance(0.75) ? 'RFID_CARD' : 'NFC_CARD';
        const number = credNumber(type === 'RFID_CARD' ? 'RF' : 'NF');
        const issued = iso(nowMs - between(30, 700) * 86_400_000);
        p.cardId = Number(insCred.run(org, number, type, 'PERSONNEL', id, null, 'ACTIVE', 0, issued, null, null, null, null, users['admin'], issued, issued).lastInsertRowid);
        insCredHist.run(p.cardId, 'ISSUED', null, 'ACTIVE', 'Initial issue (synthetic)', users['admin'], issued);
        p.cardNumber = number;
        bump('accessCards');
      }
      o.unit?.people.push(p);
      people.push(p);
      bump('people');
      return p;
    };
    for (const u of units) {
      if (!u.occupied) continue;
      const featured = FEATURED_UNITS[`${u.site.code}:${u.code}`];
      const residential = u.unitType === 'FLAT' || u.unitType === 'VILLA';
      let n = sround(u.natural * factor);
      // Near the default size every home has a resident and every office or shop at least three employees.
      if (factor >= 0.6) n = Math.max(n, residential ? 1 : 3);
      if (featured) n = Math.max(n, featured.minPeople);
      // A tenant household shares one lease; a few leases have already ended.
      let leaseFrom: string | null = null;
      let leaseUntil: string | null = null;
      if (residential && u.tenure === 'Tenant') {
        leaseFrom = addDays(today, -between(200, 700));
        leaseUntil = !featured && chance(0.08) ? addDays(today, -between(3, 40)) : addDays(today, between(30, 330));
      }
      for (let i = 0; i < n; i++) {
        const member = featured?.members?.[i];
        if (residential) {
          const relationship = member?.[1] ?? (i === 0 ? u.tenure! : 'Family member');
          addPerson({
            site: u.site,
            unit: u,
            type: 'RESIDENT',
            name: member?.[0] ?? uniqueName(u.surname!),
            relationship,
            card: member ? member[2] : i < 2 || !chance(0.4), // younger children have no card
            featured: !!featured,
            validFrom: leaseFrom,
            validUntil: leaseUntil,
          });
        } else {
          const contract = !featured && chance(0.08);
          addPerson({
            site: u.site,
            unit: u,
            type: 'EMPLOYEE',
            name: member?.[0] ?? uniqueName(),
            relationship: 'Employee',
            designation: u.unitType === 'SHOP' ? pick(SHOP_ROLES) : member ? 'Product Manager' : pick(OFFICE_ROLES),
            department: u.unitType === 'SHOP' ? 'Store' : pick(OFFICE_TEAMS),
            card: member ? member[2] : chance(0.97),
            featured: !!featured,
            validFrom: contract ? addDays(today, -between(60, 300)) : null,
            validUntil: contract ? (chance(0.15) ? addDays(today, -between(3, 30)) : addDays(today, between(30, 300))) : null,
          });
        }
      }
    }
    for (const site of operational) {
      const n = Math.max(4, sround(staffNatural[site.id] * factor));
      for (let i = 0; i < n; i++) {
        // Two supervisors per site also cover the sibling site run by the same office.
        const role =
          i === 0
            ? { department: 'Maintenance', designation: 'Maintenance Supervisor', relationship: 'Supervisor' }
            : i === 1
              ? { department: 'Housekeeping', designation: 'Housekeeping Supervisor', relationship: 'Supervisor' }
              : weighted(STAFF_ROLES);
        addPerson({
          site,
          unit: null,
          type: 'SITE_STAFF',
          name: uniqueName(),
          relationship: role.relationship,
          designation: role.designation,
          department: role.department,
          card: true,
          featured: i < 2,
          extraSites: i < 2 || chance(0.04) ? [sibling[site.id]] : [],
          nightShift: i >= 2 && (role.department === 'Security' ? chance(0.5) : chance(0.08)),
        });
      }
    }

    // Special card states for demonstration, at every site.
    const withCard = people.filter((p) => p.active && p.cardId && !p.accessExpired && !p.featured);
    const takePeople = (site: SiteRec, n: number) => {
      const out: PersonRec[] = [];
      for (let i = 0; i < withCard.length && out.length < n; i++) {
        if (withCard[i].site === site) out.push(...withCard.splice(i--, 1));
      }
      return out;
    };
    const setCardStatus = (p: PersonRec, status: 'BLOCKED' | 'LOST', reason: string, actor: number) => {
      const at = iso(nowMs - between(1, 20) * 86_400_000);
      db.prepare('UPDATE credentials SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?').run(status, reason, at, p.cardId);
      insCredHist.run(p.cardId, status === 'BLOCKED' ? 'BLOCKED' : 'REPORTED_LOST', 'ACTIVE', status, reason, actor, at);
      writeAudit(
        db,
        { ...systemActor(db, org), userId: actor, username: 'seed', role: 'LOCATION_ADMIN' },
        { action: status === 'BLOCKED' ? 'credential.block' : 'credential.lost', entityType: 'credential', entityId: p.cardId!, locationId: p.site.id, metadata: { reason }, createdAt: at },
      );
      p.cardId = null;
      p.cardNumber = null;
    };
    for (const site of operational) {
      const mgr = managerOf[site.id];
      takePeople(site, 2).forEach((p) => setCardStatus(p, 'BLOCKED', 'Blocked by the site office pending review (synthetic)', mgr));
      takePeople(site, 1).forEach((p) => setCardStatus(p, 'LOST', 'Reported lost by the holder (synthetic)', mgr));
      // Replaced: old card REPLACED, new card ACTIVE
      takePeople(site, 2).forEach((p) => {
        const at = iso(nowMs - between(2, 40) * 86_400_000);
        db.prepare("UPDATE credentials SET status = 'REPLACED', status_reason = 'Card damaged (synthetic)', updated_at = ? WHERE id = ?").run(at, p.cardId);
        const number = credNumber('RF');
        const nid = Number(insCred.run(org, number, 'RFID_CARD', 'PERSONNEL', p.id, null, 'ACTIVE', 0, at, null, null, p.cardId, null, mgr, at, at).lastInsertRowid);
        db.prepare('UPDATE credentials SET replaced_by_id = ? WHERE id = ?').run(nid, p.cardId);
        insCredHist.run(p.cardId, 'REPLACED', 'ACTIVE', 'REPLACED', 'Card damaged (synthetic)', mgr, at);
        insCredHist.run(nid, 'ISSUED_AS_REPLACEMENT', null, 'ACTIVE', 'Card damaged (synthetic)', mgr, at);
        p.cardId = nid;
        p.cardNumber = number;
        bump('accessCards');
      });
      // Temporary cards: one active, one expired
      takePeople(site, 2).forEach((p, i) => {
        const number = credNumber('TC');
        const from = iso(nowMs - (i === 0 ? 2 : 6) * 86_400_000);
        const until = i === 0 ? iso(nowMs + 3 * 86_400_000) : iso(nowMs - 2 * 86_400_000);
        const id = Number(
          insCred.run(org, number, 'TEMPORARY_CARD', 'PERSONNEL', p.id, null, i === 0 ? 'ACTIVE' : 'EXPIRED', 1, from, until, i === 0 ? null : 'Validity period ended', null, null, mgr, from, from)
            .lastInsertRowid,
        );
        insCredHist.run(id, 'ISSUED', null, 'ACTIVE', 'Temporary card while the permanent card is at home (synthetic)', mgr, from);
        if (i === 1) insCredHist.run(id, 'EXPIRED', 'ACTIVE', 'EXPIRED', 'Validity period ended', null, until);
        bump('accessCards');
      });
    }

    // ---- Staff & vendors: daily help, vendors and contractor agencies ------------------
    const companyDefs = [
      ['Independent (Demo)', 'SERVICE', 'ACTIVE', 'Daily help registered directly by households'],
      ['BrightClean Facility Services (Demo)', 'SERVICE', 'ACTIVE', 'Housekeeping agency'],
      ['GreenThumb Landscaping (Demo)', 'SERVICE', 'ACTIVE', 'Garden maintenance'],
      ['SafeHands Pest Control (Demo)', 'VENDOR', 'ACTIVE', 'Pest control'],
      ['QuickFix Plumbing (Demo)', 'VENDOR', 'ACTIVE', 'Plumbing repairs'],
      ['VoltLine Electricals (Demo)', 'VENDOR', 'ACTIVE', 'Electrical repairs'],
      ['AquaClear Water Services (Demo)', 'VENDOR', 'ACTIVE', 'Water purifier servicing'],
      ['UrbanNest Interiors (Demo)', 'CONTRACTOR', 'ACTIVE', 'Interior works'],
      ['LiftCare Elevator Services (Demo)', 'CONTRACTOR', 'ACTIVE', 'Lift maintenance contract'],
      ['PaperTrail Office Supplies (Demo)', 'VENDOR', 'INACTIVE', 'Contract ended (synthetic)'],
    ] as const;
    const insCompany = db.prepare(
      `INSERT INTO contractor_companies (organization_id, name, category, contact_name, contact_phone, contact_email, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    );
    const company: Record<string, number> = {};
    for (const [name, cat, status, note] of companyDefs) {
      const slug = name.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
      company[name] = Number(insCompany.run(org, name, cat, name === 'Independent (Demo)' ? null : `${pick(FIRST)} ${pick(LAST)}`, `contact@${slug}.example`, status, note, longAgo, longAgo).lastInsertRowid);
    }
    interface K {
      id: number;
      site: SiteRec;
      category: string;
      name: string;
      ok: boolean;
      windowStart: string;
      windowEnd: string;
      days: string;
      units: UnitRec[];
      help: boolean;
    }
    const staffList: K[] = [];
    const insContractor = db.prepare(
      `INSERT INTO contractors (organization_id, company_id, reference, full_name, category, phone, sponsoring_department, sponsor_user_id, purpose, location_id,
         valid_from, valid_until, window_start, window_end, allowed_days, access_nonce, status, status_reason, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insContractorUnit = db.prepare('INSERT OR IGNORE INTO contractor_units (contractor_id, unit_id) VALUES (?, ?)');
    const addStaff = (o: {
      site: SiteRec;
      company: string;
      category: string;
      name: string;
      purpose: string;
      units?: UnitRec[];
      window: [string, string];
      days: string;
      expired?: boolean;
      inactive?: boolean;
      cancelled?: boolean;
      card?: boolean;
      help?: boolean;
    }) => {
      const served = o.units ?? [];
      const status = o.cancelled ? 'CANCELLED' : o.inactive ? 'INACTIVE' : 'ACTIVE';
      const id = Number(
        insContractor.run(
          org,
          company[o.company],
          ref('CW'),
          o.name,
          o.category,
          served.length ? served.map((u) => u.code).join(', ') : 'Site office',
          served.length ? hostOrManager(served[0]) : managerOf[o.site.id],
          o.purpose,
          o.site.id,
          addDays(today, -between(20, 300)),
          o.expired ? addDays(today, -between(1, 10)) : addDays(today, between(30, 365)),
          o.window[0],
          o.window[1],
          o.days,
          newNonce(),
          status,
          o.cancelled ? 'Contract ended (synthetic)' : o.inactive ? 'Suspended by the site office (synthetic)' : null,
          managerOf[o.site.id],
          longAgo,
          longAgo,
        ).lastInsertRowid,
      );
      for (const u of served) insContractorUnit.run(id, u.id);
      staffList.push({ id, site: o.site, category: o.category, name: o.name, ok: status === 'ACTIVE' && !o.expired, windowStart: o.window[0], windowEnd: o.window[1], days: o.days, units: served, help: !!o.help });
      bump('staffAndVendors');
      if (o.card) {
        const number = credNumber('CT');
        const issued = iso(nowMs - between(10, 200) * 86_400_000);
        const cid = Number(insCred.run(org, number, 'RFID_CARD', 'CONTRACTOR', null, id, 'ACTIVE', 0, issued, null, null, null, null, managerOf[o.site.id], issued, issued).lastInsertRowid);
        insCredHist.run(cid, 'ISSUED', null, 'ACTIVE', 'Staff card (synthetic)', managerOf[o.site.id], issued);
        bump('accessCards');
      }
      return id;
    };
    // Daily help: cooks, maids, drivers and nannies, each serving one to four homes at one site.
    const homesAt = (site: SiteRec) => units.filter((u) => u.site === site && u.occupied && (u.unitType === 'FLAT' || u.unitType === 'VILLA'));
    // Daily help names are unique too, so lookups and "X (Cook) entered" notices are never ambiguous.
    for (const n of ['Sunita Devi', 'Kamala Bai', 'Ramesh Kumar']) usedNames.add(n);
    const helpName = () => {
      for (let i = 0; i < 40; i++) {
        const n = `${pick(HELP_FIRST)} ${pick(HELP_LAST)}`;
        if (!usedNames.has(n)) {
          usedNames.add(n);
          return n;
        }
      }
      return uniqueName(pick(HELP_LAST));
    };
    addStaff({ site: GMR, company: 'Independent (Demo)', category: 'SERVICE', name: 'Sunita Devi', purpose: 'Cook', units: [unitByCode(GMR, 'A-1204')], window: ['06:30', '10:30'], days: '1111110', card: true, help: true });
    addStaff({ site: GMR, company: 'Independent (Demo)', category: 'SERVICE', name: 'Kamala Bai', purpose: 'Maid', units: ['A-1204', 'A-1203', 'B-0703'].map((c) => unitByCode(GMR, c)), window: ['08:00', '12:00'], days: '1111111', help: true });
    addStaff({ site: LVV, company: 'Independent (Demo)', category: 'SERVICE', name: 'Ramesh Kumar', purpose: 'Driver', units: [unitByCode(LVV, 'V-12')], window: ['07:30', '20:30'], days: '1111110', card: true, help: true });
    const helpTotal = Math.max(12, Math.round((120 * target) / 1200));
    for (let i = 0; i < helpTotal; i++) {
      const site = i % 20 < 12 ? GMR : i % 20 < 17 ? LVV : PPZ;
      const homes = homesAt(site);
      const role = weighted(HELP_ROLES);
      const served = new Set<UnitRec>();
      const k = role.role === 'Driver' || role.role === 'Nanny' ? 1 : between(1, 4);
      while (served.size < Math.min(k, homes.length)) served.add(pick(homes));
      addStaff({
        site,
        company: 'Independent (Demo)',
        category: 'SERVICE',
        name: helpName(),
        purpose: role.role,
        units: [...served],
        window: pick(role.windows),
        days: chance(0.7) ? '1111110' : '1111111',
        expired: i % 25 === 7,
        inactive: i % 31 === 11,
        card: chance(0.5),
        help: true,
      });
    }
    // Vendors and agency staff, sponsored by the site office (or by a unit for interior works).
    for (const site of operational) {
      const commercial = site.siteType !== 'RESIDENTIAL';
      const agency = commercial ? 'BrightClean Facility Services (Demo)' : 'GreenThumb Landscaping (Demo)';
      // Housekeeping works in two shifts, so at any hour one crew member is off duty (a demo "outside permitted hours" pass).
      for (let i = 0; i < (commercial ? 4 : 2); i++)
        addStaff({
          site,
          company: agency,
          category: 'SERVICE',
          name: uniqueName(),
          purpose: commercial ? 'Housekeeping — common areas' : 'Garden maintenance',
          window: commercial ? (i % 2 === 0 ? ['06:00', '14:00'] : ['14:00', '22:00']) : ['07:00', '19:00'],
          days: '1111111',
          card: i % 2 === 0,
        });
      addStaff({ site, company: 'SafeHands Pest Control (Demo)', category: 'VENDOR', name: uniqueName(), purpose: 'Pest control — quarterly treatment', window: ['09:00', '18:00'], days: '1111110' });
      addStaff({ site, company: 'QuickFix Plumbing (Demo)', category: 'VENDOR', name: uniqueName(), purpose: 'Plumbing repairs on call', window: ['00:00', '23:59'], days: '1111111' });
      addStaff({ site, company: 'VoltLine Electricals (Demo)', category: 'VENDOR', name: uniqueName(), purpose: 'Electrical repairs', window: ['09:00', '18:00'], days: '1111110', expired: site === GMR });
      addStaff({ site, company: 'AquaClear Water Services (Demo)', category: 'VENDOR', name: uniqueName(), purpose: 'Water purifier servicing', window: ['10:00', '17:00'], days: '1111100', inactive: site === LVV });
      addStaff({ site, company: 'LiftCare Elevator Services (Demo)', category: 'CONTRACTOR', name: uniqueName(), purpose: 'Lift maintenance contract', window: ['08:00', '20:00'], days: '1111110', card: true });
    }
    const interiorsGmr = unitByCode(GMR, 'C-0802');
    addStaff({ site: GMR, company: 'UrbanNest Interiors (Demo)', category: 'CONTRACTOR', name: uniqueName(), purpose: `Interior works at ${interiorsGmr.code}`, units: [interiorsGmr], window: ['09:00', '18:00'], days: '1111110', card: true });
    addStaff({ site: LVV, company: 'UrbanNest Interiors (Demo)', category: 'CONTRACTOR', name: uniqueName(), purpose: 'Interior works at V-27', units: [unitByCode(LVV, 'V-27')], window: ['09:00', '18:00'], days: '1111110' });
    // One cancelled record of an inactive supplier.
    addStaff({ site: OBP, company: 'PaperTrail Office Supplies (Demo)', category: 'VENDOR', name: uniqueName(), purpose: 'Stationery supply', window: ['09:00', '17:00'], days: '1111100', cancelled: true });

    // ---- Vehicles -------------------------------------------------------------------------
    const usedPlates = new Set<string>();
    const plate = () => {
      let p: string;
      do {
        const letters = `${pick(PLATE_LETTERS)}${pick(PLATE_LETTERS)}`;
        p = `DM ${pad(between(1, 99))} ${letters} ${between(1000, 9999)}`;
      } while (usedPlates.has(p));
      usedPlates.add(p);
      return p;
    };
    const insVehicle = db.prepare(
      `INSERT INTO vehicles (organization_id, registration_number, display_registration, category, make_model, colour, owner_type, personnel_id, contractor_id,
         visitor_id, owner_name, registered_location_id, authorization_status, authorized_until, notes, unit_id, parking_slot, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addVehicle = (o: {
      category: string;
      make: string;
      colour: string;
      ownerType: string;
      personnelId?: number;
      contractorId?: number;
      visitorId?: number;
      ownerName?: string;
      site: SiteRec;
      status: string;
      until?: string | null;
      notes?: string;
      unit?: UnitRec;
      slot?: string | null;
    }) => {
      const display = plate();
      const id = Number(
        insVehicle.run(
          org,
          display.replace(/[^A-Z0-9]/g, ''),
          display,
          o.category,
          o.make,
          o.colour,
          o.ownerType,
          o.personnelId ?? null,
          o.contractorId ?? null,
          o.visitorId ?? null,
          o.ownerName ?? null,
          o.site.id,
          o.status,
          o.until ?? null,
          o.notes ?? null,
          o.unit?.id ?? null,
          o.slot ?? null,
          managerOf[o.site.id],
          longAgo,
          longAgo,
        ).lastInsertRowid,
      );
      bump('vehicles');
      return id;
    };
    interface VehRec {
      id: number;
      site: SiteRec;
      resident: boolean;
      shop: boolean;
    }
    const ownVehicles: VehRec[] = [];
    for (const u of units) {
      const adults = u.people.filter((p) => p.active && p.cardId);
      if (!adults.length) continue;
      const residential = u.unitType === 'FLAT' || u.unitType === 'VILLA';
      const wanted: string[] = [];
      if (residential) {
        if (chance(u.unitType === 'VILLA' ? 0.85 : 0.55) || FEATURED_UNITS[`${u.site.code}:${u.code}`]?.car) wanted.push('CAR');
        if (chance(0.3)) wanted.push('TWO_WHEELER');
      } else {
        for (let i = 0; i < Math.min(adults.length, u.unitType === 'SHOP' ? between(0, 1) : between(1, 3)); i++) wanted.push(chance(0.7) ? 'CAR' : 'TWO_WHEELER');
      }
      wanted.forEach((category, i) => {
        const owner = adults[i % adults.length];
        const id = addVehicle({
          category,
          make: category === 'CAR' ? pick(CAR_BODIES) : pick(TWO_WHEELERS),
          colour: pick(COLOURS),
          ownerType: 'PERSONNEL',
          personnelId: owner.id,
          site: u.site,
          status: 'AUTHORIZED',
          until: residential ? null : addDays(today, between(60, 365)),
          unit: u,
          slot: u.slots.length ? u.slots[i % u.slots.length] : null,
        });
        ownVehicles.push({ id, site: u.site, resident: residential, shop: u.unitType === 'SHOP' });
      });
    }
    for (const site of operational) {
      addVehicle({ category: 'SITE_VEHICLE', make: 'Utility pickup', colour: 'White', ownerType: 'ESTABLISHMENT', ownerName: `${site.name} — maintenance`, site, status: 'AUTHORIZED' });
    }
    const interiorsCrew = staffList.find((k) => k.site === GMR && k.category === 'CONTRACTOR' && k.units.length)!;
    const contractorVan = addVehicle({ category: 'GOODS_VEHICLE', make: 'Mini truck', colour: 'White', ownerType: 'CONTRACTOR', contractorId: interiorsCrew.id, site: GMR, status: 'AUTHORIZED', until: addDays(today, 30) });
    addVehicle({ category: 'CAR', make: 'SUV', colour: 'Grey', ownerType: 'OTHER', ownerName: 'Unknown (synthetic)', site: GMR, status: 'BLOCKED', notes: 'Blocked after repeated attempts to enter without a host (synthetic)' });
    addVehicle({ category: 'CAR', make: 'Compact SUV', colour: 'Blue', ownerType: 'OTHER', ownerName: 'Registration pending (synthetic)', site: GMR, status: 'PENDING' });
    addVehicle({ category: 'CAR', make: 'Sedan', colour: 'Red', ownerType: 'OTHER', ownerName: 'Registration pending (synthetic)', site: LVV, status: 'PENDING' });

    // ---- Movement history (built in memory, inserted chronologically) ------------------
    interface E {
      t: number;
      site: SiteRec;
      gate: number;
      type: 'ENTRY' | 'EXIT';
      st: string;
      sid: number;
      cat: string;
      method: string;
      op: number;
      visitId?: number;
      passId?: number;
      credentialId?: number | null;
      contractorId?: number;
      vehicleId?: number;
      deliveryId?: number;
      tempId?: number;
      driver?: string;
      purpose?: string;
    }
    type Base = Omit<E, 't' | 'type' | 'gate' | 'op'>;
    const events: E[] = [];
    const cutoff = nowMs - MIN;
    /** One stay inside: entry at `from`, exit at `to` (null: still inside). Only what has happened by now is recorded. */
    const stay = (base: Base, gates: number[], from: number, to: number | null) => {
      if (from >= cutoff) return;
      const gIn = pick(gates);
      events.push({ ...base, t: from, type: 'ENTRY', gate: gIn, op: opAt(base.site, gIn) });
      if (to !== null && to < cutoff) {
        const gOut = pick(gates);
        events.push({ ...base, t: to, type: 'EXIT', gate: gOut, op: opAt(base.site, gOut) });
      }
    };
    const days = Array.from({ length: 8 }, (_, i) => addDays(today, i - 7)); // the past week and today
    const minutes = (a: string, b: string) => (atHm(today, b) - atHm(today, a)) / MIN;
    const footGates = (s: SiteRec) => s.gates.filter((g) => g.type === 'MAIN' || g.type === 'PEDESTRIAN').map((g) => g.id);
    // Residents are home overnight: they go out and come back, so their stays run from return to departure.
    const homeStays = (base: Base, gates: number[], pOut: number, out: [number, number], back: [number, number]) => {
      let from = atLocal(addDays(today, -8), between(19, 21), between(0, 59));
      for (const date of days) {
        if (!chance(pOut)) continue;
        const short = chance(0.15);
        const leave = short ? atLocal(date, between(15, 16), between(0, 59)) : atLocal(date, between(out[0], out[1]), between(0, 59));
        const ret = short ? leave + between(60, 180) * MIN : atLocal(date, between(back[0], back[1]), between(0, 59));
        stay(base, gates, from, leave);
        from = ret;
      }
      stay(base, gates, from, null);
    };
    for (const p of people) {
      if (!p.active || p.accessExpired || !p.cardId) continue;
      const base: Base = { site: p.site, st: 'PERSONNEL', sid: p.id, cat: 'PERSONNEL', method: 'MOCK_READER', credentialId: p.cardId };
      const gates = footGates(p.site);
      if (p.type === 'RESIDENT') {
        homeStays(base, gates, p.relationship === 'Family member' ? 0.5 : 0.7, [7, 10], [17, 21]);
        continue;
      }
      for (const date of days) {
        const wd = weekdayOf(date);
        if (p.type === 'EMPLOYEE') {
          const works = p.shop ? chance(0.9) : chance(wd < 5 ? 0.92 : wd === 5 ? 0.12 : 0.04);
          if (!works) continue;
          const inT = p.shop ? atLocal(date, 9, between(30, 59)) : atLocal(date, 8, 30) + between(0, 90) * MIN;
          const outT = p.shop ? atLocal(date, 20, 30) + between(0, 60) * MIN : atLocal(date, 17, 30) + between(0, 120) * MIN;
          stay(base, gates, inT, outT);
        } else if (chance(0.85)) {
          if (p.nightShift) {
            const inT = atLocal(date, 19, 30) + between(0, 60) * MIN;
            stay(base, gates, inT, atLocal(addDays(date, 1), 7, 30) + between(0, 60) * MIN);
          } else {
            stay(base, gates, atLocal(date, 6, 45) + between(0, 75) * MIN, atLocal(date, 16, 0) + between(0, 120) * MIN);
          }
        }
      }
    }
    for (const v of ownVehicles) {
      const base: Base = { site: v.site, st: 'VEHICLE', sid: v.id, cat: 'VEHICLE', method: 'PLATE', vehicleId: v.id, driver: v.resident ? 'Resident' : 'Employee' };
      const gates = [vehicleGate(v.site)];
      if (v.resident) {
        homeStays(base, gates, 0.55, [8, 10], [18, 21]);
        continue;
      }
      for (const date of days) {
        const wd = weekdayOf(date);
        if (!(v.shop ? chance(0.85) : chance(wd < 5 ? 0.85 : 0.08))) continue;
        stay(base, gates, atLocal(date, 8, 45) + between(0, 75) * MIN, atLocal(date, 17, 45) + between(0, 120) * MIN);
      }
    }
    for (const k of staffList) {
      if (!k.ok) continue;
      const base: Base = { site: k.site, st: 'CONTRACTOR', sid: k.id, cat: k.category, method: 'QR', contractorId: k.id };
      const gates = [k.category === 'SERVICE' && !k.help ? mainGate(k.site) : serviceGate(k.site)];
      const span = minutes(k.windowStart, k.windowEnd);
      for (const date of days) {
        if (k.days[weekdayOf(date)] !== '1' || !chance(k.help ? 0.9 : 0.45)) continue;
        const start = k.windowStart === '00:00' ? atLocal(date, 10, 0) : atHm(date, k.windowStart);
        const inT = start + between(0, 30) * MIN;
        const length = k.help ? (span > 300 ? between(480, Math.max(480, span - 45)) : between(120, Math.max(120, span - 40))) : between(60, 240);
        stay(base, gates, inT, Math.min(inT + length * MIN, start + (span - 5) * MIN));
      }
    }
    // Interior works crew's goods vehicle inside today.
    if (nowMs - 3 * H < cutoff)
      events.push({ t: nowMs - 3 * H, site: GMR, gate: vehicleGate(GMR), type: 'ENTRY', st: 'VEHICLE', sid: contractorVan, cat: 'VEHICLE', method: 'PLATE', op: users['gm.guard2'], vehicleId: contractorVan, driver: 'Contractor driver', purpose: `Interior materials for ${interiorsGmr.code}` });

    // ---- Visitors & visits ---------------------------------------------------------------
    const insVisitor = db.prepare('INSERT INTO visitors (organization_id, full_name, company, phone, email, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, ?)');
    const visitorIds: number[] = [];
    for (let i = 0; i < 60; i++) {
      visitorIds.push(Number(insVisitor.run(org, uniqueName(), chance(0.3) ? pick(VISITOR_COMPANIES) : null, longAgo, longAgo).lastInsertRowid));
      bump('visitors');
    }
    const insVisit = db.prepare(
      `INSERT INTO visits (organization_id, reference, location_id, visitor_id, source, host_user_id, host_department, approving_officer_id, purpose, destination,
         visit_date, expected_arrival, expected_departure, vehicle_id, notes, status, requires_security_check, security_checked_by, security_checked_at,
         security_check_note, host_acknowledged_by, host_acknowledged_at, arrived_at, arrived_gate_id, entered_at, exited_at, cancelled_reason, created_by,
         host_unit_id, approval_method, intercom_confirmed_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insHist = db.prepare('INSERT INTO visit_status_history (visit_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const insApproval = db.prepare('INSERT INTO visit_approvals (visit_id, decision, reason, reviewer_user_id, created_at) VALUES (?, ?, ?, ?, ?)');
    const insPass = db.prepare(
      `INSERT INTO visit_passes (visit_id, pass_number, token_nonce, status, single_use, valid_from, valid_until, issued_by, issued_at, revoked_at, revoked_by, revoked_reason, entry_used_at, exit_used_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let vi = 0;
    const nextVisitor = () => visitorIds[vi++ % visitorIds.length];
    interface VisitSpec {
      unit: UnitRec;
      status: string;
      arrival: number;
      departure: number;
      /** How the visit was (or will be) approved; null while awaiting a decision. */
      method: ApprovalMethod | null;
      walkIn?: boolean;
      enteredAt?: number;
      exitedAt?: number;
      pass?: 'ACTIVE' | 'USED' | 'REVOKED' | 'EXPIRED' | null;
      decision?: 'APPROVED' | 'REJECTED';
      reason?: string;
      securityCheck?: 'PENDING' | 'DONE';
      vehicle?: boolean;
    }
    const visitIdsByKey: Record<string, number> = {};
    const purposeFor = (u: UnitRec) => pick(u.unitType === 'OFFICE' ? OFFICE_PURPOSES : u.unitType === 'SHOP' ? SHOP_PURPOSES : RESIDENT_PURPOSES);
    const destinationFor = (u: UnitRec) =>
      u.unitType === 'FLAT' ? `Flat ${u.code}, ${u.block}` : u.unitType === 'VILLA' ? `Villa ${u.code}` : u.unitType === 'OFFICE' ? `Office ${u.code}, ${u.block}` : `Shop ${u.code}`;
    const intercomContact = (u: UnitRec) => {
      const adult = u.people.find((p) => p.relationship !== 'Family member' || p.cardId);
      return `${adult?.name ?? u.occupant ?? 'Occupant'} (${u.code})`;
    };
    const addVisit = (s: VisitSpec, key?: string) => {
      const site = s.unit.site;
      const reference = ref('VR');
      const host = hostOrManager(s.unit);
      const guard = guardOf[site.id];
      const walkIn = s.walkIn ?? s.method === 'INTERCOM';
      const approver = s.method === 'INTERCOM' ? guard : s.method === 'STAFF' ? managerOf[site.id] : host;
      const createdBy = walkIn ? guard : s.method === 'AUTO_HOST_INVITE' ? host : managerOf[site.id];
      const created = walkIn ? s.arrival - 5 * MIN : Math.min(s.arrival - 86_400_000, nowMs - H);
      const visitorId = nextVisitor();
      let vehicleId: number | null = null;
      if (s.vehicle) {
        const taxi = chance(0.4);
        vehicleId = addVehicle({ category: taxi ? 'TAXI' : 'CAR', make: taxi ? 'Sedan' : pick(CAR_BODIES), colour: pick(['White', 'Silver', 'Yellow']), ownerType: 'VISITOR', visitorId, site, status: 'PENDING' });
      }
      const visitDate = localDate(new Date(s.arrival), tz);
      const arrivedAt = walkIn ? s.arrival : (s.enteredAt ?? (['ARRIVED', 'HOST_NOTIFIED', 'WAITING'].includes(s.status) ? nowMs - between(5, 25) * MIN : null));
      const intercomBy = s.method === 'INTERCOM' && s.decision ? intercomContact(s.unit) : null;
      const id = Number(
        insVisit.run(
          org, reference, site.id, visitorId, walkIn ? 'WALK_IN' : 'PRE_REGISTERED', host, s.unit.code, approver, purposeFor(s.unit), destinationFor(s.unit), visitDate,
          iso(s.arrival), iso(s.departure), vehicleId, null, s.status, s.securityCheck ? 1 : 0,
          s.securityCheck === 'DONE' ? managerOf[site.id] : null, s.securityCheck === 'DONE' ? iso(created + H) : null, s.securityCheck === 'DONE' ? 'ID checked at reception (synthetic)' : null,
          s.status === 'WAITING' ? host : null, s.status === 'WAITING' ? iso(nowMs - 4 * MIN) : null,
          arrivedAt ? iso(arrivedAt) : null, arrivedAt ? mainGate(site) : null,
          s.enteredAt ? iso(s.enteredAt) : null, s.exitedAt ? iso(s.exitedAt) : null,
          s.status === 'CANCELLED' ? s.reason ?? 'Plans changed (synthetic)' : null, createdBy,
          s.unit.id, s.decision === 'APPROVED' || s.status === 'CANCELLED' ? s.method : null, intercomBy, iso(created), iso(created),
        ).lastInsertRowid,
      );
      insHist.run(id, null, walkIn ? 'ARRIVED' : 'EXPECTED', walkIn ? `Walk-in registered at ${site.gates.find((g) => g.id === mainGate(site))!.name} for ${s.unit.code}` : 'Visit registered', createdBy, iso(created));
      let lastStatus = walkIn ? 'ARRIVED' : 'EXPECTED';
      if (walkIn && s.status !== 'ARRIVED') {
        insHist.run(id, 'ARRIVED', 'HOST_NOTIFIED', s.unit.hosts.length ? 'Unit hosts notified in-app' : 'Unit has no app account; awaiting intercom confirmation', null, iso(created + MIN));
        lastStatus = 'HOST_NOTIFIED';
      }
      if (s.decision) {
        const decidedAt = iso(s.method === 'AUTO_HOST_INVITE' ? created : walkIn ? created + 3 * MIN : created + 30 * MIN);
        const why =
          s.decision === 'REJECTED'
            ? `Declined: ${s.reason ?? 'Not expected by the household (synthetic)'}`
            : s.method === 'AUTO_HOST_INVITE'
              ? 'Approved automatically: host invite for own unit'
              : s.method === 'INTERCOM'
                ? `Approved after intercom confirmation with ${intercomBy}`
                : s.method === 'STAFF'
                  ? 'Approved by the site office'
                  : 'Approved by host';
        insApproval.run(id, s.decision, s.decision === 'REJECTED' ? s.reason ?? 'Not expected by the household (synthetic)' : null, approver, decidedAt);
        insHist.run(id, lastStatus, s.decision, why, approver, decidedAt);
        writeAudit(
          db,
          { ...systemActor(db, org), userId: approver, username: 'seed', role: s.method === 'INTERCOM' ? 'GUARD' : s.method === 'STAFF' ? 'LOCATION_ADMIN' : 'HOST' },
          {
            action: s.decision === 'APPROVED' ? 'visit.approve' : 'visit.reject',
            entityType: 'visit',
            entityId: id,
            entityRef: reference,
            locationId: site.id,
            metadata: { method: s.method },
            createdAt: decidedAt,
          },
        );
      }
      let passId: number | undefined;
      if (s.pass) {
        const issued = iso(s.method === 'AUTO_HOST_INVITE' ? created : walkIn ? created + 3 * MIN : created + 30 * MIN);
        passId = Number(
          insPass.run(id, reference.replace('VR-', 'VP-'), newNonce(), s.pass, iso(s.arrival - H), iso(s.departure + H), approver, issued,
            s.pass === 'REVOKED' ? iso(nowMs - 2 * H) : null, s.pass === 'REVOKED' ? host : null, s.pass === 'REVOKED' ? 'Visit cancelled' : null,
            s.enteredAt ? iso(s.enteredAt) : null, s.exitedAt ? iso(s.exitedAt) : null).lastInsertRowid,
        );
        insHist.run(id, 'APPROVED', 'APPROVED', `Digital pass ${reference.replace('VR-', 'VP-')} issued`, approver, issued);
      }
      const gate = mainGate(site);
      if (s.enteredAt) {
        events.push({ t: s.enteredAt, site, gate, type: 'ENTRY', st: 'VISITOR', sid: id, cat: 'VISITOR', method: 'QR', op: guardOf[site.id], visitId: id, passId });
        insHist.run(id, 'APPROVED', 'INSIDE', 'Entry recorded', guardOf[site.id], iso(s.enteredAt));
      }
      if (s.exitedAt) {
        events.push({ t: s.exitedAt, site, gate, type: 'EXIT', st: 'VISITOR', sid: id, cat: 'VISITOR', method: 'QR', op: guardOf[site.id], visitId: id, passId });
        insHist.run(id, 'INSIDE', 'EXITED', 'Exit recorded', guardOf[site.id], iso(s.exitedAt));
      }
      if (s.status === 'OVERDUE') insHist.run(id, 'INSIDE', 'OVERDUE', 'Inside beyond expected departure', null, iso(s.departure + 31 * MIN));
      if (s.status === 'CANCELLED') insHist.run(id, s.pass ? 'APPROVED' : 'EXPECTED', 'CANCELLED', `Cancelled: ${s.reason ?? 'Plans changed (synthetic)'}`, host, iso(nowMs - 2 * H));
      if (s.status === 'EXPIRED') insHist.run(id, s.decision ? 'APPROVED' : 'EXPECTED', 'EXPIRED', 'Validity window passed without a recorded entry', null, iso(s.departure + 3_700_000));
      if (s.status === 'HOST_NOTIFIED' && !walkIn) insHist.run(id, 'ARRIVED', 'HOST_NOTIFIED', 'Unit hosts notified in-app', null, iso(nowMs - 10 * MIN));
      if (s.status === 'WAITING') insHist.run(id, 'HOST_NOTIFIED', 'WAITING', 'Host has seen the request', host, iso(nowMs - 4 * MIN));
      if (key) visitIdsByKey[key] = id;
      bump('visits');
      return id;
    };
    const occupiedAt = (site: SiteRec) => units.filter((u) => u.site === site && u.occupied);
    const featuredAt = (site: SiteRec) => units.filter((u) => u.site === site && u.hosts.length);
    /** A unit for a visit: units with host accounts get a share; other units are reached by intercom or the site office. */
    const visitUnit = (site: SiteRec) => {
      const f = featuredAt(site);
      return f.length && chance(0.3) ? pick(f) : pick(occupiedAt(site));
    };
    const methodFor = (u: UnitRec): ApprovalMethod => (u.hosts.length ? (chance(0.65) ? 'AUTO_HOST_INVITE' : 'HOST') : chance(0.55) ? 'INTERCOM' : 'STAFF');
    const perDay: Record<number, [number, number]> = { [GMR.id]: [4, 7], [LVV.id]: [2, 4], [OBP.id]: [3, 6], [PPZ.id]: [2, 4] };
    // History: completed, declined and expired visits over the past week.
    for (const date of days.slice(0, 7)) {
      for (const site of operational) {
        const commercial = site.siteType === 'COMMERCIAL';
        const n = between(...perDay[site.id]);
        for (let i = 0; i < n; i++) {
          const unit = visitUnit(site);
          const arr = commercial ? atLocal(date, between(9, 16), pick([0, 15, 30, 45])) : atLocal(date, between(10, 19), pick([0, 15, 30, 45]));
          const dep = arr + between(1, 3) * H;
          const method = methodFor(unit);
          // Walk-ins are approved at the gate: by intercom, or by a host of the unit in the app.
          const walkIn = method === 'INTERCOM' || (method === 'HOST' && chance(0.5));
          const ent = walkIn ? arr + between(4, 10) * MIN : arr + between(-20, 20) * MIN;
          addVisit({ unit, status: 'EXITED', arrival: arr, departure: dep, enteredAt: ent, exitedAt: Math.max(ent + 20 * MIN, dep + between(-30, 40) * MIN), pass: 'USED', decision: 'APPROVED', method, walkIn, vehicle: chance(0.2) });
        }
        if (chance(0.35)) {
          const unit = visitUnit(site);
          addVisit({ unit, status: 'REJECTED', arrival: atLocal(date, 11, 0), departure: atLocal(date, 12, 0), decision: 'REJECTED', method: unit.hosts.length ? 'HOST' : 'INTERCOM', walkIn: true });
        }
        if (chance(0.25)) addVisit({ unit: visitUnit(site), status: 'EXPIRED', arrival: atLocal(date, 10, 0), departure: atLocal(date, 11, 30), decision: 'APPROVED', method: 'STAFF', pass: 'EXPIRED' });
      }
    }
    // Today and upcoming — enough to demonstrate every workflow at each site.
    for (const site of operational) {
      const k = site.code;
      const hosted = featuredAt(site);
      const fu = hosted[0] ?? pick(occupiedAt(site));
      const other = () => pick(occupiedAt(site).filter((u) => !u.hosts.length));
      const hostMethod: ApprovalMethod = fu.hosts.length ? 'AUTO_HOST_INVITE' : 'STAFF';
      addVisit({ unit: fu, status: 'APPROVED', arrival: nowMs - 20 * MIN, departure: nowMs + 3 * H, pass: 'ACTIVE', decision: 'APPROVED', method: hostMethod, vehicle: site === GMR }, `${k}:approved1`);
      addVisit({ unit: other(), status: 'APPROVED', arrival: nowMs + 30 * MIN, departure: nowMs + 4 * H, pass: 'ACTIVE', decision: 'APPROVED', method: 'STAFF' }, `${k}:approved2`);
      addVisit({ unit: other(), status: 'INSIDE', arrival: nowMs - 2 * H, departure: nowMs + 2 * H, enteredAt: nowMs - 110 * MIN, pass: 'ACTIVE', decision: 'APPROVED', method: 'INTERCOM' }, `${k}:inside1`);
      addVisit({ unit: fu, status: 'INSIDE', arrival: nowMs - 3 * H, departure: nowMs + H, enteredAt: nowMs - 170 * MIN, pass: 'ACTIVE', decision: 'APPROVED', method: hostMethod }, `${k}:inside2`);
      addVisit({ unit: other(), status: 'OVERDUE', arrival: nowMs - 5 * H, departure: nowMs - 70 * MIN, enteredAt: nowMs - 290 * MIN, pass: 'ACTIVE', decision: 'APPROVED', method: 'STAFF' }, `${k}:overdue`);
      addVisit({ unit: fu, status: 'CANCELLED', arrival: nowMs + 2 * H, departure: nowMs + 4 * H, pass: 'REVOKED', decision: 'APPROVED', method: hostMethod, reason: 'Guest unable to come (synthetic)' }, `${k}:cancelled`);
      addVisit({ unit: fu, status: 'APPROVED', arrival: nowMs + 6 * H, departure: nowMs + 8 * H, pass: 'ACTIVE', decision: 'APPROVED', method: hostMethod }, `${k}:later`);
      addVisit({ unit: other(), status: 'EXPIRED', arrival: nowMs - 30 * H, departure: nowMs - 27 * H, pass: 'EXPIRED', decision: 'APPROVED', method: 'STAFF' }, `${k}:expired`);
      // Awaiting a decision: registered by the site office or at the gate for a unit with host accounts…
      if (hosted.length) {
        const second = hosted[1] ?? fu;
        addVisit({ unit: fu, status: 'EXPECTED', arrival: nowMs + 60 * MIN, departure: nowMs + 3 * H, method: null }, `${k}:expected`);
        addVisit({ unit: fu, status: 'EXPECTED', arrival: atLocal(addDays(today, 1), 10, 0), departure: atLocal(addDays(today, 1), 12, 0), method: null }, `${k}:tomorrow`);
        addVisit({ unit: fu, status: 'HOST_NOTIFIED', walkIn: true, arrival: nowMs - 15 * MIN, departure: nowMs + 2 * H, method: null }, `${k}:walkin`);
        addVisit({ unit: second, status: 'WAITING', walkIn: true, arrival: nowMs - 30 * MIN, departure: nowMs + 2 * H, method: null }, `${k}:waiting`);
      }
      // …and a walk-in for a unit without an app account, waiting for intercom confirmation.
      addVisit({ unit: other(), status: 'HOST_NOTIFIED', walkIn: true, arrival: nowMs - 8 * MIN, departure: nowMs + 90 * MIN, method: null }, `${k}:intercom`);
      if (site.siteType !== 'RESIDENTIAL') {
        addVisit({ unit: fu, status: 'APPROVED', arrival: nowMs + 45 * MIN, departure: nowMs + 3 * H, decision: 'APPROVED', method: 'STAFF', securityCheck: 'PENDING' }, `${k}:idcheck`);
      }
    }

    // ---- Temporary passes ------------------------------------------------------------------
    const insTA = db.prepare(
      `INSERT INTO temporary_access (organization_id, reference, location_id, holder_type, personnel_id, contractor_id, holder_name, holder_organization, holder_phone,
         reason, sponsoring_department, valid_from, valid_until, access_nonce, status, revoked_reason, revoked_by, revoked_at, issued_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addPass = (o: {
      site: SiteRec;
      holder: string;
      org?: string | null;
      reason: string;
      sponsor: string;
      from: number;
      until: number;
      revoked?: string;
      enteredAt?: number;
      personnel?: PersonRec;
    }) => {
      const issuedAt = iso(Math.min(o.from, nowMs));
      const id = Number(
        insTA.run(
          org, ref('TA'), o.site.id, o.personnel ? 'PERSONNEL' : 'INDIVIDUAL', o.personnel?.id ?? null, null, o.holder, o.org ?? null, o.reason, o.sponsor,
          iso(o.from), iso(o.until), newNonce(), o.revoked ? 'REVOKED' : 'ACTIVE', o.revoked ?? null, o.revoked ? managerOf[o.site.id] : null,
          o.revoked ? iso(nowMs - 86_400_000) : null, managerOf[o.site.id], issuedAt, o.revoked ? iso(nowMs - 86_400_000) : issuedAt,
        ).lastInsertRowid,
      );
      if (o.enteredAt && o.enteredAt < cutoff) {
        events.push(
          o.personnel
            ? { t: o.enteredAt, site: o.site, gate: mainGate(o.site), type: 'ENTRY', st: 'PERSONNEL', sid: o.personnel.id, cat: 'TEMPORARY', method: 'QR', op: guardOf[o.site.id], tempId: id }
            : { t: o.enteredAt, site: o.site, gate: mainGate(o.site), type: 'ENTRY', st: 'TEMPORARY', sid: id, cat: 'TEMPORARY', method: 'QR', op: guardOf[o.site.id], tempId: id },
        );
      }
      bump('temporaryPasses');
      return id;
    };
    const D = 86_400_000;
    const startOfToday = atLocal(today, 7, 0);
    addPass({ site: GMR, holder: uniqueName(), org: 'ShiftEasy Packers & Movers (Demo)', reason: 'Packers and movers — moving in to B-1103', sponsor: 'B-1103', from: startOfToday, until: startOfToday + 2 * D, enteredAt: nowMs - 100 * MIN });
    addPass({ site: GMR, holder: 'Rakesh Mehta', reason: 'Long-stay guest of A-1204 (parents visiting)', sponsor: 'A-1204', from: nowMs - 3 * D, until: nowMs + 18 * D, enteredAt: nowMs - 2 * D - 3 * H });
    addPass({ site: GMR, holder: uniqueName(), org: 'UrbanNest Interiors (Demo)', reason: `Interior works crew for ${interiorsGmr.code}`, sponsor: interiorsGmr.code, from: nowMs - 6 * D, until: nowMs + 9 * D, revoked: 'Work paused by the owner (synthetic)' });
    addPass({ site: GMR, holder: uniqueName(), org: 'UrbanNest Interiors (Demo)', reason: `Carpenter for ${interiorsGmr.code}`, sponsor: interiorsGmr.code, from: nowMs + D, until: nowMs + 4 * D });
    addPass({ site: LVV, holder: uniqueName('Pillai'), reason: 'Long-stay guest of V-12', sponsor: 'V-12', from: nowMs - D, until: nowMs + 20 * D, enteredAt: nowMs - 20 * H });
    addPass({ site: LVV, holder: uniqueName(), org: 'ShiftEasy Packers & Movers (Demo)', reason: 'Packers and movers — moving out of T1-402', sponsor: 'T1-402', from: nowMs - 5 * D, until: nowMs - D });
    addPass({ site: OBP, holder: uniqueName(), org: 'Fitwell Office Interiors (Demo)', reason: 'Office fit-out works in Building 1', sponsor: 'Site office', from: nowMs - 2 * D, until: nowMs + 12 * D, enteredAt: nowMs - 150 * MIN });
    addPass({ site: OBP, holder: uniqueName(), org: 'Bluewave Consulting (Demo)', reason: 'External auditor working at B2-305 for two weeks', sponsor: 'B2-305', from: nowMs - D, until: nowMs + 13 * D });
    addPass({ site: PPZ, holder: uniqueName(), org: 'Fitwell Office Interiors (Demo)', reason: 'Shop fit-out at S-09', sponsor: 'S-09', from: nowMs - 4 * D, until: nowMs + 3 * D, enteredAt: nowMs - 90 * MIN });
    // A site staff member covering a shift at the sibling site, admitted on a temporary pass.
    // Someone recorded outside with no movement in the last day, so the pass entry stays consistent with presence.
    const lastEvent = new Map<number, E>();
    for (const e of events) if (e.st === 'PERSONNEL' && (lastEvent.get(e.sid)?.t ?? -1) < e.t) lastEvent.set(e.sid, e);
    const cover = people.find((p) => {
      const last = lastEvent.get(p.id);
      return p.site === GMR && p.type === 'SITE_STAFF' && p.active && p.cardId && !p.featured && (!last || (last.type === 'EXIT' && last.t < nowMs - D));
    });
    if (cover) addPass({ site: LVV, holder: cover.name, org: GMR.name, reason: 'Covering a housekeeping shift at Lakeview Villas', sponsor: 'Site office', from: nowMs - 2 * D, until: nowMs + 5 * D, personnel: cover, enteredAt: nowMs - 150 * MIN });

    // ---- Deliveries --------------------------------------------------------------------------
    const insDelivery = db.prepare(
      `INSERT INTO deliveries (organization_id, reference, location_id, gate_id, category, company, courier_name, courier_phone, vehicle_id, recipient_user_id,
         recipient_name, recipient_department, sponsor_user_id, description, item_count, status, requires_authorization, expected_at, arrived_at, authorized_by,
         authorized_at, authorization_note, received_by_user_id, received_by_name, received_at, receipt_note, departed_at, departed_gate_id, status_reason,
         recipient_unit_id, held_at_gate, collected_at, collected_by_user_id, collected_by_name, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insDHist = db.prepare('INSERT INTO delivery_status_history (delivery_id, from_status, to_status, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const COURIERS: Record<string, { company: string[]; desc: string[] }> = {
      PARCEL: { company: ['ParcelGo (Demo)', 'SwiftShip (Demo)'], desc: ['Small parcel', 'Two boxes', 'Online order parcel'] },
      FOOD: { company: ['FoodDash (Demo)'], desc: ['Food order', 'Lunch order', 'Dinner order'] },
      GROCERY: { company: ['QuickBasket (Demo)'], desc: ['Grocery bags', 'Fruit and vegetables'] },
      DOCUMENTS: { company: ['SwiftShip (Demo)', 'ParcelGo (Demo)'], desc: ['Documents envelope', 'Bank documents'] },
      LARGE_ITEM: { company: ['HomeHaul Furniture Delivery (Demo)'], desc: ['Bookshelf (flat-packed)', 'Washing machine'] },
    };
    const CATEGORY_WEIGHTS = [
      { code: 'PARCEL', weight: 45 },
      { code: 'FOOD', weight: 25 },
      { code: 'GROCERY', weight: 15 },
      { code: 'DOCUMENTS', weight: 10 },
      { code: 'LARGE_ITEM', weight: 5 },
    ];
    interface DeliveryOpts {
      authorizedAt?: number;
      receivedAt?: number;
      departedAt?: number;
      reason?: string;
      vehicle?: boolean;
      enteredAt?: number;
      held?: boolean;
      collectedAt?: number;
      expectedByHost?: boolean;
      category?: string;
    }
    const addDelivery = (unit: UnitRec, status: string, arrivedAt: number | null, o: DeliveryOpts = {}) => {
      const site = unit.site;
      const category = o.category ?? weighted(CATEGORY_WEIGHTS).code;
      const c = COURIERS[category];
      const company = pick(c.company);
      const reference = ref('DL');
      const host = unit.hosts[0] ?? null;
      const decider = host ?? managerOf[site.id];
      const guard = guardOf[site.id];
      const gate = serviceGate(site);
      const recipientName = unit.people.find((p) => p.cardId)?.name ?? unit.occupant;
      const resident = unit.people.find((p) => p.active)?.name ?? unit.occupant ?? 'Occupant';
      const vehicleId = o.vehicle ? addVehicle({ category: 'DELIVERY_VEHICLE', make: 'Cargo three-wheeler', colour: 'White', ownerType: 'DELIVERY', ownerName: company, site, status: 'PENDING' }) : null;
      const created = arrivedAt ?? nowMs - H;
      const authNote = host ? 'Allowed in by the unit' : 'Allowed in after the site office confirmed with the unit (synthetic)';
      const id = Number(
        insDelivery.run(
          org, reference, site.id, gate, category, company, uniqueName(), vehicleId, host, recipientName, unit.code, pick(c.desc), category === 'LARGE_ITEM' ? 1 : between(1, 3),
          status, o.expectedByHost ? 0 : 1, status === 'EXPECTED' ? iso(nowMs + 2 * H) : null, arrivedAt ? iso(arrivedAt) : null,
          o.authorizedAt ? decider : null, o.authorizedAt ? iso(o.authorizedAt) : null, o.authorizedAt ? (o.held ? 'Leave at the gate' : authNote) : null,
          o.receivedAt ? (o.held ? guard : host) : null, o.receivedAt ? (o.held ? 'Held at the gate' : resident) : null, o.receivedAt ? iso(o.receivedAt) : null,
          o.receivedAt ? (o.held ? 'Left at the gate at the resident’s request' : 'Received in good order') : null,
          o.departedAt ? iso(o.departedAt) : null, o.departedAt ? gate : null, o.reason ?? null,
          unit.id, o.held ? 1 : 0, o.collectedAt ? iso(o.collectedAt) : null, o.collectedAt ? host : null, o.collectedAt ? resident : null,
          o.expectedByHost && host ? host : guard, iso(created), iso(created),
        ).lastInsertRowid,
      );
      insDHist.run(id, null, 'EXPECTED', o.expectedByHost ? 'Expected delivery registered by the unit' : 'Delivery registered', o.expectedByHost && host ? host : guard, iso(created));
      if (arrivedAt) {
        insDHist.run(id, 'EXPECTED', 'ARRIVED', 'Arrival recorded at the gate', guard, iso(arrivedAt));
        insDHist.run(id, 'ARRIVED', 'AWAITING_AUTHORIZATION', 'Awaiting a decision from the unit', guard, iso(arrivedAt));
      }
      if (o.authorizedAt) insDHist.run(id, 'AWAITING_AUTHORIZATION', 'AUTHORIZED', o.held ? 'Leave at the gate (requested by the unit)' : authNote, decider, iso(o.authorizedAt));
      if (o.receivedAt) insDHist.run(id, 'AUTHORIZED', 'RECEIVED', o.held ? 'Parcel held at the gate' : 'Receipt confirmed', o.held ? guard : host, iso(o.receivedAt));
      if (o.departedAt && status === 'DEPARTED') insDHist.run(id, 'RECEIVED', 'DEPARTED', 'Courier departed', guard, iso(o.departedAt));
      if (['REJECTED', 'RETURNED', 'CANCELLED'].includes(status)) {
        insDHist.run(id, status === 'CANCELLED' ? 'EXPECTED' : o.authorizedAt ? 'AUTHORIZED' : 'AWAITING_AUTHORIZATION', status, o.reason ?? null, decider, iso((arrivedAt ?? nowMs) + 20 * MIN));
      }
      if (o.enteredAt && o.enteredAt < cutoff) {
        events.push({ t: o.enteredAt, site, gate, type: 'ENTRY', st: 'DELIVERY', sid: id, cat: 'DELIVERY', method: 'REFERENCE', op: guard, deliveryId: id });
        if (o.departedAt && o.departedAt < cutoff) events.push({ t: o.departedAt, site, gate, type: 'EXIT', st: 'DELIVERY', sid: id, cat: 'DELIVERY', method: 'REFERENCE', op: guard, deliveryId: id });
      }
      bump('deliveries');
      return id;
    };
    const deliveryUnits = (site: SiteRec) => occupiedAt(site);
    const perDayDeliveries: Record<number, number> = { [GMR.id]: 9, [LVV.id]: 4, [OBP.id]: 5, [PPZ.id]: 4 };
    for (const date of days.slice(1, 7)) {
      for (const site of operational) {
        for (let i = 0; i < perDayDeliveries[site.id]; i++) {
          const unit = chance(0.15) && featuredAt(site).length ? pick(featuredAt(site)) : pick(deliveryUnits(site));
          const arr = atLocal(date, between(9, 20), between(0, 59));
          const roll = rand();
          if (roll < 0.6) {
            const entered = arr + between(3, 10) * MIN;
            addDelivery(unit, 'DEPARTED', arr, { authorizedAt: arr + 2 * MIN, receivedAt: entered + between(3, 8) * MIN, departedAt: entered + between(10, 18) * MIN, enteredAt: entered });
          } else if (roll < 0.85) {
            const leftAt = arr + between(3, 6) * MIN;
            addDelivery(unit, 'DEPARTED', arr, { authorizedAt: arr + 2 * MIN, receivedAt: leftAt, departedAt: leftAt, held: true, collectedAt: chance(0.9) ? arr + between(1, 6) * H : undefined });
          } else if (roll < 0.93) {
            addDelivery(unit, 'REJECTED', arr, { reason: 'Not ordered by the household (synthetic)', departedAt: arr + 15 * MIN });
          } else {
            addDelivery(unit, 'RETURNED', arr, { authorizedAt: arr + 3 * MIN, reason: 'Nobody at home to receive it (synthetic)', departedAt: arr + 25 * MIN });
          }
        }
      }
    }
    for (const site of operational) {
      const fu = featuredAt(site)[0] ?? pick(deliveryUnits(site));
      const any = () => pick(deliveryUnits(site));
      addDelivery(fu, 'AWAITING_AUTHORIZATION', nowMs - 6 * MIN, { vehicle: site === GMR });
      addDelivery(any(), 'AWAITING_AUTHORIZATION', nowMs - 12 * MIN);
      addDelivery(any(), 'AUTHORIZED', nowMs - 5 * H, { authorizedAt: nowMs - 5 * H + 10 * MIN });
      addDelivery(any(), 'AUTHORIZED', nowMs - 40 * MIN, { authorizedAt: nowMs - 30 * MIN, enteredAt: nowMs - 28 * MIN });
      addDelivery(any(), 'RECEIVED', nowMs - 90 * MIN, { authorizedAt: nowMs - 85 * MIN, receivedAt: nowMs - 60 * MIN });
      addDelivery(fu, 'DEPARTED', nowMs - 3 * H, { authorizedAt: nowMs - 3 * H + 2 * MIN, receivedAt: nowMs - 3 * H + 5 * MIN, departedAt: nowMs - 3 * H + 5 * MIN, held: true, category: 'PARCEL' });
      addDelivery(fu, 'EXPECTED', null, { expectedByHost: !!fu.hosts.length, category: 'GROCERY' });
      if (site === GMR) {
        addDelivery(any(), 'REJECTED', nowMs - 26 * H, { reason: 'Not ordered by the household (synthetic)', departedAt: nowMs - 25.5 * H });
        addDelivery(any(), 'RETURNED', nowMs - 50 * H, { authorizedAt: nowMs - 49.8 * H, reason: 'Wrong address on the parcel (synthetic)', departedAt: nowMs - 49.5 * H });
        addDelivery(any(), 'CANCELLED', null, { reason: 'Order cancelled by the sender (synthetic)' });
      }
    }

    // ---- Insert movement events chronologically ----------------------------------------
    events.sort((x, y) => x.t - y.t);
    const insEvent = db.prepare(
      `INSERT INTO movement_events (organization_id, reference, location_id, gate_id, event_type, subject_type, subject_id, category, visit_id, pass_id, credential_id,
         temporary_access_id, contractor_id, delivery_id, vehicle_id, driver_reference, purpose, verification_method, outcome, operator_user_id, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDED', ?, ?)`,
    );
    for (const e of events) {
      insEvent.run(org, ref('EV'), e.site.id, e.gate, e.type, e.st, e.sid, e.cat, e.visitId ?? null, e.passId ?? null, e.credentialId ?? null, e.tempId ?? null, e.contractorId ?? null, e.deliveryId ?? null, e.vehicleId ?? null, e.driver ?? null, e.purpose ?? null, e.method, e.op, iso(e.t));
    }
    bump('events', events.length);
    db.prepare(
      `INSERT INTO presence (subject_type, subject_id, organization_id, state, category, location_id, gate_id, last_event_id, since, updated_at)
       SELECT e.subject_type, e.subject_id, e.organization_id, CASE e.event_type WHEN 'ENTRY' THEN 'INSIDE' ELSE 'OUTSIDE' END,
              CASE e.subject_type WHEN 'CONTRACTOR' THEN (SELECT category FROM contractors WHERE id = e.subject_id) ELSE e.subject_type END,
              e.location_id, e.gate_id, e.id, e.recorded_at, ?
       FROM movement_events e WHERE e.id IN (SELECT MAX(id) FROM movement_events GROUP BY subject_type, subject_id)`,
    ).run(nowIso);

    // ---- Failed checks & alerts ------------------------------------------------------------
    const sys = systemActor(db, org);
    const insAttempt = db.prepare(
      `INSERT INTO verification_attempts (organization_id, location_id, gate_id, operator_user_id, mode, method, input_fingerprint, input_display, result_code,
         subject_type, subject_id, category, allowed_actions, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
    );
    const failureKinds = [
      ['PERSONNEL', 'MOCK_READER', 'INVALID_CREDENTIAL', 'Card not recognised.'],
      ['PERSONNEL', 'MOCK_READER', 'BLOCKED_CREDENTIAL', 'This card has been blocked.'],
      ['PERSONNEL', 'MOCK_READER', 'WRONG_LOCATION', 'Not authorized for this site.'],
      ['VISITOR', 'QR', 'INVALID_PASS', 'The scanned visitor pass is not recognised.'],
      ['VISITOR', 'QR', 'EXPIRED_PASS', 'This pass has expired.'],
      ['VISITOR', 'QR', 'CANCELLED_PASS', 'This visit has been cancelled.'],
      ['CONTRACTOR', 'QR', 'EXPIRED_ACCESS', 'Access validity ended.'],
      ['CONTRACTOR', 'QR', 'OUTSIDE_PERMITTED_HOURS', 'Outside permitted hours.'],
      ['VEHICLE', 'PLATE', 'UNREGISTERED_VEHICLE', 'This vehicle is not in the register.'],
    ] as const;
    for (let d = 6; d >= 0; d--) {
      for (const site of operational) {
        const n = between(1, site === GMR ? 6 : 3);
        for (let i = 0; i < n; i++) {
          const [mode, method, result, detail] = pick(failureKinds);
          const t = atLocal(addDays(today, -d), between(7, 21), between(0, 59));
          if (t > nowMs) continue;
          insAttempt.run(org, site.id, pick(site.gates).id, guardOf[site.id], mode, method, `seed-${d}-${site.id}-${i}`, mode === 'VEHICLE' ? 'DM00XX0000' : 'RF-…0000', result, null, null, null, detail, iso(t));
          bump('failedChecks');
        }
      }
    }
    const gateName = (site: SiteRec, id: number) => site.gates.find((g) => g.id === id)!.name;
    const alertAt = (type: Parameters<typeof raiseAlert>[2]['type'], site: SiteRec, gate: number, description: string, key: string) =>
      raiseAlert(db, sys, { orgId: org, locationId: site.id, gateId: gate, type, description, dedupeKey: key });
    const a1 = alertAt('BLOCKED_CREDENTIAL', GMR, mainGate(GMR), `Blocked Card at ${gateName(GMR, mainGate(GMR))}: This card has been blocked (synthetic history).`, 'seed:a1');
    const a2 = alertAt('INVALID_QR', GMR, mainGate(GMR), `Invalid Pass at ${gateName(GMR, mainGate(GMR))}: The scanned code is not a valid visitor pass (synthetic history).`, 'seed:a2');
    const a3 = alertAt('WRONG_LOCATION', LVV, mainGate(LVV), `Wrong Site at ${gateName(LVV, mainGate(LVV))}: A vendor pass issued for ${GMR.name} (synthetic history).`, 'seed:a3');
    const a4 = alertAt('REPEATED_FAILED_VERIFICATION', GMR, vehicleGate(GMR), `4 failed checks at ${gateName(GMR, vehicleGate(GMR))} within 10 minutes (synthetic history).`, 'seed:a4');
    const a5 = alertAt('INVALID_CREDENTIAL', OBP, mainGate(OBP), `Card Not Recognised at ${gateName(OBP, mainGate(OBP))}: An old visitor card was presented (synthetic history).`, 'seed:a5');
    const ackStmt = db.prepare("UPDATE alerts SET status = 'ACKNOWLEDGED', acknowledged_by = ?, acknowledged_at = ?, acknowledgement_note = ?, updated_at = ? WHERE id = ?");
    const resStmt = db.prepare(
      "UPDATE alerts SET status = 'RESOLVED', acknowledged_by = ?, acknowledged_at = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?, updated_at = ? WHERE id = ?",
    );
    const alertHist = db.prepare('INSERT INTO alert_history (alert_id, action, note, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?)');
    if (a3) {
      const note = 'Checking with the management office whether the vendor was reassigned (synthetic)';
      ackStmt.run(users['lv.manager'], iso(nowMs - H), note, iso(nowMs - H), a3.id);
      alertHist.run(a3.id, 'ACKNOWLEDGED', note, users['lv.manager'], iso(nowMs - H));
    }
    if (a5) {
      const note = 'The card was an expired visitor card from last month; visitor re-registered at reception (synthetic).';
      resStmt.run(users['obp.manager'], iso(nowMs - 3 * H), users['obp.manager'], iso(nowMs - 2 * H), note, iso(nowMs - 2 * H), a5.id);
      alertHist.run(a5.id, 'ACKNOWLEDGED', null, users['obp.manager'], iso(nowMs - 3 * H));
      alertHist.run(a5.id, 'RESOLVED', note, users['obp.manager'], iso(nowMs - 2 * H));
    }
    void a1;
    void a2;
    void a4;
    bump('alerts', 5);

    // ---- Manual review: site staff of Lakeview Villas at the Green Meadows main gate ------------
    const wrongSite = people.find((p) => p.active && p.site === LVV && p.type === 'SITE_STAFF' && p.cardId && !p.featured && !p.crossSite);
    if (wrongSite) {
      const attemptId = Number(
        db
          .prepare(
            `INSERT INTO verification_attempts (organization_id, location_id, gate_id, operator_user_id, mode, method, input_fingerprint, input_display, result_code,
               subject_type, subject_id, category, credential_id, allowed_actions, detail, created_at)
             VALUES (?, ?, ?, ?, 'PERSONNEL', 'MOCK_READER', 'seed-review-1', 'RF-…REVW', 'WRONG_LOCATION', 'PERSONNEL', ?, 'PERSONNEL', ?, '[]', ?, ?)`,
          )
          .run(org, GMR.id, mainGate(GMR), users['gm.guard'], wrongSite.id, wrongSite.cardId, `Not authorized for ${GMR.name}.`, iso(nowMs - 8 * MIN)).lastInsertRowid,
      );
      db.prepare(
        `INSERT INTO manual_reviews (organization_id, reference, location_id, gate_id, verification_attempt_id, requested_action, requested_by, request_note, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ENTRY', ?, 'Holder says the management office sent them to help with a maintenance job here today (synthetic).', 'PENDING', ?, ?)`,
      ).run(org, ref('MR'), GMR.id, mainGate(GMR), attemptId, users['gm.guard'], iso(nowMs - 7 * MIN), iso(nowMs - 7 * MIN));
      bump('manualReviews');
    }

    // ---- Exceptions & handovers --------------------------------------------------------------
    const insEx = db.prepare(
      `INSERT INTO admin_exceptions (organization_id, reference, location_id, category, related_type, related_id, related_reference, title, description, responsible_role,
         responsible_user_id, status, created_by, created_at, updated_at, resolution_note, resolved_by, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insExH = db.prepare('INSERT INTO admin_exception_history (exception_id, from_status, to_status, note, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const addEx = (site: SiteRec, category: string, title: string, description: string, status: string, ageH: number, resolution?: string) => {
      const created = iso(nowMs - ageH * H);
      const resolvedAt = status === 'RESOLVED' ? iso(nowMs - (ageH / 2) * H) : null;
      const mgr = managerOf[site.id];
      const id = Number(
        insEx.run(org, ref('EX'), site.id, category, null, null, null, title, description, 'LOCATION_ADMIN', mgr, status, guardOf[site.id], created, resolvedAt ?? created, resolution ?? null, status === 'RESOLVED' ? mgr : null, resolvedAt).lastInsertRowid,
      );
      insExH.run(id, null, 'OPEN', 'Created', guardOf[site.id], created);
      if (status !== 'OPEN') insExH.run(id, 'OPEN', 'UNDER_REVIEW', 'Under review by the site manager', mgr, iso(nowMs - ageH * 0.75 * H));
      if (status === 'RESOLVED') insExH.run(id, 'UNDER_REVIEW', 'RESOLVED', resolution ?? null, mgr, resolvedAt!);
      bump('exceptions');
    };
    addEx(GMR, 'MISSING_EXIT', 'Exit not recorded during the night shift', 'The paper log shows a resident leaving at 02:10 that was not recorded in the system (synthetic).', 'OPEN', 6);
    addEx(GMR, 'RECORD_DISCREPANCY', 'Visitor count mismatch at the Main Gate', 'The manual tally and the system count differed by one at the 18:00 handover (synthetic).', 'UNDER_REVIEW', 20);
    addEx(GMR, 'CREDENTIAL_ISSUE', 'Card reader stand needs repositioning', 'Residents report tapping the simulated reader stand several times (synthetic).', 'RESOLVED', 50, 'Stand moved closer to the turnstile lane; no further reports (synthetic).');
    addEx(LVV, 'VISITOR_ISSUE', 'Visitor arrived without a villa number', 'Walk-in visitor could not name the villa; the site office was asked to help (synthetic).', 'OPEN', 30);
    addEx(OBP, 'DELIVERY_ISSUE', 'Courier left without receipt confirmation', 'The courier left before the office confirmed receipt (synthetic).', 'RESOLVED', 72, 'The office confirmed receipt by email; record updated (synthetic).');
    addEx(PPZ, 'OTHER', 'Gate log book replaced', 'The paper log book was full; replaced and archived (synthetic).', 'OPEN', 3);
    db.prepare(
      `INSERT INTO handovers (organization_id, reference, location_id, gate_id, shift_label, handed_over_by, handed_over_to, summary_json, notes, created_at, acknowledged_by, acknowledged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(org, ref('HO'), GMR.id, mainGate(GMR), 'Night shift → Day shift', users['gm.guard2'], users['gm.guard'], JSON.stringify({ openExceptions: 2, pendingApprovals: 1, visitorsAwaitingAction: 0, incompleteDeliveries: 1, unresolvedDiscrepancies: 1 }), 'Quiet night. Two parcels held at the gate for collection (synthetic).', iso(nowMs - 9 * H), users['gm.guard'], iso(nowMs - 8.9 * H));
    bump('handovers');

    // ---- Notifications ------------------------------------------------------------------------
    const insN = db.prepare(
      `INSERT INTO notifications (organization_id, user_id, location_id, type, title, body, link, related_type, related_id, channel, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_APP', ?, ?)`,
    );
    for (const site of operational) {
      const exp = visitIdsByKey[`${site.code}:expected`];
      const fu = featuredAt(site)[0];
      if (exp && fu) {
        for (const h of fu.hosts) insN.run(org, h, site.id, 'VISIT_APPROVAL_REQUESTED', `Visitor for ${fu.code} awaiting your approval`, 'The site office registered a visitor for your unit (synthetic).', `/visitors/${exp}`, 'visit', exp, iso(nowMs - 50 * MIN), null);
      }
      const walk = visitIdsByKey[`${site.code}:walkin`];
      if (walk && fu) {
        for (const h of fu.hosts) insN.run(org, h, site.id, 'VISITOR_ARRIVED', `Visitor for ${fu.code} at the gate`, 'A walk-in visitor is waiting at the gate for your approval (synthetic).', `/visitors/${walk}`, 'visit', walk, iso(nowMs - 14 * MIN), null);
      }
    }
    const approved = visitIdsByKey['GMR:approved1'];
    insN.run(org, users['gm.a1204'], GMR.id, 'VISIT_APPROVED', 'Visitor pass issued', 'Your invite was approved and a digital pass issued (synthetic).', `/visitors/${approved}`, 'visit', approved, iso(nowMs - 3 * H), iso(nowMs - 2.5 * H));
    insN.run(org, users['gm.manager'], GMR.id, 'MANUAL_REVIEW_REQUESTED', 'Manual review requested (Wrong Site)', `The guard asked for a review of an entry at ${gateName(GMR, mainGate(GMR))} (synthetic).`, '/manual-reviews', 'manual_review', null, iso(nowMs - 7 * MIN), null);

    // ---- Reference sequences & marker ------------------------------------------------------
    const seqStmt = db.prepare('INSERT INTO ref_sequences (organization_id, prefix, year, last_value) VALUES (?, ?, ?, ?) ON CONFLICT (organization_id, prefix, year) DO UPDATE SET last_value = excluded.last_value');
    for (const [prefix, value] of Object.entries(seq)) seqStmt.run(org, prefix, year, value);
    writeAudit(db, sys, { action: 'demo.seed', entityType: 'demo', metadata: { version: SEED_VERSION, counts } });
    db.prepare("INSERT INTO app_meta (key, value, updated_at) VALUES ('demo_seed_version', ?, ?)").run(SEED_VERSION, nowIso);
  })();

  invalidateSettingsCache(db);
  // Apply time-based rules once so overdue/expired statuses and alerts are consistent.
  runScheduledChecks(db, config);
  return { seeded: true, summary: Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') };
}

/** Drop everything and rebuild the synthetic dataset. Demo mode only. */
export function resetDemo(db: DB, config: AppConfig, by: string): string {
  if (config.mode !== 'demo') throw new Error('Reset is only available in demo mode');
  dropAll(db);
  migrate(db);
  invalidatePermissionCache(db);
  invalidateSettingsCache(db);
  ensureBaseline(db);
  const r = seedDemo(db, config);
  writeAudit(db, null, { action: 'demo.reset', metadata: { by } }, null, (db.prepare('SELECT id FROM organizations LIMIT 1').get() as { id: number }).id);
  return r.summary;
}
