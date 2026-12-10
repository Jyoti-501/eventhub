// Small shared validators used by every form (server-side validation is the source of truth;
// the HTML attributes in the views just give users faster feedback).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9\s\-()]{7,20}$/;

const isEmail = (s) => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s);
function isPhone(s) {
  if (typeof s !== 'string' || !PHONE_RE.test(s)) return false;
  const digits = s.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

const str = (v, max = 255) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Allow only our own uploads or http(s) links. Blocks javascript:, data: etc.
function safeUrl(u, { allowUpload = true } = {}) {
  const s = str(u, 500);
  if (!s) return '';
  if (allowUpload && /^\/uploads\/[A-Za-z0-9._-]+$/.test(s)) return s;
  try {
    const url = new URL(s);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch (_) { /* fallthrough */ }
  return '';
}

const safeUploadOnly = (u) => (/^\/uploads\/[A-Za-z0-9._-]+$/.test(u || '') ? u : '');

// JSON that is safe to embed inside <script type="application/json"> ... </script>
function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// Escape % and _ so user search text is matched literally in LIKE ... ESCAPE '\'
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

module.exports = { isEmail, isPhone, str, safeUrl, safeUploadOnly, safeJson, likeEscape };
