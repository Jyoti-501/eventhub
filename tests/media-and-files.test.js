// Promo video, event gallery and the "File upload" registration field, over real HTTP.
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';
const os = require('os'), fs = require('fs'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eventhub-media-'));
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.ATTACH_DIR = path.join(tmp, 'attachments');
process.env.ADMIN_EMAIL = 'admin@test.dev';
process.env.ADMIN_PASSWORD = 'Admin@12345';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server, base;
test.after(() => server.close());

function client() {
  const jar = {};
  async function req(method, p, { form, json, multipart } = {}) {
    const h = {};
    if (Object.keys(jar).length) h.cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    if (json) { h['content-type'] = 'application/json'; body = JSON.stringify(json); }
    if (multipart) body = multipart; // fetch sets the multipart boundary itself
    const res = await fetch(base + p, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (v === '' || /Expires=Thu, 01 Jan 1970/.test(c)) delete jar[k]; else jar[k] = v;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, buf, text: buf.toString('utf8'), location: res.headers.get('location') };
  }
  return { get: (p) => req('GET', p), post: (p, o) => req('POST', p, o) };
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const future = (d) => new Date(Date.now() + d * 864e5 + 330 * 60000).toISOString().slice(0, 10);
const eventFields = (name, extra = {}) => ({
  name, description: 'A great event for testing everything.', category: 'Workshop', mode: 'offline',
  event_date: future(10), start_time: '10:00', end_time: '12:00', venue: 'Hall A',
  organizer_name: 'Org', contact_email: 'c@org.dev', contact_phone: '', ...extra,
});
function formData(fields, files = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const [name, buf, filename, type] of files) fd.append(name, new Blob([buf], { type }), filename);
  return fd;
}

const orgA = client(), orgB = client(), visitor = client();
const ctx = {};

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [c, n, e] of [[orgA, 'Org A', 'a@org.dev'], [orgB, 'Org B', 'b@org.dev']]) {
    await c.post('/signup', { form: { name: n, email: e, phone: '+91 98765 43210', password: 'Passw0rd!', confirm_password: 'Passw0rd!' } });
  }
});

