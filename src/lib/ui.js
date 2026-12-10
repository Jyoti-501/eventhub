// Small view helpers: icons, date stub, and fallback art for events without a banner.
// All output is built from fixed strings or validated values, so it is safe to print unescaped (<%- %>).
const { isValidYmd } = require('./time');

const ART = ['conference', 'workshop', 'hackathon', 'webinar', 'meetup', 'cultural', 'sports'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Event banner if the organizer uploaded one, otherwise the poster art for its category. */
function artFor(event) {
  if (event && event.banner) return event.banner;
  const c = String((event && event.category) || '').toLowerCase();
  return `/img/cat/${ART.includes(c) ? c : 'other'}.svg`;
}

/** <svg> that references a symbol from partials/icons.ejs */
function icon(name, cls = '') {
  if (!/^[a-z-]+$/.test(name)) return '';
  return `<svg class="icon ${/^[a-z -]*$/.test(cls) ? cls : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
}

/** The torn-ticket date block: big day number over the month. */
function dateStub(ymd) {
  if (!isValidYmd(ymd)) return '';
  const [, m, d] = ymd.split('-').map(Number);
  return `<div class="stub" aria-hidden="true"><b>${d}</b><span>${MONTHS[m - 1]}</span></div>`;
}

module.exports = { artFor, icon, dateStub };
