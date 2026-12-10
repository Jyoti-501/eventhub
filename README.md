# EventHub: Event Management & Registration Platform
Live demo:https://eventhub-unmd.onrender.com

Organizations sign up, create events, build a public landing page without code, design a custom
registration form, set free ticket categories with capacity, publish a readable public link
(`/event/techfest-2027`), and manage participants from a dashboard. Participants register without an
account and get a confirmation page, a confirmation email and a downloadable QR ticket.

Built for the Addon Shareware hiring assignment. All 9 Core modules plus the Admin panel, QR tickets, three
templates, a registrations chart and automated tests (Bonus) are implemented.

## Tech stack and why

| Layer | Choice | Why |
|---|---|---|
| Server | **Node.js + Express 5** | Small, explicit, easy to explain line by line. |
| Views | **EJS (server-rendered)** + small vanilla-JS builders | Fast first paint, SEO/link previews for public event pages, no build step, nothing hidden behind a framework. |
| Database | **SQLite** (Node's built-in `node:sqlite`) | Relational data (orgs -> events -> tickets -> registrations) with real foreign keys, unique constraints and transactions. Zero setup for reviewers: no database server and no native modules to compile, `npm start` creates the file. The synchronous driver makes the "last seat" check + insert a single atomic transaction. Schema is plain SQL, so moving to PostgreSQL is a mechanical change. |
| Auth | **bcrypt** password hashes + **JWT in an httpOnly, SameSite=Lax cookie** | Not readable by JavaScript (XSS-safe), not sent cross-site. |
| Security middleware | `helmet` (CSP), `express-rate-limit`, Origin check | See "Security". |
| Email | **Nodemailer** | Any SMTP (Gmail, Mailtrap sandbox, Resend SMTP). Without SMTP vars it logs instead of sending. |
| Files | Local disk (`uploads/`) via `multer` | Allowed by the brief. |
| QR | `qrcode` | Server-side PNG. |
| Tests | `node:test` | End-to-end HTTP tests, no extra dependency. |

## Run it locally

Requires **Node.js 22.13 or newer** (SQLite is built into Node; Node 24 LTS works too). Node prints a one-line
"SQLite is an experimental feature" warning at startup. That is expected.

```bash
git clone <your-repo-url> && cd eventhub
npm install
cp .env.example .env        # then set JWT_SECRET (see the comment in the file)
npm run seed                # creates demo org, admin and a published sample event
npm start                   # http://localhost:3000
npm test                    # 9 end-to-end tests
```

`.env.example` documents every variable. Real secrets live only in `.env` (git-ignored).

### Test credentials (created by `npm run seed`)

| Role | Login URL | Email | Password |
|---|---|---|---|
| Organization | `/login` | `demo@example.com` | `Demo@12345` |
| Platform admin | `/admin/login` | `admin@example.com` | `Admin@12345` |

Sample public page: `/event/techfest-2027`.

## Database schema

```mermaid
erDiagram
  organizations ||--o{ events : owns
  events ||--|| landing_pages : "has one"
  events ||--o{ form_fields : defines
  events ||--o{ ticket_categories : offers
  events ||--o{ registrations : receives
  ticket_categories ||--o{ registrations : "chosen by"
  organizations { int id PK  text name  text email UK  text phone  text password_hash  text logo  text description  int is_active }
  admins { int id PK  text email UK  text password_hash }
  events { int id PK  int org_id FK  text slug UK  text name  text category  text event_date  text start_time  text end_time  text mode  text venue  text promo_video  text gallery_json  text status  int reg_closed  int taken_down  int max_registrations  text reg_start  text reg_end }
  landing_pages { int event_id PK_FK  text template  text theme_json  text headline  text tagline  text hero_image  text sections_json }
  form_fields { int id PK  int event_id FK  text field_key  text label  text type  int required  text options_json  real min_val  real max_val  int position }
  ticket_categories { int id PK  int event_id FK  text name  text description  int quantity  int position }
  registrations { int id PK  int event_id FK  int ticket_id FK  text reg_code UK  text name  text email  text phone  text data_json  text created_at }
```

Design notes:

- **Landing page sections are a JSON array** in `landing_pages.sections_json`. They are always read and
  written as one ordered unit, so a JSON column is simpler than a table with position juggling. The allowed
  section types and fields are defined once in `src/lib/pageSchema.js` and reused for validation, the builder UI
  and rendering.
- **Form fields are rows** (`form_fields`) with a stable `field_key`, so renaming a label never breaks stored answers.
- **Registrations store `data_json` = `{fieldKey: {label, type, value}}`.** The label is snapshotted, so old
  registrations stay readable (and exportable) even after the organizer edits or removes a field.
- `UNIQUE(event_id, email)` prevents duplicate registrations at the database level, not only in code.
- Status is explicit: `draft | published | unpublished | cancelled`, plus independent flags `reg_closed`
  (organizer) and `taken_down` (admin).

## Security and data handling

- Passwords hashed with bcrypt; never logged or returned.
- **Server-side tenant isolation:** every `/org/events/:id/...` route goes through one `router.param('id')`
  that loads the event with `WHERE id = ? AND org_id = <logged-in org>`. Another organization's event is a 404 on
  every route (GET and POST), covered by an automated test. Participants are additionally scoped by `event_id`.
- Deactivating an organization takes effect immediately (the session is re-checked in the database on every
  request) and its public events go offline.
- Input validated on the server for every form (client-side attributes are only for faster feedback).
  Registration answers are validated against the form definition: required, email, phone, number range, text
  length, allowed options, valid date.
- Output is escaped by EJS; builder JSON embedded in pages is escaped for `<script>`; URLs entered in the builder
  are restricted to `http(s)` or our own uploads (blocks `javascript:`).
- Strict Content-Security-Policy (no inline scripts), `helmet` headers, no `X-Powered-By`.
- CSRF: `SameSite=Lax` cookies plus an `Origin` header check on every state-changing request.
- Uploads: image MIME allow-list (no SVG), 3 MB limit, random file names, magic-byte verification.
- Promo video: only YouTube and Vimeo links are accepted. The page embeds a URL the server builds itself from the
  extracted video id, and the CSP allows frames only from those two hosts.
- File-upload form field (PDF, PNG, JPG, DOCX, 5 MB): type allow-list plus magic-byte check, random names, stored
  in a private folder (`ATTACH_DIR`, default `data/attachments`) that is NOT served publicly. Only the owning
  organization can download a file, through a route that checks event ownership. Files from failed or duplicate
  registrations are deleted, and deleting an event deletes its files.
- CSV export neutralizes spreadsheet formula injection.
- Rate limiting on login, signup and registration.
- Secrets only in `.env`; `.env.example` is committed, `.env` is git-ignored.

## Features completed

**Core (all):** organization sign-up (name, email, phone, password, logo, description), login/logout, per-org
dashboard (totals, active, upcoming, past, recent registrations, quick create) · event creation with banner and
logo and a guided 5-step flow · landing page builder (3 templates; headline, tagline, hero image; sections About,
Highlights, Schedule, Speakers, Sponsors, Venue, FAQs, Contact; add / remove / reorder / hide; colors and fonts;
image upload; preview) · dynamic form builder (9 field types, required toggle, custom options, min/max rules,
quick-add presets) · ticket categories with quantity, event-wide cap, registration window, live remaining seats,
automatic stop when full or the end date passes · publish / unpublish / close / reopen / cancel / delete ·
registration with unique ID, confirmation page and email · participant search, filters, details, CSV export ·
per-event stats.

**Bonus:** admin panel (separate login, all orgs and events, platform totals, activate/deactivate orgs, take down
events) · QR ticket (printable / downloadable) · 3 templates · registrations-per-day chart · automated tests ·
custom text/number validation rules · multiple event images (gallery of up to 6) and a promo video link
(YouTube or Vimeo) · drag-and-drop reordering of landing page sections and form fields · file-upload form field.

## Features skipped / known issues

- Drag-and-drop uses the browser's built-in drag events, which do not work on touch screens. The up/down arrow
  buttons are always there as the touch and keyboard alternative.
- Event slug is generated from the name at creation and is not editable afterwards.
- Uploaded images are not deleted from disk when replaced or when an event is deleted.
- Email needs SMTP credentials to actually send; otherwise it is logged to the console.
- SQLite and local uploads need a persistent disk in production. On hosts with an ephemeral filesystem, data resets
  on redeploy (use `SEED_ON_START=true` to recreate the demo data).
- No password reset and no email verification.

## Design notes

- Visual idea: a festival ticket stub. Flat, bold colors (ultraviolet, marigold, coral, mint on an ink-dark nav), notched ticket shapes and date stubs.
- Brand assets are in `public/img`: `logo.svg`, `favicon.svg`, poster-style banners per event category (`public/img/cat`). An event without its own banner gets the banner for its category.
- Fonts are self-hosted from `public/fonts` (Bricolage Grotesque, Figtree and the landing-page fonts, all SIL Open Font License, licenses included). No external requests, so the strict CSP stays `'self'` only.
- Landing pages: 3 templates (Classic, Modern, Bold), 6 one-click palettes, main and highlight colors, and text colors picked automatically for contrast.
- Public page has a sticky "Register" bar on phones, and animation respects `prefers-reduced-motion`.

## Assumptions

- "Name" and "email" are always collected; everything else is configurable. Email must be unique per event.
- One registration = one seat (no group tickets).
- Dates are calendar dates in the app timezone (`TZ_OFFSET_MIN`, default +330 India). "Registration closes on D"
  includes the whole day D.
- The event date cannot be in the past at creation. End time must be after start time (same day).
- A cancelled event's public page stays up with a cancellation notice and registration disabled.
- Deleting an event deletes its registrations; removing a ticket category that already has registrations is blocked.
- Organization-wide admin actions (deactivate / take down) are reversible.

## Project structure

```
server.js                 app setup: security headers, CSRF check, flash, routers, error handling
src/db.js                 schema and connection
src/config.js             env loading and validation
src/middleware/           auth (JWT cookies, rate limits), upload (multer + magic bytes)
src/lib/                  events (domain logic, atomic registration), formFields, pageSchema,
                          validators, time, mailer, render
src/routes/               auth, org (+ .events, .builders, .participants), public, admin
views/                    EJS templates (partials, org, public, admin, auth)
public/js/                app.js + three builders (page, form, tickets)
scripts/seed.js           demo data
tests/smoke.test.js       end-to-end tests
```

## Deploying (Render)

1. Push to GitHub. On Render create a **Web Service** from the repo: build `npm install`, start `npm start`.
2. Environment: `NODE_ENV=production`, a long random `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, optionally
   `SMTP_*`, and `SEED_ON_START=true` for demo data on a free instance.
3. For persistent data attach a disk and set `DB_PATH=/var/data/app.db` `UPLOAD_DIR=/var/data/uploads` and `ATTACH_DIR=/var/data/attachments`.
