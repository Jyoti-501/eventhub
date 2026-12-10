require('./src/config');
const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');

const db = require('./src/db');
const { port, isProd } = require('./src/config');
const { loadSessions } = require('./src/middleware/auth');
const { UPLOAD_DIR } = require('./src/middleware/upload');
const time = require('./src/lib/time');
const { safeJson } = require('./src/lib/validators');
const { hasContent, SECTION_DEFS } = require('./src/lib/pageSchema');
const { TYPE_LABELS } = require('./src/lib/formFields');
const ui = require('./src/lib/ui');

const app = express();
app.set('trust proxy', 1); // behind Render/Railway/Heroku style proxies
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');

app.use(helmet({
  // no-referrer would make browsers send "Origin: null" on form posts, which our CSRF check rejects
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  contentSecurityPolicy: {
    directives: {
      'default-src': ["'self'"],
      'img-src': ["'self'", 'data:', 'https:'],
      'style-src': ["'self'", "'unsafe-inline'"],
      'font-src': ["'self'"],
      'script-src': ["'self'"],
      'frame-src': ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'],
      'form-action': ["'self'"],
      'upgrade-insecure-requests': null,
    },
  },
}));

app.use(express.static(path.join(__dirname, 'public'), { maxAge: isProd ? '1d' : 0 }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// CSRF defence: cookies are SameSite=Lax, and on top of that any state-changing request that
// carries an Origin header must come from our own host.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) return res.status(403).send('Cross-site request blocked.');
    } catch (_) {
      return res.status(403).send('Bad origin.');
    }
  }
  next();
});

// One-request "flash" messages (success / error banners) carried in a short-lived cookie.
app.use((req, res, next) => {
  res.locals.flash = null;
  const raw = req.cookies.flash;
  if (raw) {
    try { res.locals.flash = JSON.parse(raw); } catch (_) { /* ignore */ }
    res.clearCookie('flash');
  }
  res.flash = (type, msg) => res.cookie('flash', JSON.stringify({ type, msg }), { httpOnly: true, sameSite: 'lax', maxAge: 60000 });
  next();
});

app.use(loadSessions);

// helpers available in every view
Object.assign(app.locals, {
  fmtDate: time.fmtDate, fmtTime: time.fmtTime, fmtDateTime: time.fmtDateTime, safeJson, hasContent,
  SECTION_DEFS, TYPE_LABELS, todayLocal: time.todayLocal, icon: ui.icon, dateStub: ui.dateStub, artFor: ui.artFor,
});

app.use(require('./src/routes/public'));
app.use(require('./src/routes/auth'));
app.use('/org', require('./src/routes/org'));
app.use('/admin', require('./src/routes/admin'));

app.use((req, res) => res.status(404).render('error', { status: 404, message: 'We could not find that page.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || err.statusCode || 500;
  const wantsJson = req.is('json') || (req.get('accept') || '').includes('application/json');
  const message = status < 500 || !isProd ? err.message : 'Something went wrong on our side. Please try again.';
  if (wantsJson) return res.status(status).json({ error: message });
  res.status(status).render('error', { status, message });
});

// Optional: create the platform admin from env vars on boot.
function ensureAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return;
  const existing = db.prepare('SELECT id FROM admins WHERE email = ?').get(ADMIN_EMAIL.toLowerCase());
  if (!existing) {
    db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(ADMIN_EMAIL.toLowerCase(), bcrypt.hashSync(ADMIN_PASSWORD, 10));
    console.log(`[admin] created admin ${ADMIN_EMAIL}`);
  }
}
ensureAdmin();
if (process.env.SEED_ON_START === 'true') require('./scripts/seed').seed();

if (require.main === module) {
  app.listen(port, () => console.log(`EventHub running on http://localhost:${port}`));
}

module.exports = app;
