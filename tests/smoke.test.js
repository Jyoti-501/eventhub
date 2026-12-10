// End-to-end test of the whole product through real HTTP requests against an in-memory database.
//   npm test
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';
process.env.UPLOAD_DIR = require('os').tmpdir() + '/eventhub-test-uploads';
process.env.ATTACH_DIR = require('os').tmpdir() + '/eventhub-test-attachments';
process.env.ADMIN_EMAIL = 'admin@test.dev';
process.env.ADMIN_PASSWORD = 'Admin@12345';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server, base;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

// tiny cookie-jar client
function client() {
  const jar = {};
  async function req(method, path, { form, json, headers = {} } = {}) {
    const h = { ...headers };
    if (Object.keys(jar).length) h.cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) (Array.isArray(v) ? v : [v]).forEach((x) => sp.append(k, x));
      body = sp.toString(); }
    if (json) { h['content-type'] = 'application/json'; h.accept = 'application/json'; body = JSON.stringify(json); }
    const res = await fetch(base + path, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (v === '' || /Expires=Thu, 01 Jan 1970/.test(c)) delete jar[k]; else jar[k] = v;
    }
    return { status: res.status, headers: res.headers, text: await res.text(), location: res.headers.get('location') };
  }
  return { get: (p, o) => req('GET', p, o), post: (p, o) => req('POST', p, o) };
}

const future = (days) => new Date(Date.now() + days * 864e5 + 330 * 60000).toISOString().slice(0, 10);
const eventForm = (name) => ({
  name, description: 'A great event for testing everything.', category: 'Workshop', mode: 'offline',
  event_date: future(10), start_time: '10:00', end_time: '12:00', venue: 'Hall A',
  organizer_name: 'Org', contact_email: 'c@org.dev', contact_phone: '',
});

const orgA = client(), orgB = client(), visitor = client(), admin = client();
const ctx = {};

test('signup validates and creates an organization', async () => {
  let r = await orgA.post('/signup', { form: { name: 'A', email: 'bad', phone: '1', password: 'short', confirm_password: 'x' } });
  assert.equal(r.status, 400);
  assert.match(r.text, /valid email/);
  r = await orgA.post('/signup', { form: { name: 'Org A', email: 'a@org.dev', phone: '+91 98765 43210', password: 'Passw0rd!', confirm_password: 'Passw0rd!' } });
  assert.equal(r.status, 302);
  assert.equal(r.location, '/org');
  r = await orgA.get('/org');
  assert.equal(r.status, 200);
  assert.match(r.text, /Events created/);
  // duplicate email rejected
  r = await client().post('/signup', { form: { name: 'Org A2', email: 'A@org.dev', phone: '+91 98765 43210', password: 'Passw0rd!', confirm_password: 'Passw0rd!' } });
  assert.equal(r.status, 400);
  assert.match(r.text, /already exists/);
});

test('login/logout and protected routes', async () => {
  const anon = client();
  let r = await anon.get('/org');
  assert.equal(r.status, 302);
  assert.equal(r.location, '/login');
  r = await anon.post('/login', { form: { email: 'a@org.dev', password: 'wrong' } });
  assert.equal(r.status, 401);
  r = await anon.post('/login', { form: { email: 'a@org.dev', password: 'Passw0rd!' } });
  assert.equal(r.status, 302);
  r = await anon.post('/logout');
  r = await anon.get('/org');
  assert.equal(r.status, 302);
});

