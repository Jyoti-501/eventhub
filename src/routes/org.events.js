// Dashboard, event CRUD, publish/close/cancel/delete.
const fs = require('fs');
const db = require('../db');
const upload = require('../middleware/upload');
const { str, isEmail, isPhone } = require('../lib/validators');
const { todayLocal, isValidYmd, localYmd, localDayStartUtc } = require('../lib/time');
const { videoEmbed, parseGallery, MAX_GALLERY } = require('../lib/media');
const { CATEGORIES, createEvent, getEventStats, registrationState, deleteEvent } = require('../lib/events');

const imageFields = upload.fields([{ name: 'banner', maxCount: 1 }, { name: 'logo', maxCount: 1 }, { name: 'gallery', maxCount: MAX_GALLERY }]);
const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const discardFiles = (req) => Object.values(req.files || {}).flat().forEach((f) => { try { fs.unlinkSync(f.path); } catch { /* already gone */ } });

function validateEvent(b, { isCreate }) {
  const errors = {};
  const d = {
    name: str(b.name, 120), description: str(b.description, 5000), category: str(b.category, 40),
    event_date: str(b.event_date, 10), start_time: str(b.start_time, 5), end_time: str(b.end_time, 5),
    mode: b.mode === 'online' ? 'online' : 'offline', venue: str(b.venue, 300),
    organizer_name: str(b.organizer_name, 120), contact_email: str(b.contact_email, 254), contact_phone: str(b.contact_phone, 25),
    promo_video: str(b.promo_video, 300),
  };
  if (d.name.length < 3) errors.name = 'Event name must be at least 3 characters.';
  if (!CATEGORIES.includes(d.category)) errors.category = 'Choose a category.';
  if (d.description.length < 10) errors.description = 'Add a short description (at least 10 characters).';
  if (!isValidYmd(d.event_date)) errors.event_date = 'Choose a valid date.';
  else if (isCreate && d.event_date < todayLocal()) errors.event_date = 'The event date cannot be in the past.';
  const timeOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!timeOk(d.start_time)) errors.start_time = 'Enter a start time.';
  if (!timeOk(d.end_time)) errors.end_time = 'Enter an end time.';
  else if (timeOk(d.start_time) && d.end_time <= d.start_time) errors.end_time = 'End time must be after the start time.';
  if (!d.venue) errors.venue = d.mode === 'online' ? 'Add the platform or meeting link.' : 'Add the venue / location.';
  if (!d.organizer_name) errors.organizer_name = 'Add the organizer name.';
  if (!isEmail(d.contact_email)) errors.contact_email = 'Enter a valid contact email.';
  if (d.contact_phone && !isPhone(d.contact_phone)) errors.contact_phone = 'Enter a valid phone number or leave it blank.';
  if (d.promo_video && !videoEmbed(d.promo_video)) errors.promo_video = 'Paste a YouTube or Vimeo link, e.g. https://www.youtube.com/watch?v=...';
  return { errors, data: d };
}

const eventFormView = (res, status, extra) =>
  res.status(status).render('org/event-form', { categories: CATEGORIES, errors: {}, ...extra });

