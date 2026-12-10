// Demo data so reviewers can log in and see a populated app immediately.
//   npm run seed        (safe to run repeatedly)
require('../src/config');
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { createEvent, saveFormFields, registerTx } = require('../src/lib/events');
const { defaultSections, DEFAULT_THEME } = require('../src/lib/pageSchema');

const DEMO = { email: 'demo@example.com', password: 'Demo@12345' };
const ADMIN = {
  email: (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase(),
  password: process.env.ADMIN_PASSWORD || 'Admin@12345',
};

function seed() {
  if (!db.prepare('SELECT 1 FROM admins WHERE email = ?').get(ADMIN.email)) {
    db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(ADMIN.email, bcrypt.hashSync(ADMIN.password, 10));
  }

  let org = db.prepare('SELECT * FROM organizations WHERE email = ?').get(DEMO.email);
  if (!org) {
    const id = db.prepare(`INSERT INTO organizations (name, email, phone, password_hash, description) VALUES (?, ?, ?, ?, ?)`)
      .run('Tech Society', DEMO.email, '+91 98765 43210', bcrypt.hashSync(DEMO.password, 10),
        'The student technology society that runs hackathons, workshops and talks.').lastInsertRowid;
    org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(id);
  }

  if (!db.prepare("SELECT 1 FROM events WHERE slug = 'techfest-2027'").get()) {
    const id = createEvent(org.id, {
      name: 'TechFest 2027', category: 'Conference', event_date: '2027-03-20', start_time: '10:00', end_time: '17:00',
      mode: 'offline', venue: 'Main Auditorium, Chandigarh University, Mohali',
      organizer_name: 'Tech Society', contact_email: DEMO.email, contact_phone: '+91 98765 43210',
      description: 'A one-day festival of talks, workshops and demos for students and early-career developers. Meet builders, learn new tools and show off what you made.',
    });

    saveFormFields(id, [
      { key: 'phone', label: 'Phone number', type: 'phone', required: true, options: [], min: null, max: null },
      { key: 'college', label: 'College / University', type: 'text', required: true, options: [], min: 2, max: 120 },
      { key: 'branch', label: 'Course / Branch', type: 'text', required: false, options: [], min: null, max: null },
      { key: 'year', label: 'Year of study', type: 'dropdown', required: true, options: ['1st year', '2nd year', '3rd year', '4th year', 'Other'], min: null, max: null },
      { key: 'gender', label: 'Gender', type: 'radio', required: false, options: ['Male', 'Female', 'Other', 'Prefer not to say'], min: null, max: null },
      { key: 'interests', label: 'Interests', type: 'checkbox', required: false, options: ['Web', 'AI / ML', 'Cloud', 'Security', 'Design'], min: null, max: null },
      { key: 'age', label: 'Age', type: 'number', required: false, options: [], min: 15, max: 60 },
      { key: 'resume', label: 'Resume (optional)', type: 'file', required: false, options: [], min: null, max: null },
    ]);

    db.prepare('DELETE FROM ticket_categories WHERE event_id = ?').run(id);
    const addTicket = db.prepare('INSERT INTO ticket_categories (event_id, name, description, quantity, position) VALUES (?, ?, ?, ?, ?)');
    addTicket.run(id, 'General', 'Open to everyone', 100, 0);
    addTicket.run(id, 'Student Pass', 'Valid student ID required at entry', 50, 1);
    addTicket.run(id, 'VIP', 'Front-row seats and lunch', 10, 2);

    const sections = defaultSections({ description: '', venue: '', contact_email: DEMO.email, contact_phone: '+91 98765 43210', start_time: '10:00' });
    const set = (type, patch) => Object.assign(sections.find((s) => s.type === type), patch);
    set('about', { text: 'TechFest 2027 brings together students, startups and industry mentors for a full day of learning.\n\nExpect keynotes, hands-on workshops and a demo hall.' });
    set('highlights', { items: [{ text: '10+ talks and workshops' }, { text: 'Startup demo hall' }, { text: 'Free lunch for VIP pass holders' }, { text: 'Certificates for all attendees' }] });
    set('schedule', { items: [
      { time: '10:00 AM', title: 'Registration & welcome', desc: 'Collect your badge and grab a coffee.' },
      { time: '11:00 AM', title: 'Keynote: Building in public', desc: '' },
      { time: '01:00 PM', title: 'Lunch & networking', desc: '' },
      { time: '02:30 PM', title: 'Workshops (3 parallel tracks)', desc: 'Web, AI and Cloud.' },
      { time: '04:30 PM', title: 'Closing & prizes', desc: '' },
    ] });
    set('speakers', { items: [{ name: 'Aarav Sharma', role: 'Staff Engineer, ExampleCorp', bio: 'Builds developer tools and loves teaching.', image: '' }, { name: 'Neha Verma', role: 'Founder, SampleAI', bio: 'Former researcher turned founder.', image: '' }] });
    set('sponsors', { items: [{ name: 'ExampleCorp', url: 'https://example.com', image: '' }, { name: 'SampleAI', url: 'https://example.org', image: '' }] });
    set('venue', { text: 'Main Auditorium, Chandigarh University, Mohali.\nGate 2 is the nearest entry. Free parking is available.', mapUrl: 'https://maps.google.com' });
    set('faqs', { items: [{ q: 'Is registration free?', a: 'Yes, all tickets are free.' }, { q: 'Do I need to carry the ticket?', a: 'Show the QR code from your confirmation email at the entrance.' }] });
    db.prepare('UPDATE landing_pages SET tagline = ?, sections_json = ?, theme_json = ? WHERE event_id = ?')
      .run('One day. Ten talks. Zero fees.', JSON.stringify(sections), JSON.stringify({ ...DEFAULT_THEME, primary: '#7c3aed' }), id);
    db.prepare("UPDATE events SET status = 'published', max_registrations = 150, reg_start = NULL, reg_end = '2027-03-19', gallery_json = ? WHERE id = ?")
      .run(JSON.stringify(['/img/cat/conference.svg', '/img/cat/workshop.svg', '/img/cat/hackathon.svg']), id);

    const tickets = db.prepare('SELECT id FROM ticket_categories WHERE event_id = ? ORDER BY position').all(id).map((t) => t.id);
    const people = [
      ['Riya Singh', 'riya@example.com', '+91 90000 00001', 'Chandigarh University', '3rd year'],
      ['Karan Mehta', 'karan@example.com', '+91 90000 00002', 'IIT Delhi', '2nd year'],
      ['Sana Khan', 'sana@example.com', '+91 90000 00003', 'Panjab University', '4th year'],
      ['Vikram Rao', 'vikram@example.com', '+91 90000 00004', 'NIT Jalandhar', '1st year'],
      ['Ishita Das', 'ishita@example.com', '+91 90000 00005', 'Chandigarh University', '3rd year'],
      ['Arjun Nair', 'arjun@example.com', '+91 90000 00006', 'LPU', 'Other'],
    ];
    people.forEach(([name, email, phone, college, year], i) => {
      registerTx(id, tickets[i % 2 === 0 ? 0 : 1], { name, email, phone }, {
        phone: { label: 'Phone number', type: 'phone', value: phone },
        college: { label: 'College / University', type: 'text', value: college },
        year: { label: 'Year of study', type: 'dropdown', value: year },
        interests: { label: 'Interests', type: 'checkbox', value: i % 2 ? ['Web', 'Cloud'] : ['AI / ML'] },
      });
    });
  }

  if (!db.prepare("SELECT 1 FROM events WHERE slug = 'ai-workshop'").get()) {
    createEvent(org.id, {
      name: 'AI Workshop', category: 'Workshop', event_date: '2027-04-10', start_time: '14:00', end_time: '16:30',
      mode: 'online', venue: 'Google Meet (link sent after registration)', organizer_name: 'Tech Society',
      contact_email: DEMO.email, contact_phone: '', description: 'A hands-on beginner workshop on building with AI APIs. This one is still a draft.',
    });
  }
  return { demo: DEMO, admin: ADMIN };
}

module.exports = { seed, DEMO, ADMIN };

if (require.main === module) {
  seed();
  console.log(`Seeded.\n  Organization: ${DEMO.email} / ${DEMO.password}\n  Admin:        ${ADMIN.email} / ${ADMIN.password}  (/admin/login)\n  Public page:  /event/techfest-2027`);
}
