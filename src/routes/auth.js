const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const db = require('../db');
const { login, logout, authLimiter } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { isEmail, isPhone, str } = require('../lib/validators');

const router = express.Router();

// Compared against when the email is unknown so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

router.get('/signup', (req, res) => {
  if (req.org) return res.redirect('/org');
  res.render('auth/signup', { values: {}, errors: {} });
});

router.post('/signup', authLimiter, upload.single('logo'), async (req, res) => {
  const b = req.body || {};
  const values = { name: str(b.name, 100), email: str(b.email, 254).toLowerCase(), phone: str(b.phone, 25), description: str(b.description, 1000) };
  const errors = {};
  if (values.name.length < 2) errors.name = 'Enter your organization name (at least 2 characters).';
  if (!isEmail(values.email)) errors.email = 'Enter a valid email address.';
  if (!isPhone(values.phone)) errors.phone = 'Enter a valid phone number.';
  const password = typeof b.password === 'string' ? b.password : '';
  if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    errors.password = 'Use 8-72 characters with at least one letter and one number.';
  } else if (password !== b.confirm_password) {
    errors.confirm_password = 'Passwords do not match.';
  }
  if (req.uploadError) errors.logo = req.uploadError;
  if (!errors.email && db.prepare('SELECT 1 FROM organizations WHERE email = ?').get(values.email)) {
    errors.email = 'An account with this email already exists.';
  }

  if (Object.keys(errors).length) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).render('auth/signup', { values, errors });
  }

  const hash = await bcrypt.hash(password, 10);
  const info = db.prepare(`INSERT INTO organizations (name, email, phone, password_hash, logo, description)
                           VALUES (?, ?, ?, ?, ?, ?)`)
    .run(values.name, values.email, values.phone, hash, req.file ? upload.publicPath(req.file) : null, values.description || null);
  login(res, 'org_token', 'org', info.lastInsertRowid);
  res.flash('success', `Welcome, ${values.name}! Create your first event to get started.`);
  res.redirect('/org');
});

router.get('/login', (req, res) => {
  if (req.org) return res.redirect('/org');
  res.render('auth/login', { values: {}, error: null });
});

router.post('/login', authLimiter, async (req, res) => {
  const b = req.body || {};
  const email = str(b.email, 254).toLowerCase();
  const password = typeof b.password === 'string' ? b.password : '';
  const org = db.prepare('SELECT * FROM organizations WHERE email = ?').get(email);
  const ok = await bcrypt.compare(password, org ? org.password_hash : DUMMY_HASH);
  if (!org || !ok) return res.status(401).render('auth/login', { values: { email }, error: 'Invalid email or password.' });
  if (!org.is_active) {
    return res.status(403).render('auth/login', { values: { email }, error: 'This account has been deactivated. Please contact the platform admin.' });
  }
  login(res, 'org_token', 'org', org.id);
  res.redirect('/org');
});

router.post('/logout', (req, res) => {
  logout(res, 'org_token');
  res.redirect('/');
});

module.exports = router;
