// Ticket categories + event capacity + registration window.
(function () {
  var BX = window.BX, h = BX.h;
  var cfg = BX.readData();
  var tickets = cfg.tickets;
  var state = { max: cfg.max_registrations === null ? '' : cfg.max_registrations, start: cfg.reg_start || '', end: cfg.reg_end || '' };
  var root = document.getElementById('builder');

  function row(t, i) {
    var name = h('input', { type: 'text', maxlength: 60, placeholder: 'e.g. Student Pass', 'aria-label': 'Category name' }); name.value = t.name;
    var desc = h('input', { type: 'text', maxlength: 200, placeholder: 'Short description (optional)', 'aria-label': 'Description' }); desc.value = t.description || '';
    var qty = h('input', { type: 'number', min: Math.max(1, t.registered || 0), max: 100000, step: 1, 'aria-label': 'Quantity' }); qty.value = t.quantity;
    name.addEventListener('input', function () { t.name = name.value; BX.markDirty(); });
    desc.addEventListener('input', function () { t.description = desc.value; BX.markDirty(); });
    qty.addEventListener('input', function () { t.quantity = qty.value === '' ? '' : Number(qty.value); BX.markDirty(); });
    var locked = (t.registered || 0) > 0;
    return h('div', { class: 'sec-card' },
      h('div', { class: 'sec-head' },
        h('div', { class: 'grow' }, h('label', {}, 'Category name'), name),
        h('div', { style: 'width:130px' }, h('label', {}, 'Quantity'), qty),
        BX.moveButtons(tickets, i, render),
        h('button', { type: 'button', class: 'icon-btn danger', disabled: locked || tickets.length === 1, title: locked ? 'Has registrations, cannot be removed' : 'Remove', 'aria-label': 'Remove category',
          onclick: function () { tickets.splice(i, 1); BX.markDirty(); render(); } }, '✕')),
      h('div', { class: 'sec-body' }, h('div', { class: 'field', style: 'margin-top:10px' }, h('label', {}, 'Description'), desc),
        t.registered ? h('div', { class: 'muted small' }, t.registered + ' already registered') : null));
  }

  function render() {
    var y = window.scrollY;
    root.textContent = '';
    var list = h('div', {});
    tickets.forEach(function (t, i) { list.appendChild(row(t, i)); });
    root.appendChild(h('div', { class: 'card' },
      h('h2', {}, 'Ticket categories'),
      h('p', { class: 'muted small' }, 'All tickets are free. Categories decide who registers and how many seats each group gets.'),
      list,
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: function () {
        tickets.push({ id: null, name: '', description: '', quantity: 50, registered: 0 }); BX.markDirty(); render();
      } }, '+ Add category')));

    var max = h('input', { type: 'number', min: 1, step: 1, placeholder: 'No limit' }); max.value = state.max;
    var start = h('input', { type: 'date' }); start.value = state.start;
    var end = h('input', { type: 'date' }); end.value = state.end;
    max.addEventListener('input', function () { state.max = max.value; BX.markDirty(); });
    start.addEventListener('input', function () { state.start = start.value; BX.markDirty(); });
    end.addEventListener('input', function () { state.end = end.value; BX.markDirty(); });
    root.appendChild(h('div', { class: 'card' },
      h('h2', {}, 'Capacity & registration window'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Maximum registrations for the whole event'), max, h('div', { class: 'hint' }, 'Leave blank for no event-wide limit. The lower of this and the category quantities applies.')),
        h('div', {})),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Registration opens'), start, h('div', { class: 'hint' }, 'Blank = open as soon as the event is published.')),
        h('div', { class: 'field' }, h('label', {}, 'Registration closes (last day, inclusive)'), end, h('div', { class: 'hint' }, 'Blank = until you close it manually or seats run out. Event date: ' + cfg.event_date))),
      h('p', { class: 'muted small' }, 'Registrations stop automatically when seats run out or the closing date passes.')));
    window.scrollTo(0, y);
  }

  function validate() {
    var names = {};
    for (var i = 0; i < tickets.length; i++) {
      var t = tickets[i];
      if (!t.name.trim()) return 'Category ' + (i + 1) + ' needs a name.';
      var key = t.name.trim().toLowerCase();
      if (names[key]) return 'Category name "' + t.name.trim() + '" is used twice.';
      names[key] = true;
      if (!Number.isInteger(t.quantity) || t.quantity < 1) return '"' + t.name + '": quantity must be a whole number of at least 1.';
    }
    if (state.max !== '' && (!Number.isInteger(Number(state.max)) || Number(state.max) < 1)) return 'Maximum registrations must be a whole number of at least 1.';
    if (state.start && state.end && state.start > state.end) return 'The closing date must be on or after the opening date.';
    return null;
  }

  document.getElementById('save-btn').addEventListener('click', function (e) {
    var err = validate();
    if (err) { BX.setStatus(err, 'err'); return; }
    var btn = e.currentTarget;
    BX.save(cfg.saveUrl, {
      tickets: tickets.map(function (t) { return { id: t.id, name: t.name.trim(), description: (t.description || '').trim(), quantity: t.quantity }; }),
      max_registrations: state.max === '' ? null : Number(state.max),
      reg_start: state.start, reg_end: state.end,
    }, btn).then(function (ok) { if (ok) window.location.reload(); }); // reload so new categories get their real ids
  });

  render();
})();
