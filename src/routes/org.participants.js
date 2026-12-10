// Participant list (search + filters), single participant, CSV export.
const db = require('../db');
const { str, likeEscape } = require('../lib/validators');
const { isValidYmd, localDayStartUtc, localDayEndUtc, fmtDateTime } = require('../lib/time');
const { getTicketStats } = require('../lib/events');
const { displayValue } = require('../lib/formFields');
const path = require('path');
const { ATTACH_DIR, MIME_BY_EXT, STORED_RE } = require('../lib/attachments');

const PAGE_SIZE = 25;

function buildFilter(event, q) {
  const where = ['r.event_id = @eid'];
  const params = { eid: event.id };
  const search = str(q.q, 100);
  if (search) {
    where.push(`(r.name LIKE @like ESCAPE '\\' OR r.email LIKE @like ESCAPE '\\' OR r.phone LIKE @like ESCAPE '\\' OR r.reg_code LIKE @like ESCAPE '\\')`);
    params.like = `%${likeEscape(search)}%`;
  }
  if (/^\d+$/.test(q.ticket || '')) { where.push('r.ticket_id = @ticket'); params.ticket = Number(q.ticket); }
  if (isValidYmd(q.from)) { where.push('r.created_at >= @from'); params.from = localDayStartUtc(q.from); }
  if (isValidYmd(q.to)) { where.push('r.created_at <= @to'); params.to = localDayEndUtc(q.to); }
  return { where: where.join(' AND '), params };
}

// Spreadsheet apps execute cells starting with = + - @ as formulas: neutralise them (CSV injection).
// Plain phone/number-like text (digits, spaces, parentheses, hyphens, optional leading +) cannot
// call a function, so it is left untouched - otherwise every "+91 ..." phone would be corrupted.
const PHONE_LIKE = /^\+?[\d\s\-()]+$/;
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !PHONE_LIKE.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

module.exports = (router) => {
  router.get('/events/:id/participants', (req, res) => {
    const q = { q: str(req.query.q, 100), ticket: str(req.query.ticket, 10), from: str(req.query.from, 10), to: str(req.query.to, 10) };
    const { where, params } = buildFilter(req.event, q);
    const total = db.prepare(`SELECT COUNT(*) c FROM registrations r WHERE ${where}`).get(params).c;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(Math.max(1, parseInt(req.query.page, 10) || 1), pages);
    const rows = db.prepare(`
      SELECT r.id, r.name, r.email, r.phone, r.reg_code, r.created_at, t.name AS ticket_name
      FROM registrations r JOIN ticket_categories t ON t.id = r.ticket_id
      WHERE ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`).all(params);
    const overall = db.prepare('SELECT COUNT(*) c FROM registrations WHERE event_id = ?').get(req.event.id).c;
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
    res.render('org/participants', { rows, q, total, overall, page, pages, qs, tickets: getTicketStats(req.event.id), active: 'participants' });
  });

  router.get('/events/:id/participants.csv', (req, res) => {
    const q = { q: str(req.query.q, 100), ticket: str(req.query.ticket, 10), from: str(req.query.from, 10), to: str(req.query.to, 10) };
    const { where, params } = buildFilter(req.event, q);
    const rows = db.prepare(`
      SELECT r.*, t.name AS ticket_name FROM registrations r JOIN ticket_categories t ON t.id = r.ticket_id
      WHERE ${where} ORDER BY r.created_at, r.id`).all(params);

    // Columns: current form fields first (in form order), then fields that were removed later but have data.
    const columns = db.prepare('SELECT field_key, label, type FROM form_fields WHERE event_id = ? ORDER BY position, id').all(req.event.id)
      .map((f) => ({ key: f.field_key, label: f.label, type: f.type }));
    const hasPhoneField = columns.some((c) => c.type === 'phone'); // avoid a duplicate phone column
    const known = new Set(columns.map((c) => c.key));
    const parsed = rows.map((r) => ({ r, data: JSON.parse(r.data_json || '{}') }));
    for (const { data } of parsed) {
      for (const [key, v] of Object.entries(data)) if (!known.has(key)) { known.add(key); columns.push({ key, label: v.label }); }
    }

    const base = ['Registration ID', 'Registered at', 'Name', 'Email', ...(hasPhoneField ? [] : ['Phone']), 'Ticket'];
    const header = [...base, ...columns.map((c) => c.label)];
    const lines = [header.map(csvCell).join(',')];
    for (const { r, data } of parsed) {
      lines.push([r.reg_code, fmtDateTime(r.created_at), r.name, r.email, ...(hasPhoneField ? [] : [r.phone || '']), r.ticket_name,
        ...columns.map((c) => (data[c.key] ? displayValue(data[c.key].value) : ''))].map(csvCell).join(','));
    }
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${req.event.slug}-participants.csv"`,
    });
    res.send('﻿' + lines.join('\r\n')); // BOM so Excel opens UTF-8 correctly
  });

  // Private download of a file a participant attached. The event is already checked to belong to the
  // logged-in organization (router.param), and the registration must belong to that event.
  router.get('/events/:id/participants/:rid/files/:key', (req, res) => {
    const notFound = () => res.status(404).render('error', { status: 404, message: 'File not found.' });
    if (!/^\d+$/.test(req.params.rid) || !/^[a-z0-9_]{2,40}$/i.test(req.params.key)) return notFound();
    const reg = db.prepare('SELECT data_json FROM registrations WHERE id = ? AND event_id = ?').get(Number(req.params.rid), req.event.id);
    if (!reg) return notFound();
    const entry = JSON.parse(reg.data_json || '{}')[req.params.key];
    if (!entry || entry.type !== 'file' || !STORED_RE.test(entry.file || '')) return notFound();
    const ext = path.extname(entry.file);
    res.set({ 'Content-Type': MIME_BY_EXT[ext], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    res.download(path.join(ATTACH_DIR, entry.file), entry.value || 'attachment', (err) => {
      if (err && !res.headersSent) notFound();
    });
  });

  router.get('/events/:id/participants/:rid', (req, res) => {
    if (!/^\d+$/.test(req.params.rid)) return res.status(404).render('error', { status: 404, message: 'Participant not found.' });
    // scoped by event_id, and the event itself is already scoped to this org
    const reg = db.prepare(`SELECT r.*, t.name AS ticket_name FROM registrations r JOIN ticket_categories t ON t.id = r.ticket_id
                            WHERE r.id = ? AND r.event_id = ?`).get(Number(req.params.rid), req.event.id);
    if (!reg) return res.status(404).render('error', { status: 404, message: 'Participant not found.' });
    const data = JSON.parse(reg.data_json || '{}');
    res.render('org/participant', { reg, answers: Object.entries(data).map(([key, v]) => ({ key, ...v })), displayValue, active: 'participants' });
  });
};
