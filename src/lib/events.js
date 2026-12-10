// Event domain logic: creation, stats, "is registration open?" and the registration transaction.
const crypto = require('crypto');
const db = require('../db');
const { todayLocal } = require('./time');
const { DEFAULT_THEME, defaultSections } = require('./pageSchema');
const { DEFAULT_FIELDS } = require('./formFields');
const { removeStored } = require('./attachments');

const CATEGORIES = ['Conference', 'Workshop', 'Hackathon', 'Webinar', 'Meetup', 'Cultural', 'Sports', 'Other'];

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'event';
}

function uniqueSlug(name) {
  const base = slugify(name);
  const exists = db.prepare('SELECT 1 FROM events WHERE slug = ?');
  let slug = base, i = 2;
  while (exists.get(slug)) slug = `${base}-${i++}`;
  return slug;
}

function saveFormFields(eventId, fields) {
  const keep = fields.map((f) => f.key);
  const existing = db.prepare('SELECT field_key FROM form_fields WHERE event_id = ?').all(eventId);
  const del = db.prepare('DELETE FROM form_fields WHERE event_id = ? AND field_key = ?');
  for (const r of existing) if (!keep.includes(r.field_key)) del.run(eventId, r.field_key);
  const upsert = db.prepare(`
    INSERT INTO form_fields (event_id, field_key, label, type, required, options_json, min_val, max_val, position)
    VALUES (@event_id, @key, @label, @type, @required, @options, @min, @max, @position)
    ON CONFLICT (event_id, field_key) DO UPDATE SET
      label = excluded.label, type = excluded.type, required = excluded.required,
      options_json = excluded.options_json, min_val = excluded.min_val,
      max_val = excluded.max_val, position = excluded.position`);
  fields.forEach((f, position) => upsert.run({
    event_id: eventId, key: f.key, label: f.label, type: f.type, required: f.required ? 1 : 0,
    options: f.options && f.options.length ? JSON.stringify(f.options) : null,
    min: f.min, max: f.max, position,
  }));
}

/** Creates the event plus a starter landing page, form and ticket so the organizer is never at zero. */
function createEvent(orgId, d) {
  return db.transaction(() => {
    const slug = uniqueSlug(d.name);
    const id = db.prepare(`
      INSERT INTO events (org_id, slug, name, description, category, event_date, start_time, end_time,
        mode, venue, organizer_name, contact_email, contact_phone, banner, logo, promo_video, gallery_json)
      VALUES (@org_id, @slug, @name, @description, @category, @event_date, @start_time, @end_time,
        @mode, @venue, @organizer_name, @contact_email, @contact_phone, @banner, @logo, @promo_video, @gallery_json)`)
      .run({ org_id: orgId, slug, banner: null, logo: null, promo_video: null, gallery_json: '[]', ...d }).lastInsertRowid;

    db.prepare(`INSERT INTO landing_pages (event_id, template, theme_json, headline, tagline, sections_json)
                VALUES (?, 'classic', ?, ?, ?, ?)`)
      .run(id, JSON.stringify(DEFAULT_THEME), d.name, d.category || '', JSON.stringify(defaultSections(d)));
    saveFormFields(id, DEFAULT_FIELDS);
    db.prepare('INSERT INTO ticket_categories (event_id, name, description, quantity, position) VALUES (?, ?, ?, ?, 0)')
      .run(id, 'General', 'Standard free entry', 100);
    return id;
  })();
}

function getTicketStats(eventId) {
  return db.prepare(`
    SELECT t.id, t.name, t.description, t.quantity, t.position, COUNT(r.id) AS registered
    FROM ticket_categories t LEFT JOIN registrations r ON r.ticket_id = t.id
    WHERE t.event_id = ? GROUP BY t.id ORDER BY t.position, t.id`)
    .all(eventId)
    .map((t) => ({ ...t, remaining: Math.max(0, t.quantity - t.registered) }));
}

