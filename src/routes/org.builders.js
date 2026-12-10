// Landing page builder, registration form builder, ticket categories, image upload, preview.
// The three builders are JSON APIs driven by small browser scripts (public/js/*-builder.js).
const db = require('../db');
const upload = require('../middleware/upload');
const { str } = require('../lib/validators');
const { isValidYmd } = require('../lib/time');
const { TEMPLATES, FONTS, PALETTES, SECTION_DEFS, sanitizePage } = require('../lib/pageSchema');
const { TYPES, TYPE_LABELS, PRESETS, sanitizeFieldDefs, hydrate } = require('../lib/formFields');
const { saveFormFields, getTicketStats } = require('../lib/events');
const { loadEventPageData } = require('../lib/render');

const bad = (res, error) => res.status(400).json({ error });

module.exports = (router) => {
  // ---------- Image upload (used by the page builder) ----------
  router.post('/uploads', upload.single('image'), (req, res) => {
    if (req.uploadError) return bad(res, req.uploadError);
    if (!req.file) return bad(res, 'Choose an image to upload.');
    res.json({ url: upload.publicPath(req.file) });
  });

  // ---------- Landing page builder ----------
  router.get('/events/:id/page', (req, res) => {
    const { page } = loadEventPageData(req.event);
    res.render('org/page-builder', {
      active: 'page',
      builder: { page, defs: SECTION_DEFS, templates: TEMPLATES, fonts: FONTS, palettes: PALETTES, saveUrl: `/org/events/${req.event.id}/page`, uploadUrl: '/org/uploads', detailsUrl: `/org/events/${req.event.id}/edit` },
    });
  });

  router.post('/events/:id/page', (req, res) => {
    const { page, error } = sanitizePage(req.body);
    if (error) return bad(res, error);
    db.prepare(`UPDATE landing_pages SET template=?, theme_json=?, headline=?, tagline=?, hero_image=?, sections_json=?, updated_at=datetime('now')
                WHERE event_id=?`)
      .run(page.template, JSON.stringify(page.theme), page.headline, page.tagline, page.heroImage || null, JSON.stringify(page.sections), req.event.id);
    res.json({ ok: true });
  });

  // Organizer-only preview of exactly what visitors will see (works for drafts too).
  router.get('/events/:id/preview', (req, res) => {
    res.render('public/event', { ...loadEventPageData(req.event), preview: true, values: {}, errors: {}, formError: null });
  });

  // ---------- Registration form builder ----------
  router.get('/events/:id/form', (req, res) => {
    const fields = hydrate(db.prepare('SELECT * FROM form_fields WHERE event_id = ? ORDER BY position, id').all(req.event.id));
    const hasRegs = db.prepare('SELECT COUNT(*) c FROM registrations WHERE event_id = ?').get(req.event.id).c > 0;
    res.render('org/form-builder', {
      active: 'form', hasRegs,
      builder: { fields, types: TYPES, typeLabels: TYPE_LABELS, presets: PRESETS, saveUrl: `/org/events/${req.event.id}/form` },
    });
  });

  router.post('/events/:id/form', (req, res) => {
    const { fields, error } = sanitizeFieldDefs((req.body || {}).fields);
    if (error) return bad(res, error);
    db.transaction(() => saveFormFields(req.event.id, fields))();
    res.json({ ok: true });
  });

  // ---------- Ticket categories & capacity ----------
  router.get('/events/:id/tickets', (req, res) => {
    const e = req.event;
    res.render('org/tickets', {
      active: 'tickets',
      builder: {
        tickets: getTicketStats(e.id).map((t) => ({ id: t.id, name: t.name, description: t.description || '', quantity: t.quantity, registered: t.registered })),
        max_registrations: e.max_registrations, reg_start: e.reg_start || '', reg_end: e.reg_end || '', event_date: e.event_date,
        saveUrl: `/org/events/${e.id}/tickets`,
      },
    });
  });

  router.post('/events/:id/tickets', (req, res) => {
    const b = req.body || {};
    const incoming = Array.isArray(b.tickets) ? b.tickets : null;
    if (!incoming || incoming.length < 1) return bad(res, 'Add at least one ticket category.');
    if (incoming.length > 20) return bad(res, 'At most 20 ticket categories are allowed.');

    const current = getTicketStats(req.event.id);
    const byId = new Map(current.map((t) => [t.id, t]));
    const totalRegs = current.reduce((s, t) => s + t.registered, 0);

    const clean = [];
    const names = new Set();
    for (const [i, t] of incoming.entries()) {
      const name = str(t && t.name, 60);
      if (!name) return bad(res, `Ticket ${i + 1} needs a name.`);
      if (names.has(name.toLowerCase())) return bad(res, `Ticket name "${name}" is used twice.`);
      names.add(name.toLowerCase());
      const quantity = Number(t.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return bad(res, `"${name}": quantity must be a whole number between 1 and 100000.`);
      let id = null;
      if (t.id !== undefined && t.id !== null && t.id !== '') {
        id = Number(t.id);
        if (!byId.has(id)) return bad(res, 'Unknown ticket category. Reload the page and try again.');
        if (quantity < byId.get(id).registered) return bad(res, `"${name}" already has ${byId.get(id).registered} registrations, so its quantity cannot be lower than that.`);
      }
      clean.push({ id, name, description: str(t.description, 200), quantity });
    }
    // categories that were removed must have no registrations
    const keptIds = new Set(clean.filter((t) => t.id).map((t) => t.id));
    for (const t of current) {
      if (!keptIds.has(t.id) && t.registered > 0) return bad(res, `"${t.name}" has registrations and cannot be removed.`);
    }

    let max = null;
    if (b.max_registrations !== '' && b.max_registrations !== null && b.max_registrations !== undefined) {
      max = Number(b.max_registrations);
      if (!Number.isInteger(max) || max < 1) return bad(res, 'Maximum registrations must be a whole number of at least 1 (or leave it blank for no limit).');
      if (max < totalRegs) return bad(res, `There are already ${totalRegs} registrations, so the limit cannot be lower than that.`);
    }
    const regStart = str(b.reg_start, 10) || null;
    const regEnd = str(b.reg_end, 10) || null;
    if (regStart && !isValidYmd(regStart)) return bad(res, 'Registration start date is invalid.');
    if (regEnd && !isValidYmd(regEnd)) return bad(res, 'Registration end date is invalid.');
    if (regStart && regEnd && regStart > regEnd) return bad(res, 'Registration end date must be on or after the start date.');

    db.transaction(() => {
      for (const t of current) if (!keptIds.has(t.id)) db.prepare('DELETE FROM ticket_categories WHERE id = ? AND event_id = ?').run(t.id, req.event.id);
      clean.forEach((t, position) => {
        if (t.id) db.prepare('UPDATE ticket_categories SET name=?, description=?, quantity=?, position=? WHERE id=? AND event_id=?').run(t.name, t.description, t.quantity, position, t.id, req.event.id);
        else db.prepare('INSERT INTO ticket_categories (event_id, name, description, quantity, position) VALUES (?, ?, ?, ?, ?)').run(req.event.id, t.name, t.description, t.quantity, position);
      });
      db.prepare("UPDATE events SET max_registrations=?, reg_start=?, reg_end=?, updated_at=datetime('now') WHERE id=? AND org_id=?")
        .run(max, regStart, regEnd, req.event.id, req.org.id);
    })();
    res.json({ ok: true });
  });
};
