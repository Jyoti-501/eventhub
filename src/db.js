// SQLite connection + schema, using Node's built-in `node:sqlite` (Node >= 22.13): no native
// compilation, nothing extra to install. It is synchronous, which keeps the capacity check +
// insert in registration race-free: it runs inside one transaction (see db.transaction below).
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const raw = new DatabaseSync(dbPath);
raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

let depth = 0;
const db = {
  prepare: (sql) => raw.prepare(sql),
  exec: (sql) => raw.exec(sql),
  /**
   * transaction(fn) returns a function that runs fn atomically (all-or-nothing).
   * Calling one inside another simply joins the outer transaction.
   */
  transaction(fn) {
    return (...args) => {
      if (depth > 0) return fn(...args);
      raw.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const result = fn(...args);
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      } finally {
        depth--;
      }
    };
  },
};

db.exec(`
CREATE TABLE IF NOT EXISTS organizations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  logo          TEXT,
  description   TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id            INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  description       TEXT,
  category          TEXT,
  event_date        TEXT NOT NULL,            -- YYYY-MM-DD
  start_time        TEXT NOT NULL,            -- HH:MM
  end_time          TEXT NOT NULL,            -- HH:MM
  mode              TEXT NOT NULL DEFAULT 'offline' CHECK (mode IN ('online','offline')),
  venue             TEXT,                     -- address, or meeting link / platform when online
  organizer_name    TEXT,
  contact_email     TEXT,
  contact_phone     TEXT,
  banner            TEXT,
  logo              TEXT,
  promo_video       TEXT,                     -- YouTube / Vimeo link shown on the landing page
  gallery_json      TEXT NOT NULL DEFAULT '[]', -- extra event images: JSON array of /uploads/... paths
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','published','unpublished','cancelled')),
  reg_closed        INTEGER NOT NULL DEFAULT 0,  -- organizer closed registrations manually
  taken_down        INTEGER NOT NULL DEFAULT 0,  -- platform admin removed the event
  max_registrations INTEGER,                     -- NULL = no event-wide cap
  reg_start         TEXT,                        -- YYYY-MM-DD (inclusive), NULL = open now
  reg_end           TEXT,                        -- YYYY-MM-DD (inclusive), NULL = until event
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_org ON events(org_id);
CREATE INDEX IF NOT EXISTS idx_events_public ON events(status, taken_down, event_date);

-- One landing page per event. Sections are an ordered JSON array: they are always
-- read/written together, so a JSON column beats a table with position juggling.
CREATE TABLE IF NOT EXISTS landing_pages (
  event_id      INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  template      TEXT NOT NULL DEFAULT 'classic',
  theme_json    TEXT NOT NULL DEFAULT '{}',
  headline      TEXT,
  tagline       TEXT,
  hero_image    TEXT,
  sections_json TEXT NOT NULL DEFAULT '[]',
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Registration form definition (the "extra" fields; name + email are always collected).
CREATE TABLE IF NOT EXISTS form_fields (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  field_key    TEXT NOT NULL,                 -- stable id, survives label edits
  label        TEXT NOT NULL,
  type         TEXT NOT NULL,
  required     INTEGER NOT NULL DEFAULT 0,
  options_json TEXT,                          -- for dropdown / radio / checkbox
  min_val      REAL,                          -- min length (text) or min value (number)
  max_val      REAL,
  position     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (event_id, field_key)
);

CREATE TABLE IF NOT EXISTS ticket_categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  quantity    INTEGER NOT NULL CHECK (quantity >= 0),
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tickets_event ON ticket_categories(event_id);

-- data_json stores {fieldKey: {label, type, value}}. Keeping the label snapshot means
-- old registrations stay readable even if the organizer later renames/removes a field.
CREATE TABLE IF NOT EXISTS registrations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  ticket_id  INTEGER NOT NULL REFERENCES ticket_categories(id),
  reg_code   TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL COLLATE NOCASE,
  phone      TEXT,
  data_json  TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (event_id, email)
);
CREATE INDEX IF NOT EXISTS idx_reg_event_created ON registrations(event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reg_ticket ON registrations(ticket_id);
`);

// Small migrations for databases created before a column existed (CREATE TABLE IF NOT EXISTS
// does not alter an existing table).
function addColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn('events', 'promo_video', 'TEXT');
addColumn('events', 'gallery_json', "TEXT NOT NULL DEFAULT '[]'");

module.exports = db;
