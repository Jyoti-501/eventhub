// Loads everything the public landing page (and the organizer's preview of it) needs.
const db = require('../db');
const { hydrate } = require('./formFields');
const { getEventStats, registrationState } = require('./events');
const { DEFAULT_THEME, readableOn } = require('./pageSchema');
const { videoEmbed, parseGallery } = require('./media');

function loadEventPageData(row) {
  // the event plus its parsed media (gallery list, safe video embed)
  const event = { ...row, gallery: parseGallery(row.gallery_json), video: videoEmbed(row.promo_video) };
  const lp = db.prepare('SELECT * FROM landing_pages WHERE event_id = ?').get(event.id);
  const page = {
    template: lp.template,
    theme: { ...DEFAULT_THEME, ...JSON.parse(lp.theme_json || '{}') },
    headline: lp.headline || event.name,
    tagline: lp.tagline || '',
    heroImage: lp.hero_image || event.banner || '',
    sections: JSON.parse(lp.sections_json || '[]'),
  };
  const fields = hydrate(db.prepare('SELECT * FROM form_fields WHERE event_id = ? ORDER BY position, id').all(event.id));
  const stats = getEventStats(event);
  const state = registrationState(event, stats);
  const org = db.prepare('SELECT id, name, logo FROM organizations WHERE id = ?').get(event.org_id);
  return { event, page, fields, stats, state, org, onPrimary: readableOn(page.theme.primary), onAccent: readableOn(page.theme.accent) };
}

module.exports = { loadEventPageData };
