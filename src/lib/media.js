// Promo video links and event gallery helpers.
// Only YouTube and Vimeo links are accepted, and we only ever embed a URL we build ourselves from
// the extracted video id, so a pasted link can never inject anything into the page.

const MAX_GALLERY = 6;

function videoEmbed(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const YT_ID = /^[\w-]{11}$/;
  let id = null;

  if (host === 'youtu.be') {
    id = u.pathname.slice(1).split('/')[0];
    return YT_ID.test(id) ? { provider: 'YouTube', embed: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/);
    id = m ? m[1] : u.pathname === '/watch' ? u.searchParams.get('v') : null;
    return id && YT_ID.test(id) ? { provider: 'YouTube', embed: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = u.pathname.match(/^\/(?:video\/)?(\d{6,12})(?:\/|$)/);
    return m ? { provider: 'Vimeo', embed: `https://player.vimeo.com/video/${m[1]}` } : null;
  }
  return null;
}

function parseGallery(json) {
  try {
    const a = JSON.parse(json || '[]');
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && /^\/(uploads|img)\/[\w./-]+$/.test(x)).slice(0, MAX_GALLERY) : [];
  } catch { return []; }
}

module.exports = { MAX_GALLERY, videoEmbed, parseGallery };
