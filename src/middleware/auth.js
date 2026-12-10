// JWT-in-httpOnly-cookie sessions. Organizations and the platform admin use different cookies,
// so being logged in as one never grants anything on the other side.
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { isProd, isTest } = require('../config');

const secret = () => process.env.JWT_SECRET;
const MAX_AGE = 7 * 24 * 3600 * 1000;

const cookieOpts = () => ({ httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: MAX_AGE });

function login(res, cookieName, role, id) {
  const token = jwt.sign({ sub: id, role }, secret(), { expiresIn: '7d' });
  res.cookie(cookieName, token, cookieOpts());
}
const logout = (res, cookieName) => res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', secure: isProd });

function readToken(req, cookieName, role) {
  const raw = req.cookies && req.cookies[cookieName];
  if (!raw) return null;
  try {
    const p = jwt.verify(raw, secret());
    return p.role === role ? p : null;
  } catch (_) { return null; }
}

// Runs on every request: attaches req.org / req.admin if the cookie is valid AND the account is
// still active (so deactivating an org takes effect immediately, not when the token expires).
function loadSessions(req, res, next) {
  const o = readToken(req, 'org_token', 'org');
  if (o) req.org = db.prepare('SELECT * FROM organizations WHERE id = ? AND is_active = 1').get(o.sub) || null;
  const a = readToken(req, 'admin_token', 'admin');
  if (a) req.admin = db.prepare('SELECT id, email FROM admins WHERE id = ?').get(a.sub) || null;
  res.locals.currentOrg = req.org || null;
  res.locals.currentAdmin = req.admin || null;
  next();
}

const wantsJson = (req) => req.is('json') || (req.get('accept') || '').includes('application/json');

function requireOrg(req, res, next) {
  if (req.org) return next();
  if (wantsJson(req)) return res.status(401).json({ error: 'Please log in again.' });
  res.flash('error', 'Please log in to continue.');
  res.redirect('/login');
}

function requireAdmin(req, res, next) {
  if (req.admin) return next();
  res.redirect('/admin/login');
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  skip: () => isTest,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

const registerLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  skip: () => isTest,
  message: 'Too many registration attempts. Please wait a few minutes and try again.',
});

module.exports = { login, logout, loadSessions, requireOrg, requireAdmin, authLimiter, registerLimiter, wantsJson };
