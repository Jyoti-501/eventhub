// Everything under /org requires a logged-in organization.
// OWNERSHIP IS ENFORCED HERE, on the server: router.param('id') loads the event with
// "WHERE id = ? AND org_id = <logged-in org>". An event of another org is simply a 404,
// so every route below that has :id is automatically scoped. Never fetch an event by id elsewhere.
const express = require('express');
const db = require('../db');
const { requireOrg, wantsJson } = require('../middleware/auth');

const router = express.Router();
router.use(requireOrg);

router.param('id', (req, res, next, id) => {
  const event = /^\d+$/.test(id)
    ? db.prepare('SELECT * FROM events WHERE id = ? AND org_id = ?').get(Number(id), req.org.id)
    : null;
  if (!event) {
    return wantsJson(req)
      ? res.status(404).json({ error: 'Event not found.' })
      : res.status(404).render('error', { status: 404, message: 'Event not found.' });
  }
  req.event = event;
  res.locals.event = event;
  next();
});

require('./org.events')(router);
require('./org.builders')(router);
require('./org.participants')(router);

module.exports = router;
