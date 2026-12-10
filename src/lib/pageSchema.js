// Landing page model. A page = template + theme + headline/tagline + ordered sections.
// SECTION_DEFS is the single source of truth: it drives (1) server-side sanitising,
// (2) the builder UI (sent to the browser as JSON) and (3) "does this section have content?".
const { str, safeUrl, isEmail } = require('./validators');
const crypto = require('crypto');

const TEMPLATES = [
  { id: 'classic', name: 'Classic', desc: 'Full-width banner with the title on top' },
  { id: 'modern', name: 'Modern', desc: 'Split hero with image beside the title' },
  { id: 'bold', name: 'Bold', desc: 'Dark hero, huge type, loud colors' },
];

// All fonts are self-hosted in /public/fonts (see public/css/fonts.css).
const FONTS = ['Bricolage Grotesque', 'Figtree', 'Inter', 'Space Grotesk', 'Poppins', 'Merriweather', 'DM Serif Display'];

const DEFAULT_THEME = { primary: '#5b2eff', accent: '#ffb400', background: '#ffffff', text: '#14123b', font: 'Bricolage Grotesque' };

// One-click colour sets in the builder. Each is a complete, readable combination.
const PALETTES = [
  { name: 'Ultraviolet', primary: '#5b2eff', accent: '#ffb400', background: '#ffffff', text: '#14123b' },
  { name: 'Sunset', primary: '#ff5a36', accent: '#ffc857', background: '#fffaf5', text: '#2b1308' },
  { name: 'Ocean', primary: '#0b6fd6', accent: '#19d3a2', background: '#f4faff', text: '#07213d' },
  { name: 'Forest', primary: '#14795a', accent: '#f4b942', background: '#f6fbf8', text: '#0d2b21' },
  { name: 'Rose', primary: '#d6246e', accent: '#7c4dff', background: '#fff7fa', text: '#3a0f23' },
  { name: 'Night', primary: '#8b5cf6', accent: '#19d3a2', background: '#0f0d2e', text: '#f3f0ff' },
];

// field types: text | textarea | url | image | email
const SECTION_DEFS = {
  about: { label: 'About the Event', fields: [{ k: 'text', label: 'Description', type: 'textarea' }] },
  highlights: { label: 'Highlights', list: { itemLabel: 'Highlight', fields: [{ k: 'text', label: 'Highlight', type: 'text' }] } },
  schedule: {
    label: 'Event Schedule',
    list: { itemLabel: 'Session', fields: [
      { k: 'time', label: 'Time (e.g. 10:00 AM)', type: 'text' },
      { k: 'title', label: 'Session title', type: 'text' },
      { k: 'desc', label: 'Details', type: 'textarea' },
    ] },
  },
  speakers: {
    label: 'Speakers / Guests',
    list: { itemLabel: 'Speaker', fields: [
      { k: 'name', label: 'Name', type: 'text' },
      { k: 'role', label: 'Role / Company', type: 'text' },
      { k: 'bio', label: 'Short bio', type: 'textarea' },
      { k: 'image', label: 'Photo', type: 'image' },
    ] },
  },
  sponsors: {
    label: 'Sponsors',
    list: { itemLabel: 'Sponsor', fields: [
      { k: 'name', label: 'Name', type: 'text' },
      { k: 'url', label: 'Website', type: 'url' },
      { k: 'image', label: 'Logo', type: 'image' },
    ] },
  },
  // These two take their content from the event itself (Event details > Promo video and gallery).
  gallery: { label: 'Gallery', fromEvent: true, note: 'Shows the images you add under "Promo video and gallery" in the event details.' },
  video: { label: 'Promo Video', fromEvent: true, note: 'Shows the YouTube or Vimeo link you add under "Promo video and gallery" in the event details.' },
  venue: {
    label: 'Venue Details',
    fields: [
      { k: 'text', label: 'Venue / how to join', type: 'textarea' },
      { k: 'mapUrl', label: 'Map or meeting link', type: 'url' },
    ],
  },
  faqs: {
    label: 'FAQs',
    list: { itemLabel: 'Question', fields: [
      { k: 'q', label: 'Question', type: 'text' },
      { k: 'a', label: 'Answer', type: 'textarea' },
    ] },
  },
  contact: {
    label: 'Contact Information',
    fields: [
      { k: 'text', label: 'Message', type: 'textarea' },
      { k: 'email', label: 'Email', type: 'email' },
      { k: 'phone', label: 'Phone', type: 'text' },
    ],
  },
};