test('create event, build page/form/tickets, publish', async () => {
  let r = await orgA.post('/org/events', { form: { ...eventForm('TechFest 2027'), event_date: '2001-01-01' } });
  assert.equal(r.status, 400); // past date rejected
  r = await orgA.post('/org/events', { form: eventForm('TechFest 2027') });
  assert.equal(r.status, 302);
  ctx.id = r.location.match(/events\/(\d+)\//)[1];

  // landing page
  r = await orgA.get(`/org/events/${ctx.id}/page`);
  assert.equal(r.status, 200);
  const page = { template: 'bold', theme: { primary: '#ff0000', background: '#ffffff', text: '#000000', font: 'Poppins' },
    headline: 'TechFest!', tagline: 'Join us', heroImage: 'javascript:alert(1)',
    sections: [
      { id: 'a1', type: 'about', title: 'About', visible: true, text: '<script>alert(1)</script>Hello' },
      { id: 'a2', type: 'sponsors', title: 'Sponsors', visible: true, items: [{ name: 'Acme', url: 'javascript:alert(1)', image: '' }] },
      { id: 'a3', type: 'bogus', title: 'x' },
    ] };
  r = await orgA.post(`/org/events/${ctx.id}/page`, { json: page });
  assert.equal(r.status, 200);

  // form: add a required dropdown + checkbox + number
  r = await orgA.post(`/org/events/${ctx.id}/form`, { json: { fields: [
    { key: 'phone', label: 'Phone', type: 'phone', required: true, options: [] },
    { key: 'year', label: 'Year', type: 'dropdown', required: true, options: ['1st', '2nd'] },
    { key: 'topics', label: 'Topics', type: 'checkbox', required: false, options: ['AI', 'Web'] },
    { key: 'age', label: 'Age', type: 'number', required: false, options: [], min: 15, max: 60 },
  ] } });
  assert.equal(r.status, 200);
  r = await orgA.post(`/org/events/${ctx.id}/form`, { json: { fields: [{ key: 'x1', label: 'Pick', type: 'dropdown', options: [] }] } });
  assert.equal(r.status, 400); // dropdown needs options

  // tickets: General 2 seats, VIP 1 seat, event cap 3
  r = await orgA.get(`/org/events/${ctx.id}/tickets`);
  assert.equal(r.status, 200);
  r = await orgA.post(`/org/events/${ctx.id}/tickets`, { json: {
    tickets: [{ name: 'General', quantity: 2 }, { name: 'VIP', quantity: 1 }], max_registrations: 3, reg_start: '', reg_end: future(9),
  } });
  assert.equal(r.status, 200);
  r = await orgA.post(`/org/events/${ctx.id}/tickets`, { json: { tickets: [{ name: 'A', quantity: 0 }] } });
  assert.equal(r.status, 400);

  // not public before publishing, but preview works for the owner
  r = await visitor.get('/event/techfest-2027');
  assert.equal(r.status, 404);
  r = await orgA.get(`/org/events/${ctx.id}/preview`);
  assert.equal(r.status, 200);
  assert.match(r.text, /only you can see this page/);

  r = await orgA.post(`/org/events/${ctx.id}/publish`);
  assert.equal(r.status, 302);
  r = await visitor.get('/event/techfest-2027');
  assert.equal(r.status, 200);
  assert.match(r.text, /TechFest!/);
  assert.match(r.text, /tpl-bold/);
  assert.match(r.text, /3 seats left/);
  assert.doesNotMatch(r.text, /<script>alert/);       // XSS escaped
  assert.doesNotMatch(r.text, /javascript:alert/);    // dangerous URLs stripped
  assert.doesNotMatch(r.text, /bogus/);
});

const reg = (over = {}) => ({
  full_name: 'Riya Singh', email: 'riya@x.dev', ticket: ctx.general, phone_dummy: '', field_phone: '+91 90000 11111', field_year: '2nd', field_topics: ['AI', 'Web'], ...over,
});

test('visitor registration: validation, success, duplicates, capacity', async () => {
  const tickets = (await orgA.get(`/org/events/${ctx.id}/tickets`)).text.match(/"id":(\d+),"name":"(General|VIP)"/g);
  ctx.general = tickets[0].match(/"id":(\d+)/)[1];
  ctx.vip = tickets[1].match(/"id":(\d+)/)[1];

  // server-side validation
  let r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general, email: 'nope', field_phone: 'abc', field_year: 'zzz' }) });
  assert.equal(r.status, 422);
  assert.match(r.text, /valid email/);
  assert.match(r.text, /valid phone/);
  assert.match(r.text, /choose from the listed options/);
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general, field_age: '5' }) });
  assert.equal(r.status, 422);
  assert.match(r.text, /at least 15/);

  // success + confirmation page + ticket + QR
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general }) });
  assert.equal(r.status, 302);
  const code = r.location.split('/').pop();
  assert.match(code, /^REG-[A-Z0-9]{10}$/);
  r = await visitor.get(r.location);
  assert.match(r.text, /You(&#39;|')re in/);
  r = await visitor.get(`/ticket/${code}`);
  assert.equal(r.status, 200);
  const qr = await fetch(`${base}/ticket/${code}/qr.png`);
  assert.equal(qr.headers.get('content-type'), 'image/png');

  // duplicate email
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general }) });
  assert.equal(r.status, 409);
  assert.match(r.text, /already registered/);

  // category capacity (General has 2)
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general, email: 'b@x.dev' }) });
  assert.equal(r.status, 302);
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general, email: 'c@x.dev' }) });
  assert.equal(r.status, 409);
  assert.match(r.text, /sold out/i);

  // event-wide cap (3): VIP gets the last seat, then the event is full
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.vip, email: 'd@x.dev' }) });
  assert.equal(r.status, 302);
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.vip, email: 'e@x.dev' }) });
  assert.equal(r.status, 409);
  r = await visitor.get('/event/techfest-2027');
  assert.match(r.text, /this event is full/i);
});

