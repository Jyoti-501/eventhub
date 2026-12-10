// multer for the public registration form. Only files for fields the organizer defined as
// "File upload" are accepted; everything else is dropped without touching the disk.
const multer = require('multer');
const crypto = require('crypto');
const db = require('../db');
const { ATTACH_DIR, MAX_BYTES, MAX_FILE_FIELDS, TYPES, hasValidSignature } = require('../lib/attachments');
const fs = require('fs');

const WRONG_TYPE = 'Upload a PDF, PNG, JPG or DOCX file.';

const mw = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, ATTACH_DIR),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + TYPES[file.mimetype].ext),
  }),
  limits: { fileSize: MAX_BYTES, files: MAX_FILE_FIELDS, fields: 80, fieldSize: 100 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!req.allowedFileFields.has(file.fieldname)) return cb(null, false); // not a file field of this event: ignore
    if (!TYPES[file.mimetype]) { const e = new Error(WRONG_TYPE); e.field = file.fieldname; return cb(e); }
    cb(null, true);
  },
}).any();

/** Step 1: which "field_<key>" names may carry a file for this event? Step 2: run multer. */
function registrationUploads(req, res, next) {
  const allowed = new Set();
  const ev = db.prepare("SELECT id FROM events WHERE slug = ? AND status IN ('published','cancelled')").get(req.params.slug);
  if (ev) {
    db.prepare("SELECT field_key FROM form_fields WHERE event_id = ? AND type = 'file'").all(ev.id)
      .forEach((f) => allowed.add('field_' + f.field_key));
  }
  req.allowedFileFields = allowed;
  if (!(req.headers['content-type'] || '').startsWith('multipart/form-data')) return next();

  mw(req, res, (err) => {
    req.attached = {}; // field key -> multer file (validated)
    if (err) {
      req.uploadError = {
        field: err.field ? String(err.field).replace(/^field_/, '') : null,
        message: err.code === 'LIMIT_FILE_SIZE' ? 'Files must be 5 MB or smaller.' : err.code === 'LIMIT_FILE_COUNT' ? 'Too many files.' : err.message,
      };
    }
    for (const f of req.files || []) {
      const key = f.fieldname.replace(/^field_/, '');
      if (!hasValidSignature(f.path, f.mimetype)) {
        req.uploadError = { field: key, message: 'That file does not look like a real ' + TYPES[f.mimetype].ext.slice(1).toUpperCase() + '.' };
      } else {
        req.attached[key] = f;
      }
    }
    // helper for the route: delete everything uploaded in this request
    req.discardUploads = () => (req.files || []).forEach((f) => { try { fs.unlinkSync(f.path); } catch { /* already gone */ } });
    next();
  });
}

module.exports = { registrationUploads };
