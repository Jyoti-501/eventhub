// Everything a visitor can do without logging in: browse, open an event page, register, view ticket.
const express = require('express');
const QRCode = require('qrcode');
const db = require('../db');
const { registerLimiter } = require('../middleware/auth');
const { str, isEmail } = require('../lib/validators');
const { todayLocal } = require('../lib/time');
const { registerTx, RegistrationError } = require('../lib/events');
const { validateSubmission } = require('../lib/formFields');
const { loadEventPageData } = require('../lib/render');
const { sendRegistrationEmail } = require('../lib/mailer');
const { registrationUploads } = require('../middleware/attachments');
const { baseUrl } = require('../config');

const router = express.Router();

const notFound = (res, message = 'We could not find that page.') => res.status(404).render('error', { status: 404, message });

// An event is publicly visible only if it is published (or cancelled, to show a notice),
// not taken down by the admin and its organization is still active.
function getPublicEvent(slug) {
  return db.prepare(`
    SELECT e.* FROM events e JOIN organizations o ON o.id = e.org_id
    WHERE e.slug = ? AND e.taken_down = 0 AND o.is_active = 1 AND e.status IN ('published', 'cancelled')`).get(slug);
}

const origin = (req) => baseUrl || `${req.protocol}://${req.get('host')}`;

router.get('/', (req, res) => {
  const events = db.prepare(`
    SELECT e.slug, e.name, e.event_date, e.start_time, e.mode, e.venue, e.category, e.banner, o.name AS org_name
    FROM events e JOIN organizations o ON o.id = e.org_id
    WHERE e.status = 'published' AND e.taken_down = 0 AND o.is_active = 1 AND e.event_date >= ?
    ORDER BY e.event_date, e.start_time LIMIT 12`).all(todayLocal());
  res.render('home', { events });
});

router.get('/event/:slug', (req, res) => {
  const event = getPublicEvent(req.params.slug);
  if (!event) return notFound(res, 'This event does not exist or is not available.');
  res.render('public/event', { ...loadEventPageData(event), preview: false, values: {}, errors: {}, formError: null });
});

router.post('/event/:slug/register', registerLimiter, registrationUploads, (req, res) => {
  // Anything uploaded with a request that does not end in a saved registration is deleted again.
  const discard = () => { if (req.discardUploads) req.discardUploads(); };
  const event = getPublicEvent(req.params.slug);
  if (!event) { discard(); return notFound(res, 'This event does not exist or is not available.'); }
  const data = loadEventPageData(event);
  const b = req.body || {};
  const hasFileField = data.fields.some((f) => f.type === 'file');
  const rerender = (status, errors, formError) => {
    discard();
    // browsers cannot refill a file input, so say so when the form comes back
    const hint = hasFileField && Object.keys(errors).length ? ' Please choose your file again.' : '';
    return res.status(status).render('public/event', { ...data, preview: false, values: b, errors, formError: formError && formError + hint });
  };

  if (req.uploadError) {
    const { field, message } = req.uploadError;
    return field && data.fields.some((f) => f.key === field)
      ? rerender(422, { [field]: message }, 'Please fix the highlighted fields.')
      : rerender(422, {}, message);
  }

  if (!data.state.open) return rerender(409, {}, data.state.message);

  const errors = {};
  const name = str(b.full_name, 100);
  const email = str(b.email, 254).toLowerCase();
  const ticketId = /^\d+$/.test(b.ticket || '') ? Number(b.ticket) : null;
  if (name.length < 2) errors.full_name = 'Enter your full name.';
  if (!isEmail(email)) errors.email = 'Enter a valid email address.';
  if (!ticketId || !data.stats.tickets.some((t) => t.id === ticketId)) errors.ticket = 'Choose a ticket category.';
  const sub = validateSubmission(data.fields, b, req.attached || {});
  Object.assign(errors, sub.errors);
  if (Object.keys(errors).length) return rerender(422, errors, 'Please fix the highlighted fields.');

  const phoneField = data.fields.find((f) => f.type === 'phone');
  const phone = phoneField ? sub.values[phoneField.key].value : '';

  let result;
  try {
    result = registerTx(event.id, ticketId, { name, email, phone }, sub.values);
  } catch (e) {
    if (!(e instanceof RegistrationError)) discard();
    if (e instanceof RegistrationError) {
      const field = e.code === 'duplicate' ? { email: e.message } : e.code === 'ticket_full' || e.code === 'ticket' ? { ticket: e.message } : {};
      return rerender(409, field, e.message);
    }
    throw e;
  }

  // Email failure must never undo a successful registration.
  sendRegistrationEmail({
    to: email, name, event, ticketName: result.ticket.name, code: result.code,
    ticketUrl: `${origin(req)}/ticket/${result.code}`,
  }).catch((err) => console.error('[mail] failed:', err.message));

  res.redirect(`/registration/${result.code}`);
});

function getRegistration(code) {
  if (!/^REG-[A-Z0-9]{10}$/.test(code)) return null;
  return db.prepare(`
    SELECT r.*, t.name AS ticket_name, e.name AS event_name, e.slug, e.event_date, e.start_time, e.end_time,
           e.mode, e.venue, e.banner, e.logo, e.category, e.status, o.name AS org_name
    FROM registrations r JOIN ticket_categories t ON t.id = r.ticket_id JOIN events e ON e.id = r.event_id
    JOIN organizations o ON o.id = e.org_id
    WHERE r.reg_code = ? AND e.taken_down = 0`).get(code);
}

router.get('/registration/:code', (req, res) => {
  const reg = getRegistration(req.params.code);
  if (!reg) return notFound(res, 'Registration not found.');
  res.render('public/confirmation', { reg });
});

router.get('/ticket/:code', (req, res) => {
  const reg = getRegistration(req.params.code);
  if (!reg) return notFound(res, 'Ticket not found.');
  res.render('public/ticket', { reg });
});

router.get('/ticket/:code/qr.png', async (req, res) => {
  const reg = getRegistration(req.params.code);
  if (!reg) return res.status(404).end();
  const png = await QRCode.toBuffer(reg.reg_code, { width: 360, margin: 2 });
  res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
  res.send(png);
});

module.exports = router;