function getEventStats(event) {
  const tickets = getTicketStats(event.id);
  const total = db.prepare('SELECT COUNT(*) c FROM registrations WHERE event_id = ?').get(event.id).c;
  const capRemaining = event.max_registrations == null ? Infinity : Math.max(0, event.max_registrations - total);
  const categoryRemaining = tickets.reduce((s, t) => s + t.remaining, 0);
  const seatsRemaining = Math.min(capRemaining, categoryRemaining);
  return { tickets, total, seatsRemaining, capacity: event.max_registrations };
}

const REASON_TEXT = {
  removed: 'This event has been removed by the platform.',
  cancelled: 'This event has been cancelled.',
  unpublished: 'This event is not published.',
  closed: 'Registrations are closed for this event.',
  not_started: 'Registrations have not opened yet.',
  ended: 'The registration period has ended.',
  sold_out: 'Sorry, this event is full.',
};

/** Single source of truth for "can someone register right now?" */
function registrationState(event, stats = getEventStats(event)) {
  const today = todayLocal();
  let reason = null;
  if (event.taken_down) reason = 'removed';
  else if (event.status === 'cancelled') reason = 'cancelled';
  else if (event.status !== 'published') reason = 'unpublished';
  else if (event.reg_closed) reason = 'closed';
  else if (event.reg_start && today < event.reg_start) reason = 'not_started';
  else if (event.reg_end && today > event.reg_end) reason = 'ended';
  else if (stats.seatsRemaining <= 0) reason = 'sold_out';
  return { open: reason === null, reason, message: reason ? REASON_TEXT[reason] : '' };
}

class RegistrationError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// 10 chars from an unambiguous alphabet (no 0/O/1/I) ~ 50 bits: unguessable, easy to read out.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRegCode() {
  const bytes = crypto.randomBytes(10);
  return 'REG-' + Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
}

/**
 * Atomically re-check everything and insert. Because SQLite access is synchronous and this runs
 * inside a transaction, two people can never take the last seat.
 */
const registerTx = db.transaction((eventId, ticketId, person, data) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!event) throw new RegistrationError('missing', 'Event not found.');
  const stats = getEventStats(event);
  const state = registrationState(event, stats);
  if (!state.open) throw new RegistrationError(state.reason, state.message);

  const ticket = stats.tickets.find((t) => t.id === ticketId);
  if (!ticket) throw new RegistrationError('ticket', 'Please choose a valid ticket category.');
  if (ticket.remaining <= 0) throw new RegistrationError('ticket_full', `"${ticket.name}" is sold out. Please choose another category.`);

  const dup = db.prepare('SELECT 1 FROM registrations WHERE event_id = ? AND email = ?').get(eventId, person.email);
  if (dup) throw new RegistrationError('duplicate', 'This email is already registered for the event.');

  const insert = db.prepare(`INSERT INTO registrations (event_id, ticket_id, reg_code, name, email, phone, data_json)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newRegCode();
    try {
      insert.run(eventId, ticketId, code, person.name, person.email, person.phone || null, JSON.stringify(data));
      return { code, ticket };
    } catch (e) {
      if (!String(e.message).includes('reg_code')) throw e; // only retry on code collision
    }
  }
  throw new Error('Could not generate a registration ID');
});

function deleteEvent(eventId) {
  // collect attached files first, delete them once the rows are really gone
  const files = [];
  for (const r of db.prepare('SELECT data_json FROM registrations WHERE event_id = ?').all(eventId)) {
    for (const v of Object.values(JSON.parse(r.data_json || '{}'))) if (v && v.type === 'file' && v.file) files.push(v.file);
  }
  db.transaction(() => {
    db.prepare('DELETE FROM registrations WHERE event_id = ?').run(eventId);
    db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
  })();
  removeStored(files);
}

module.exports = {
  CATEGORIES, slugify, createEvent, saveFormFields, getTicketStats, getEventStats,
  registrationState, registerTx, RegistrationError, deleteEvent,
};
