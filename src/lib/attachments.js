// Files that visitors attach to a registration (the "File upload" form field).
// These can hold personal documents (resumes, ID proofs), so unlike event images they are NOT served
// from the public /uploads folder. They live in a separate private folder and are only handed out
// through an organizer-only route that checks the event belongs to the logged-in organization.
const fs = require('fs');
const path = require('path');

const ATTACH_DIR = process.env.ATTACH_DIR || path.join(__dirname, '..', '..', 'data', 'attachments');
fs.mkdirSync(ATTACH_DIR, { recursive: true });

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILE_FIELDS = 3;
const TYPES = {
  'application/pdf': { ext: '.pdf', magic: (h) => h.startsWith('25504446') },
  'image/png': { ext: '.png', magic: (h) => h.startsWith('89504e47') },
  'image/jpeg': { ext: '.jpg', magic: (h) => h.startsWith('ffd8ff') },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: '.docx', magic: (h) => h.startsWith('504b0304') },
};
const MIME_BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([mime, t]) => [t.ext, mime]));
const STORED_RE = /^[a-f0-9]{24}\.(pdf|png|jpg|docx)$/;

function hasValidSignature(filePath, mime) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(8);
  fs.readSync(fd, buf, 0, 8, 0);
  fs.closeSync(fd);
  return !!TYPES[mime] && TYPES[mime].magic(buf.toString('hex'));
}

/** A safe display name: no path parts, no odd characters, never empty. */
function cleanName(original) {
  const base = path.basename(String(original || '')).normalize('NFKC');
  const cleaned = base.replace(/[^\p{L}\p{N} ._()-]/gu, '').replace(/^\.+/, '').trim().slice(0, 100);
  return cleaned || 'attachment';
}

function removeStored(names) {
  for (const n of names || []) if (typeof n === 'string' && STORED_RE.test(n)) try { fs.unlinkSync(path.join(ATTACH_DIR, n)); } catch { /* already gone */ }
}

module.exports = { ATTACH_DIR, MAX_BYTES, MAX_FILE_FIELDS, TYPES, MIME_BY_EXT, STORED_RE, hasValidSignature, cleanName, removeStored };
