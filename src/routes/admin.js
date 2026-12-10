// Platform admin (bonus): separate login + cookie, completely independent of organization accounts.
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { login, logout, requireAdmin, authLimiter } = require('../middleware/auth');
const { str } = require('../lib/validators');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin');
  res.render('admin/login', { error: null, email: '' });
});

router.post('/login', authLimiter, async (req, res) => {
  const email = str((req.body || {}).email, 254).toLowerCase();
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(email);
  const ok = await bcrypt.compare(password, admin ? admin.password_hash : DUMMY_HASH);
  if (!admin || !ok) return res.status(401).render('admin/login', { error: 'Invalid email or password.', email });
  login(res, 'admin_token', 'admin', admin.id);
  res.redirect('/admin');
});

router.post('/logout', (req, res) => {
  logout(res, 'admin_token');
  res.redirect('/admin/login');
});

router.use(requireAdmin);

router.get('/', (req, res) => {
  const totals = {
    orgs: db.prepare('SELECT COUNT(*) c FROM organizations').get().c,
    activeOrgs: db.prepare('SELECT COUNT(*) c FROM organizations WHERE is_active = 1').get().c,
    events: db.prepare('SELECT COUNT(*) c FROM events').get().c,
    published: db.prepare("SELECT COUNT(*) c FROM events WHERE status = 'published' AND taken_down = 0").get().c,
    registrations: db.prepare('SELECT COUNT(*) c FROM registrations').get().c,
  };
  const orgs = db.prepare(`
    SELECT o.*, (SELECT COUNT(*) FROM events e WHERE e.org_id = o.id) AS event_count,
           (SELECT COUNT(*) FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.org_id = o.id) AS reg_count
    FROM organizations o ORDER BY o.created_at DESC, o.id DESC`).all();
  const events = db.prepare(`
    SELECT e.*, o.name AS org_name, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS reg_count
    FROM events e JOIN organizations o ON o.id = e.org_id ORDER BY e.created_at DESC, e.id DESC`).all();
  res.render('admin/dashboard', { totals, orgs, events });
});

router.post('/orgs/:id/toggle', (req, res) => {
  const org = /^\d+$/.test(req.params.id) ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(Number(req.params.id)) : null;
  if (!org) return res.status(404).render('error', { status: 404, message: 'Organization not found.' });
  db.prepare('UPDATE organizations SET is_active = ? WHERE id = ?').run(org.is_active ? 0 : 1, org.id);
  res.flash('success', `${org.name} ${org.is_active ? 'deactivated' : 'activated'}.`);
  res.redirect('/admin');
});

router.post('/events/:id/takedown', (req, res) => {
  const ev = /^\d+$/.test(req.params.id) ? db.prepare('SELECT * FROM events WHERE id = ?').get(Number(req.params.id)) : null;
  if (!ev) return res.status(404).render('error', { status: 404, message: 'Event not found.' });
  db.prepare('UPDATE events SET taken_down = ? WHERE id = ?').run(ev.taken_down ? 0 : 1, ev.id);
  res.flash('success', `"${ev.name}" ${ev.taken_down ? 'restored' : 'taken down'}.`);
  res.redirect('/admin');
});

module.exports = router;