test('organizations are isolated from each other (server-side)', async () => {
  let r = await orgB.post('/signup', { form: { name: 'Org B', email: 'b@org.dev', phone: '+91 98765 00000', password: 'Passw0rd!', confirm_password: 'Passw0rd!' } });
  assert.equal(r.status, 302);
  for (const p of ['', '/edit', '/page', '/form', '/tickets', '/preview', '/participants', '/participants.csv', '/participants/1']) {
    r = await orgB.get(`/org/events/${ctx.id}${p}`);
    assert.equal(r.status, 404, `GET ${p} must be 404 for another org`);
  }
  for (const p of ['/publish', '/unpublish', '/cancel', '/close', '/delete']) {
    r = await orgB.post(`/org/events/${ctx.id}${p}`, { form: { confirm_name: 'TechFest 2027' } });
    assert.equal(r.status, 404, `POST ${p} must be 404 for another org`);
  }
  r = await orgB.post(`/org/events/${ctx.id}/page`, { json: { template: 'classic', headline: 'hacked', sections: [] } });
  assert.equal(r.status, 404);
  r = await orgB.post(`/org/events/${ctx.id}/tickets`, { json: { tickets: [{ name: 'X', quantity: 5 }] } });
  assert.equal(r.status, 404);
  // B's dashboard shows nothing of A's
  r = await orgB.get('/org/events');
  assert.doesNotMatch(r.text, /TechFest/);
  // event still intact for A
  r = await visitor.get('/event/techfest-2027');
  assert.match(r.text, /TechFest!/);
});