module.exports = (router) => {
  // ---------- Dashboard ----------
  router.get('/', (req, res) => {
    const orgId = req.org.id;
    const today = todayLocal();
    const counts = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'published' AND taken_down = 0 AND event_date >= @today THEN 1 ELSE 0 END) AS active
      FROM events WHERE org_id = @orgId`).get({ orgId, today });
    const totalRegs = db.prepare(`SELECT COUNT(*) c FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.org_id = ?`).get(orgId).c;
    const withCounts = `SELECT e.*, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS reg_count FROM events e`;
    const upcoming = db.prepare(`${withCounts} WHERE e.org_id = ? AND e.event_date >= ? ORDER BY e.event_date, e.start_time LIMIT 6`).all(orgId, today);
    const past = db.prepare(`${withCounts} WHERE e.org_id = ? AND e.event_date < ? ORDER BY e.event_date DESC LIMIT 6`).all(orgId, today);
    const recent = db.prepare(`
      SELECT r.id, r.name, r.email, r.reg_code, r.created_at, e.id AS event_id, e.name AS event_name, t.name AS ticket_name
      FROM registrations r JOIN events e ON e.id = r.event_id JOIN ticket_categories t ON t.id = r.ticket_id
      WHERE e.org_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 8`).all(orgId);
    res.render('org/dashboard', { totals: { events: counts.total, active: counts.active || 0, registrations: totalRegs }, upcoming, past, recent });
  });

  router.get('/events', (req, res) => {
    const events = db.prepare(`
      SELECT e.*, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS reg_count
      FROM events e WHERE e.org_id = ? ORDER BY e.event_date DESC, e.id DESC`).all(req.org.id);
    res.render('org/events', { events });
  });

  // ---------- Create ----------
  router.get('/events/new', (req, res) => {
    eventFormView(res, 200, { isEdit: false, values: { mode: 'offline', organizer_name: req.org.name, contact_email: req.org.email, contact_phone: req.org.phone } });
  });

  router.post('/events', imageFields, (req, res) => {
    const { errors, data } = validateEvent(req.body || {}, { isCreate: true });
    if (req.uploadError) errors.banner = req.uploadError;
    if (Object.keys(errors).length) {
      discardFiles(req);
      return eventFormView(res, 400, { isEdit: false, values: data, errors });
    }
    const banner = req.files && req.files.banner ? upload.publicPath(req.files.banner[0]) : null;
    const logo = req.files && req.files.logo ? upload.publicPath(req.files.logo[0]) : null;
    const gallery = ((req.files && req.files.gallery) || []).map(upload.publicPath);
    const id = createEvent(req.org.id, { ...data, promo_video: data.promo_video || null, banner, logo, gallery_json: JSON.stringify(gallery) });
    res.flash('success', 'Event created. Step 2: build your landing page.');
    res.redirect(`/org/events/${id}/page`);
  });

  // ---------- Overview ----------
  router.get('/events/:id', (req, res) => {
    const stats = getEventStats(req.event);
    const state = registrationState(req.event, stats);
    const fieldCount = db.prepare('SELECT COUNT(*) c FROM form_fields WHERE event_id = ?').get(req.event.id).c;

    // registrations per day for the last 14 days (bucketed in the app timezone)
    const days = [];
    for (let i = 13; i >= 0; i--) days.push(localYmd(new Date(Date.now() - i * 86400000).toISOString().slice(0, 19).replace('T', ' ')));
    const rows = db.prepare('SELECT created_at FROM registrations WHERE event_id = ? AND created_at >= ?')
      .all(req.event.id, localDayStartUtc(days[0]));
    const perDay = Object.fromEntries(days.map((d) => [d, 0]));
    rows.forEach((r) => { const k = localYmd(r.created_at); if (k in perDay) perDay[k]++; });
    const series = days.map((d) => ({ day: d, count: perDay[d] }));

    const publicUrl = `${req.protocol}://${req.get('host')}/event/${req.event.slug}`;
    res.render('org/event-overview', { stats, state, fieldCount, series, publicUrl, active: 'publish' });
  });

  // ---------- Edit ----------
  router.get('/events/:id/edit', (req, res) => {
    eventFormView(res, 200, { isEdit: true, values: req.event, active: 'details' });
  });

  router.post('/events/:id/edit', imageFields, (req, res) => {
    const { errors, data } = validateEvent(req.body || {}, { isCreate: false });
    if (req.uploadError) errors.banner = req.uploadError;

    // gallery = kept existing images + newly uploaded ones, at most MAX_GALLERY
    const existing = parseGallery(req.event.gallery_json);
    const removing = asArray((req.body || {}).remove_gallery).filter((p) => existing.includes(p));
    const kept = existing.filter((p) => !removing.includes(p));
    const added = ((req.files && req.files.gallery) || []).map(upload.publicPath);
    if (kept.length + added.length > MAX_GALLERY) errors.gallery = `A gallery can have at most ${MAX_GALLERY} images. Remove some first.`;

    if (Object.keys(errors).length) {
      discardFiles(req);
      return eventFormView(res, 400, { isEdit: true, values: { ...req.event, ...data }, errors, active: 'details' });
    }
    const banner = req.files && req.files.banner ? upload.publicPath(req.files.banner[0]) : req.event.banner;
    const logo = req.files && req.files.logo ? upload.publicPath(req.files.logo[0]) : req.event.logo;
    db.prepare(`UPDATE events SET name=@name, description=@description, category=@category, event_date=@event_date,
      start_time=@start_time, end_time=@end_time, mode=@mode, venue=@venue, organizer_name=@organizer_name,
      contact_email=@contact_email, contact_phone=@contact_phone, banner=@banner, logo=@logo,
      promo_video=@promo_video, gallery_json=@gallery_json,
      updated_at=datetime('now') WHERE id=@id AND org_id=@org_id`)
      .run({ ...data, promo_video: data.promo_video || null, gallery_json: JSON.stringify([...kept, ...added]), banner, logo, id: req.event.id, org_id: req.org.id });
    upload.removeUploads(removing);
    res.flash('success', 'Event details saved.');
    res.redirect(`/org/events/${req.event.id}`);
  });

  // ---------- Status actions ----------
  const back = (req, res, type, msg) => { res.flash(type, msg); res.redirect(`/org/events/${req.event.id}`); };
  const setStatus = (req, status) => db.prepare("UPDATE events SET status = ?, updated_at = datetime('now') WHERE id = ? AND org_id = ?").run(status, req.event.id, req.org.id);

  router.post('/events/:id/publish', (req, res) => {
    if (req.event.taken_down) return back(req, res, 'error', 'This event was taken down by the platform admin and cannot be published.');
    if (req.event.status === 'cancelled') return back(req, res, 'error', 'A cancelled event cannot be published again.');
    const tickets = db.prepare('SELECT COUNT(*) c FROM ticket_categories WHERE event_id = ?').get(req.event.id).c;
    if (!tickets) return back(req, res, 'error', 'Add at least one ticket category before publishing.');
    setStatus(req, 'published');
    back(req, res, 'success', 'Event published. Your public link is live.');
  });

  router.post('/events/:id/unpublish', (req, res) => {
    if (req.event.status === 'cancelled') return back(req, res, 'error', 'This event is cancelled.');
    setStatus(req, 'unpublished');
    back(req, res, 'success', 'Event unpublished. The public link now shows "not available".');
  });

  router.post('/events/:id/close', (req, res) => {
    db.prepare("UPDATE events SET reg_closed = 1, updated_at = datetime('now') WHERE id = ? AND org_id = ?").run(req.event.id, req.org.id);
    back(req, res, 'success', 'Registrations closed.');
  });

  router.post('/events/:id/reopen', (req, res) => {
    db.prepare("UPDATE events SET reg_closed = 0, updated_at = datetime('now') WHERE id = ? AND org_id = ?").run(req.event.id, req.org.id);
    back(req, res, 'success', 'Registrations reopened.');
  });

  router.post('/events/:id/cancel', (req, res) => {
    setStatus(req, 'cancelled');
    back(req, res, 'success', 'Event cancelled. The public page now shows a cancellation notice.');
  });

  router.post('/events/:id/delete', (req, res) => {
    if (str((req.body || {}).confirm_name, 120) !== req.event.name) {
      return back(req, res, 'error', 'Type the exact event name to confirm deletion.');
    }
    deleteEvent(req.event.id);
    res.flash('success', `"${req.event.name}" and its registrations were deleted.`);
    res.redirect('/org/events');
  });
};
