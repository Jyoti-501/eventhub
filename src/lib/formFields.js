// Registration form: field definitions (builder side) and submission validation (public side).
const { isEmail, isPhone, str } = require('./validators');
const { isValidYmd } = require('./time');

const { MAX_FILE_FIELDS, cleanName } = require('./attachments');

const TYPES = ['text', 'textarea', 'email', 'phone', 'number', 'dropdown', 'radio', 'checkbox', 'date', 'file'];
const TYPE_LABELS = {
  text: 'Short text', textarea: 'Long text', email: 'Email', phone: 'Phone', number: 'Number',
  dropdown: 'Dropdown', radio: 'Radio buttons', checkbox: 'Checkboxes', date: 'Date', file: 'File upload',
};
const CHOICE = ['dropdown', 'radio', 'checkbox'];

// One-click suggestions in the builder.
const PRESETS = [
  { label: 'Phone number', type: 'phone', required: true },
  { label: 'College / University', type: 'text' },
  { label: 'Course / Branch', type: 'text' },
  { label: 'Year of study', type: 'dropdown', options: ['1st year', '2nd year', '3rd year', '4th year', 'Other'] },
  { label: 'Company', type: 'text' },
  { label: 'Designation', type: 'text' },
  { label: 'Age', type: 'number', min: 10, max: 100 },
  { label: 'Gender', type: 'radio', options: ['Male', 'Female', 'Other', 'Prefer not to say'] },
  { label: 'Address', type: 'textarea' },
];

const DEFAULT_FIELDS = [
  { key: 'phone', label: 'Phone number', type: 'phone', required: true, options: [], min: null, max: null },
  { key: 'college', label: 'College / Company', type: 'text', required: false, options: [], min: null, max: null },
];

const KEY_RE = /^[a-z0-9_]{2,40}$/i;

const numOrNull = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** Validate + normalise the field list sent by the form builder. */
function sanitizeFieldDefs(input) {
  if (!Array.isArray(input)) return { error: 'Invalid form data.' };
  if (input.length > 30) return { error: 'A form can have at most 30 fields.' };
  const seen = new Set();
  const fields = [];
  for (const [i, raw] of input.entries()) {
    const label = str(raw && raw.label, 100);
    if (!label) return { error: `Field ${i + 1} needs a label.` };
    const type = raw.type;
    if (!TYPES.includes(type)) return { error: `"${label}" has an invalid field type.` };
    const key = KEY_RE.test(raw.key || '') ? raw.key : null;
    if (!key) return { error: `"${label}" has an invalid key.` };
    if (seen.has(key)) return { error: 'Duplicate field detected. Reload the page and try again.' };
    seen.add(key);

    let options = [];
    if (CHOICE.includes(type)) {
      options = [...new Set((Array.isArray(raw.options) ? raw.options : []).map((o) => str(o, 100)).filter(Boolean))];
      if (options.length < 1) return { error: `"${label}" needs at least one option.` };
      if (options.length > 30) return { error: `"${label}" can have at most 30 options.` };
    }

    let min = null, max = null;
    if (type === 'text' || type === 'textarea') {
      min = numOrNull(raw.min); max = numOrNull(raw.max);
      if (min !== null && (!Number.isInteger(min) || min < 0)) return { error: `"${label}": minimum length must be a whole number.` };
      if (max !== null && (!Number.isInteger(max) || max < 1 || max > 5000)) return { error: `"${label}": maximum length must be between 1 and 5000.` };
    } else if (type === 'number') {
      min = numOrNull(raw.min); max = numOrNull(raw.max);
    }
    if (min !== null && max !== null && min > max) return { error: `"${label}": minimum cannot be greater than maximum.` };

    fields.push({ key, label, type, required: !!raw.required, options, min, max });
  }
  if (fields.filter((f) => f.type === 'file').length > MAX_FILE_FIELDS) return { error: `A form can have at most ${MAX_FILE_FIELDS} file upload fields.` };
  return { fields };
}

/** Rows from the DB -> the shape used by views/validation. */
function hydrate(rows) {
  return rows.map((r) => ({
    key: r.field_key, label: r.label, type: r.type, required: !!r.required,
    options: r.options_json ? JSON.parse(r.options_json) : [], min: r.min_val, max: r.max_val,
  }));
}

const asArray = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/**
 * Validate a public submission against the event's form definition.
 * Input names are "field_<key>". Returns { errors: {key: msg}, values: {key: {label,type,value}} }.
 */
function validateSubmission(fields, body, attached = {}) {
  const errors = {};
  const values = {};
  for (const f of fields) {
    const raw = body['field_' + f.key];
    let value;

    if (f.type === 'file') {
      const file = attached[f.key];
      if (!file) {
        if (f.required) errors[f.key] = 'Please attach a file.';
        values[f.key] = { label: f.label, type: f.type, value: '' };
      } else {
        // value = the visitor's file name (what lists and the CSV show); file = the private stored name
        values[f.key] = { label: f.label, type: f.type, value: cleanName(file.originalname), file: file.filename, size: file.size };
      }
      continue;
    }

    if (f.type === 'checkbox') {
      const picked = asArray(raw).map((v) => str(v, 100)).filter(Boolean);
      if (picked.some((v) => !f.options.includes(v))) errors[f.key] = 'Please choose from the listed options.';
      else if (f.required && picked.length === 0) errors[f.key] = 'Select at least one option.';
      value = [...new Set(picked)];
    } else {
      const v = typeof raw === 'string' ? raw.trim() : '';
      value = v;
      if (!v) {
        if (f.required) errors[f.key] = 'This field is required.';
      } else {
        const msg = checkValue(f, v);
        if (msg) errors[f.key] = msg;
      }
    }
    values[f.key] = { label: f.label, type: f.type, value };
  }
  return { errors, values };
}

function checkValue(f, v) {
  switch (f.type) {
    case 'text':
    case 'textarea': {
      const max = f.max ?? (f.type === 'text' ? 255 : 5000);
      if (v.length > max) return `Must be at most ${max} characters.`;
      if (f.min !== null && v.length < f.min) return `Must be at least ${f.min} characters.`;
      return null;
    }
    case 'email': return isEmail(v) ? null : 'Enter a valid email address.';
    case 'phone': return isPhone(v) ? null : 'Enter a valid phone number (7-15 digits).';
    case 'number': {
      const n = Number(v);
      if (!Number.isFinite(n)) return 'Enter a valid number.';
      if (f.min !== null && n < f.min) return `Must be at least ${f.min}.`;
      if (f.max !== null && n > f.max) return `Must be at most ${f.max}.`;
      return null;
    }
    case 'dropdown':
    case 'radio': return f.options.includes(v) ? null : 'Please choose from the listed options.';
    case 'date': return isValidYmd(v) ? null : 'Enter a valid date.';
    default: return 'Unsupported field.';
  }
}

const displayValue = (v) => (Array.isArray(v) ? v.join(', ') : v ?? '');

module.exports = {
  TYPES, TYPE_LABELS, CHOICE, PRESETS, DEFAULT_FIELDS,
  sanitizeFieldDefs, hydrate, validateSubmission, displayValue,
};