const newId = () => 's' + crypto.randomBytes(4).toString('hex');

function cleanValue(type, v) {
  switch (type) {
    case 'textarea': return str(v, 4000);
    case 'url': return safeUrl(v, { allowUpload: false });
    case 'image': return safeUrl(v, { allowUpload: true });
    case 'email': { const e = str(v, 254); return isEmail(e) ? e : ''; }
    default: return str(v, 200);
  }
}

function cleanSection(raw) {
  const def = SECTION_DEFS[raw && raw.type];
  if (!def) return null;
  const s = {
    id: /^[a-z0-9]{3,20}$/i.test(raw.id || '') ? raw.id : newId(),
    type: raw.type,
    title: str(raw.title, 100) || def.label,
    visible: raw.visible !== false,
  };
  for (const f of def.fields || []) s[f.k] = cleanValue(f.type, raw[f.k]);
  if (def.list) {
    const items = Array.isArray(raw.items) ? raw.items.slice(0, 50) : [];
    s.items = items.map((it) => {
      const o = {};
      for (const f of def.list.fields) o[f.k] = cleanValue(f.type, it && it[f.k]);
      return o;
    });
  }
  return s;
}

/** Validate + normalise the whole page payload from the builder. */
function sanitizePage(input) {
  if (!input || typeof input !== 'object') return { error: 'Invalid page data.' };
  const template = TEMPLATES.some((t) => t.id === input.template) ? input.template : 'classic';
  const th = input.theme || {};
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  const theme = {
    primary: hex(th.primary, DEFAULT_THEME.primary),
    accent: hex(th.accent, DEFAULT_THEME.accent),
    background: hex(th.background, DEFAULT_THEME.background),
    text: hex(th.text, DEFAULT_THEME.text),
    font: FONTS.includes(th.font) ? th.font : DEFAULT_THEME.font,
  };
  if (!Array.isArray(input.sections)) return { error: 'Invalid sections.' };
  if (input.sections.length > 25) return { error: 'A page can have at most 25 sections.' };
  const sections = input.sections.map(cleanSection).filter(Boolean);
  const headline = str(input.headline, 150);
  if (!headline) return { error: 'The page needs a headline.' };
  return {
    page: {
      template, theme, headline,
      tagline: str(input.tagline, 250),
      heroImage: safeUrl(input.heroImage, { allowUpload: true }),
      sections,
    },
  };
}

/** True if a section has anything worth showing publicly. */
function hasContent(s, ev) {
  const def = SECTION_DEFS[s.type];
  if (!def) return false;
  if (def.fromEvent) return !!ev && (s.type === 'gallery' ? ev.gallery.length > 0 : !!ev.video);
  if (def.list) return (s.items || []).some((it) => Object.values(it).some(Boolean));
  return (def.fields || []).some((f) => !!s[f.k]);
}

function defaultSections(ev) {
  const mk = (type, extra = {}) => ({ id: newId(), type, title: SECTION_DEFS[type].label, visible: true, items: [], ...extra });
  return [
    mk('about', { text: ev.description || '' }),
    mk('video'),
    mk('highlights', { items: [{ text: 'Free registration' }] }),
    mk('schedule', { items: [{ time: ev.start_time || '', title: 'Opening', desc: '' }] }),
    mk('speakers'),
    mk('gallery'),
    mk('sponsors'),
    mk('venue', { text: ev.venue || '' }),
    mk('faqs', { items: [{ q: 'Is registration free?', a: 'Yes, registration is completely free.' }] }),
    mk('contact', { email: ev.contact_email || '', phone: ev.contact_phone || '' }),
  ];
}

// Text colour (dark ink or white) that stays readable on top of a given hex background.
function readableOn(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.4 ? '#14123b' : '#ffffff';
}

module.exports = {
  TEMPLATES, FONTS, PALETTES, DEFAULT_THEME, SECTION_DEFS,
  sanitizePage, hasContent, defaultSections, readableOn,
};
