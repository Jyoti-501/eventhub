// Image uploads: local disk storage. Defence in depth:
//  1. MIME allow-list (no SVG - it can carry scripts)   2. 3 MB size cap
//  3. random server-chosen filename                     4. magic-byte check of the real content
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + EXT[file.mimetype]),
});

const upload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024, files: 8, fields: 60, fieldSize: 100 * 1024 },
  fileFilter: (req, file, cb) =>
    EXT[file.mimetype] ? cb(null, true) : cb(new Error('Only PNG, JPG, WebP or GIF images are allowed.')),
});

function looksLikeImage(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(12);
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  const hex = buf.toString('hex');
  return (
    hex.startsWith('89504e47') ||                         // PNG
    hex.startsWith('ffd8ff') ||                           // JPEG
    hex.startsWith('47494638') ||                         // GIF
    (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') // WebP
  );
}

const publicPath = (file) => '/uploads/' + file.filename;

/** Wraps multer so errors become req.uploadError (the route decides how to show them). */
function handle(mw) {
  return (req, res, next) => {
    mw(req, res, (err) => {
      if (err) {
        req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'Images must be 3 MB or smaller.' : err.message;
      }
      const files = req.file ? [req.file] : Object.values(req.files || {}).flat();
      for (const f of files) {
        if (!looksLikeImage(f.path)) {
          req.uploadError = 'That file is not a valid image.';
          fs.unlink(f.path, () => {});
          if (req.files) for (const k of Object.keys(req.files)) req.files[k] = req.files[k].filter((x) => x !== f);
          if (req.file === f) req.file = undefined;
        }
      }
      next();
    });
  };
}

const fields = (spec) => handle(upload.fields(spec));
const single = (name) => handle(upload.single(name));

/** Delete uploaded files we own (by public path such as /uploads/abc.png). Never touches anything else. */
function removeUploads(paths) {
  for (const p of paths || []) {
    if (typeof p === 'string' && /^\/uploads\/[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(p)) {
      try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(p))); } catch { /* already gone */ }
    }
  }
}

module.exports = { UPLOAD_DIR, fields, single, publicPath, removeUploads };
