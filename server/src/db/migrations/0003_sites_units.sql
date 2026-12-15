-- Sites, units and unit hosts: residential complexes, gated communities and
-- office/commercial complexes.
--   * A site (locations.kind = 'LOCATION') has a site type; the management
--     office (kind = 'HQ') has none.
--   * Units are flats, villas, offices and shops. Residents and employees
--     belong to a unit; site staff do not.
--   * Host accounts (users.unit_id) act for their own unit only.
-- Internal table and enum names (personnel, PERSONNEL, ESTABLISHMENT, ...)
-- are kept; the interface maps them to labels.

-- ---------------------------------------------------------------------------
-- Sites
-- ---------------------------------------------------------------------------

ALTER TABLE locations ADD COLUMN site_type TEXT CHECK (site_type IN ('RESIDENTIAL', 'COMMERCIAL', 'MIXED'));

-- ---------------------------------------------------------------------------
-- Units
-- ---------------------------------------------------------------------------

CREATE TABLE units (
  id               INTEGER PRIMARY KEY,
  organization_id  INTEGER NOT NULL REFERENCES organizations(id),
  location_id      INTEGER NOT NULL REFERENCES locations(id),
  block            TEXT NOT NULL,
  floor            INTEGER,
  number           TEXT NOT NULL,
  code             TEXT NOT NULL COLLATE NOCASE,
  unit_type        TEXT NOT NULL CHECK (unit_type IN ('FLAT', 'VILLA', 'OFFICE', 'SHOP')),
  occupant_name    TEXT,
  status           TEXT NOT NULL DEFAULT 'OCCUPIED' CHECK (status IN ('OCCUPIED', 'VACANT')),
  parking_slots    TEXT,
  notes            TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (location_id, code)
);
CREATE INDEX units_location_block ON units (location_id, block);
CREATE INDEX units_location_occupant ON units (location_id, occupant_name);

-- The units a daily help, vendor or contractor serves (all at the contractor's site).
CREATE TABLE contractor_units (
  contractor_id  INTEGER NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  unit_id        INTEGER NOT NULL REFERENCES units(id),
  PRIMARY KEY (contractor_id, unit_id)
);
CREATE INDEX contractor_units_unit ON contractor_units (unit_id);

-- ---------------------------------------------------------------------------
-- Host accounts
-- ---------------------------------------------------------------------------

ALTER TABLE users ADD COLUMN unit_id INTEGER REFERENCES units(id);
CREATE INDEX users_unit ON users (unit_id);

-- ---------------------------------------------------------------------------
-- People (residents, employees, site staff)
-- ---------------------------------------------------------------------------

ALTER TABLE personnel RENAME COLUMN service_number TO member_code;
ALTER TABLE personnel ADD COLUMN person_type TEXT NOT NULL DEFAULT 'RESIDENT' CHECK (person_type IN ('RESIDENT', 'EMPLOYEE', 'SITE_STAFF'));
ALTER TABLE personnel ADD COLUMN unit_id INTEGER REFERENCES units(id);
ALTER TABLE personnel ADD COLUMN relationship TEXT;
-- Records that existed before units have no unit, which only site staff may
-- lack; classify them as site staff so every record satisfies the rule.
UPDATE personnel SET person_type = 'SITE_STAFF' WHERE unit_id IS NULL;
-- rank and unit (free text) are no longer read or written; their index goes.
DROP INDEX IF EXISTS personnel_unit;
CREATE INDEX personnel_unit_id ON personnel (unit_id);
CREATE INDEX personnel_location_type ON personnel (primary_location_id, person_type);

-- ---------------------------------------------------------------------------
-- Visits, deliveries and vehicles linked to units
-- ---------------------------------------------------------------------------

ALTER TABLE visits ADD COLUMN host_unit_id INTEGER REFERENCES units(id);
ALTER TABLE visits ADD COLUMN approval_method TEXT CHECK (approval_method IN ('HOST', 'AUTO_HOST_INVITE', 'INTERCOM', 'STAFF'));
ALTER TABLE visits ADD COLUMN intercom_confirmed_by TEXT;
CREATE INDEX visits_host_unit ON visits (host_unit_id, status);

ALTER TABLE deliveries ADD COLUMN recipient_unit_id INTEGER REFERENCES units(id);
ALTER TABLE deliveries ADD COLUMN held_at_gate INTEGER NOT NULL DEFAULT 0 CHECK (held_at_gate IN (0, 1));
ALTER TABLE deliveries ADD COLUMN collected_at TEXT;
ALTER TABLE deliveries ADD COLUMN collected_by_user_id INTEGER REFERENCES users(id);
ALTER TABLE deliveries ADD COLUMN collected_by_name TEXT;
CREATE INDEX deliveries_recipient_unit ON deliveries (recipient_unit_id, status);

ALTER TABLE vehicles ADD COLUMN unit_id INTEGER REFERENCES units(id);
ALTER TABLE vehicles ADD COLUMN parking_slot TEXT;
CREATE INDEX vehicles_unit ON vehicles (unit_id);