test('promo video: only YouTube/Vimeo links, embedded safely; gallery: limits and cleanup', async () => {
  let r = await orgA.post('/org/events', { multipart: formData(eventFields('Media Fest', { promo_video: 'https://evil.example/watch?v=dQw4w9WgXcQ' })) });
  assert.equal(r.status, 400);
  assert.match(r.text, /YouTube or Vimeo link/);
  r = await orgA.post('/org/events', { multipart: formData(eventFields('Media Fest', { promo_video: 'javascript:alert(1)' })) });
  assert.equal(r.status, 400);

  r = await orgA.post('/org/events', { multipart: formData(
    eventFields('Media Fest', { promo_video: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    [['gallery', PNG, 'one.png', 'image/png'], ['gallery', PNG, 'two.png', 'image/png']]) });
  assert.equal(r.status, 302);
  ctx.id = r.location.match(/events\/(\d+)\//)[1];
  await orgA.post(`/org/events/${ctx.id}/publish`);

  r = await visitor.get('/event/media-fest');
  assert.equal(r.status, 200);
  assert.match(r.text, /src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/);
  assert.equal((r.text.match(/class="lp-gallery[^"]*"[\s\S]*?<\/div>/)[0].match(/<img /g) || []).length, 2);
  assert.match(r.headers.get('content-security-policy'), /frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/player\.vimeo\.com/);

  // not a real image: rejected, nothing stored
  const before = fs.readdirSync(process.env.UPLOAD_DIR).length;
  r = await orgA.post(`/org/events/${ctx.id}/edit`, { multipart: formData(eventFields('Media Fest'), [['gallery', Buffer.from('<script>alert(1)</script>'), 'x.png', 'image/png']]) });
  assert.equal(r.status, 400);
  assert.equal(fs.readdirSync(process.env.UPLOAD_DIR).length, before);

  // at most 6 images
  const six = Array.from({ length: 5 }, (_, i) => ['gallery', PNG, `n${i}.png`, 'image/png']);
  r = await orgA.post(`/org/events/${ctx.id}/edit`, { multipart: formData(eventFields('Media Fest'), six) });
  assert.equal(r.status, 400);
  assert.match(r.text, /at most 6 images/);

  // remove one existing image: gone from the page and from disk
  const gallery = JSON.parse(require('../src/db').prepare('SELECT gallery_json FROM events WHERE id = ?').get(ctx.id).gallery_json);
  assert.equal(gallery.length, 2);
  r = await orgA.post(`/org/events/${ctx.id}/edit`, { multipart: formData({ ...eventFields('Media Fest', { promo_video: '' }), remove_gallery: gallery[0], }) });
  assert.equal(r.status, 302);
  assert.equal(fs.existsSync(path.join(process.env.UPLOAD_DIR, path.basename(gallery[0]))), false);
  r = await visitor.get('/event/media-fest');
  assert.doesNotMatch(r.text, /youtube-nocookie/); // video link cleared -> section hidden
  assert.equal((r.text.match(/class="lp-gallery[^"]*"[\s\S]*?<\/div>/)[0].match(/<img /g) || []).length, 1);
});

test('file upload field: type + signature checks, private download, tenant isolation, cleanup', async () => {
  let r = await orgA.post(`/org/events/${ctx.id}/form`, { json: { fields: [
    { key: 'resume', label: 'Resume', type: 'file', required: true, options: [] },
  ] } });
  assert.equal(r.status, 200);
  const tooMany = await orgA.post(`/org/events/${ctx.id}/form`, { json: { fields: ['a1', 'b2', 'c3', 'd4'].map((k) => ({ key: k, label: k, type: 'file', required: false, options: [] })) } });
  assert.equal(tooMany.status, 400);

  r = await visitor.get('/event/media-fest');
  assert.match(r.text, /enctype="multipart\/form-data"/);
  assert.match(r.text, /type="file"/);
  const ticket = r.text.match(/name="ticket" value="(\d+)"/)[1];
  const reg = (email, files) => visitor.post('/event/media-fest/register', { multipart: formData({ full_name: 'Riya Singh', email, ticket }, files) });
  const attachDir = process.env.ATTACH_DIR;
  const count = () => fs.readdirSync(attachDir).length;

  r = await reg('riya@x.dev', []);                                   // required file missing
  assert.equal(r.status, 422); assert.match(r.text, /attach a file/);
  r = await reg('riya@x.dev', [['field_resume', Buffer.from('MZ\x90\x00'), 'virus.exe', 'application/x-msdownload']]);
  assert.equal(r.status, 422); assert.match(r.text, /PDF, PNG, JPG or DOCX/);
  r = await reg('riya@x.dev', [['field_resume', Buffer.from('just text, not a pdf'), 'fake.pdf', 'application/pdf']]);
  assert.equal(r.status, 422); assert.match(r.text, /does not look like a real PDF/);
  assert.equal(count(), 0);                                          // nothing left behind by failures
  r = await reg('riya@x.dev', [['field_resume', Buffer.alloc(5 * 1024 * 1024 + 10, 0x25), 'big.pdf', 'application/pdf']]);
  assert.equal(r.status, 422); assert.match(r.text, /5 MB or smaller/);
  assert.equal(count(), 0);

  r = await reg('riya@x.dev', [['field_resume', PDF, 'Riya <Resume>.pdf', 'application/pdf']]);
  assert.equal(r.status, 302);
  assert.equal(count(), 1);
  const stored = fs.readdirSync(attachDir)[0];
  assert.match(stored, /^[a-f0-9]{24}\.pdf$/);

  r = await reg('riya@x.dev', [['field_resume', PDF, 'again.pdf', 'application/pdf']]); // duplicate email -> file discarded
  assert.equal(r.status, 409);
  assert.equal(count(), 1);

  // a file sent for a field that is not a file field is ignored and never stored
  r = await visitor.post('/event/media-fest/register', { multipart: formData({ full_name: 'Sneaky', email: 's@x.dev', ticket }, [['field_resume', PDF, 'ok.pdf', 'application/pdf'], ['field_other', PDF, 'extra.pdf', 'application/pdf']]) });
  assert.equal(r.status, 302);
  assert.equal(count(), 2);

  // organizer A sees a download link and gets the exact bytes as an attachment
  const regId = require('../src/db').prepare("SELECT id FROM registrations WHERE email = 'riya@x.dev'").get().id;
  r = await orgA.get(`/org/events/${ctx.id}/participants/${regId}`);
  assert.match(r.text, new RegExp(`/files/resume`));
  assert.doesNotMatch(r.text, new RegExp(stored)); // the private stored name is never shown
  assert.match(r.text, /Riya (&lt;)?Resume(&gt;)?\.pdf|Riya Resume\.pdf/);
  r = await orgA.get(`/org/events/${ctx.id}/participants/${regId}/files/resume`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type').split(';')[0], 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^attachment/);
  assert.ok(r.buf.equals(PDF));

  // other organization, anonymous visitor and the public /uploads folder cannot get it
  assert.equal((await orgB.get(`/org/events/${ctx.id}/participants/${regId}/files/resume`)).status, 404);
  assert.equal((await client().get(`/org/events/${ctx.id}/participants/${regId}/files/resume`)).status, 302);
  assert.equal((await visitor.get(`/uploads/${stored}`)).status, 404);
  assert.equal((await orgA.get(`/org/events/${ctx.id}/participants/${regId}/files/..%2F..%2Fetc`)).status, 404);

  // CSV shows the file name only
  r = await orgA.get(`/org/events/${ctx.id}/participants.csv`);
  assert.match(r.text, /Riya Resume\.pdf/);
  assert.doesNotMatch(r.text, new RegExp(stored));

  // deleting the event removes the stored files
  r = await orgA.post(`/org/events/${ctx.id}/delete`, { form: { confirm_name: 'Media Fest' } });
  assert.equal(r.status, 302);
  assert.equal(count(), 0);
});