test('participants: search, filter, details, CSV (with injection protection)', async () => {
  await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.general, email: 'x@x.dev' }) }); // full by now -> 409, harmless
  let r = await orgA.get(`/org/events/${ctx.id}/participants`);
  assert.equal(r.status, 200);
  assert.match(r.text, /riya@x\.dev/);
  r = await orgA.get(`/org/events/${ctx.id}/participants?q=d%40x.dev`);
  assert.match(r.text, /d@x\.dev/);
  assert.doesNotMatch(r.text, /riya@x\.dev/);
  r = await orgA.get(`/org/events/${ctx.id}/participants?q=${ctx.general ? '%25' : ''}`); // literal % must not match everything
  assert.doesNotMatch(r.text, /riya@x\.dev/);
  r = await orgA.get(`/org/events/${ctx.id}/participants?ticket=${ctx.vip}`);
  assert.match(r.text, /d@x\.dev/);
  assert.doesNotMatch(r.text, /riya@x\.dev/);
  r = await orgA.get(`/org/events/${ctx.id}/participants?from=2000-01-01&to=2000-01-02`);
  assert.match(r.text, /No participants match/);

  const csv = await orgA.get(`/org/events/${ctx.id}/participants.csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /Registration ID,Registered at,Name,Email,Ticket,Phone,Year,Topics,Age/);
  assert.match(csv.text, /"AI, Web"/);
  assert.match(csv.text, /\+91 90000 11111/);        // phone numbers are not mangled
  assert.doesNotMatch(csv.text, /'\+91/);
});

test('stats, close/reopen, unpublish, cancel and delete', async () => {
  let r = await orgA.get(`/org/events/${ctx.id}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Registrations per ticket category/);
  await orgA.post(`/org/events/${ctx.id}/close`);
  r = await visitor.get('/event/techfest-2027');
  assert.match(r.text, /Registrations are closed|closed/i);
  await orgA.post(`/org/events/${ctx.id}/reopen`);
  await orgA.post(`/org/events/${ctx.id}/unpublish`);
  assert.equal((await visitor.get('/event/techfest-2027')).status, 404);
  // registering against an unpublished event is refused
  r = await visitor.post('/event/techfest-2027/register', { form: reg({ ticket: ctx.vip, email: 'z@x.dev' }) });
  assert.equal(r.status, 404);
  // delete needs the exact name
  r = await orgA.post(`/org/events/${ctx.id}/delete`, { form: { confirm_name: 'wrong' } });
  assert.equal(r.status, 302);
  assert.equal((await orgA.get(`/org/events/${ctx.id}`)).status, 200);
  r = await orgA.post(`/org/events/${ctx.id}/delete`, { form: { confirm_name: 'TechFest 2027' } });
  assert.equal(r.location, '/org/events');
  assert.equal((await orgA.get(`/org/events/${ctx.id}`)).status, 404);
});

test('admin panel: separate login, deactivate org, take down event', async () => {
  // org cookie does not open the admin panel
  assert.equal((await orgA.get('/admin')).status, 302);
  let r = await admin.post('/admin/login', { form: { email: 'admin@test.dev', password: 'bad' } });
  assert.equal(r.status, 401);
  r = await admin.post('/admin/login', { form: { email: 'admin@test.dev', password: 'Admin@12345' } });
  assert.equal(r.location, '/admin');
  r = await admin.get('/admin');
  assert.equal(r.status, 200);
  assert.match(r.text, /Org A/);

  // org B creates and publishes an event, admin takes it down
  r = await orgB.post('/org/events', { form: eventForm('Beta Event') });
  const id = r.location.match(/events\/(\d+)\//)[1];
  await orgB.post(`/org/events/${id}/publish`);
  assert.equal((await visitor.get('/event/beta-event')).status, 200);
  await admin.post(`/admin/events/${id}/takedown`);
  assert.equal((await visitor.get('/event/beta-event')).status, 404);
  r = await orgB.post(`/org/events/${id}/publish`);
  assert.equal(r.status, 302); // refused with a flash message
  assert.equal((await visitor.get('/event/beta-event')).status, 404);
  await admin.post(`/admin/events/${id}/takedown`); // restore
  assert.equal((await visitor.get('/event/beta-event')).status, 200);

  // deactivate org B: login blocked, existing session dies, events go offline
  const bId = require('../src/db').prepare('SELECT id FROM organizations WHERE email = ?').get('b@org.dev').id;
  await admin.post(`/admin/orgs/${bId}/toggle`);
  assert.equal((await orgB.get('/org')).status, 302);
  assert.equal((await visitor.get('/event/beta-event')).status, 404);
  r = await client().post('/login', { form: { email: 'b@org.dev', password: 'Passw0rd!' } });
  assert.equal(r.status, 403);
});

test('security: cross-origin POST blocked, secure headers present', async () => {
  const r = await fetch(`${base}/login`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b' });
  assert.equal(r.status, 403);
  const home = await fetch(base + '/');
  assert.ok(home.headers.get('content-security-policy').includes("script-src 'self'"));
  assert.equal(home.headers.get('x-powered-by'), null);
});
