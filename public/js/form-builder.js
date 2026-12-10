// Registration form builder: add / remove / reorder fields, required flag, types, options, min/max.
(function () {
  var BX = window.BX, h = BX.h;
  var cfg = BX.readData();
  var fields = cfg.fields;
  var root = document.getElementById('builder');
  var CHOICE = ['dropdown', 'radio', 'checkbox'];
  var open = {};

  function newField(base) {
    var f = { key: BX.uid('f'), label: '', type: 'text', required: false, options: [], min: null, max: null };
    Object.keys(base || {}).forEach(function (k) { f[k] = base[k]; });
    if (f.min === undefined) f.min = null;
    if (f.max === undefined) f.max = null;
    return f;
  }
  const numVal = function (v) { return v === '' || v === null ? null : Number(v); };

  function card(f, i) {
    var isOpen = open[f.key] !== false; // new + existing fields are expanded by default
    var label = h('input', { type: 'text', maxlength: 100, placeholder: 'Field label, e.g. College name', 'aria-label': 'Field label' });
    label.value = f.label;
    label.addEventListener('input', function () { f.label = label.value; BX.markDirty(); });

    var typeSel = h('select', { 'aria-label': 'Field type', onchange: function (e) {
      f.type = e.target.value;
      if (CHOICE.indexOf(f.type) !== -1 && !f.options.length) f.options = ['Option 1', 'Option 2'];
      if (['text', 'textarea', 'number'].indexOf(f.type) === -1) { f.min = null; f.max = null; }
      BX.markDirty(); render();
    } }, cfg.types.map(function (t) { return h('option', { value: t, selected: t === f.type }, cfg.typeLabels[t]); }));

    var req = h('input', { type: 'checkbox', onchange: function (e) { f.required = e.target.checked; BX.markDirty(); } });
    req.checked = !!f.required;

    var body = null;
    if (isOpen) {
      body = h('div', { class: 'sec-body' });
      if (CHOICE.indexOf(f.type) !== -1) {
        var ta = h('textarea', { 'aria-label': 'Options, one per line' });
        ta.value = f.options.join('\n');
        ta.addEventListener('input', function () {
          f.options = ta.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
          BX.markDirty();
        });
        body.appendChild(h('div', { class: 'field' }, h('label', {}, 'Options (one per line)'), ta));
      }
      if (f.type === 'text' || f.type === 'textarea' || f.type === 'number') {
        var isNum = f.type === 'number';
        var min = h('input', { type: 'number', step: isNum ? 'any' : '1', min: isNum ? null : '0', 'aria-label': 'Minimum' });
        var max = h('input', { type: 'number', step: isNum ? 'any' : '1', min: isNum ? null : '1', 'aria-label': 'Maximum' });
        min.value = f.min === null ? '' : f.min; max.value = f.max === null ? '' : f.max;
        min.addEventListener('input', function () { f.min = numVal(min.value); BX.markDirty(); });
        max.addEventListener('input', function () { f.max = numVal(max.value); BX.markDirty(); });
        body.appendChild(h('div', { class: 'form-grid' },
          h('div', { class: 'field' }, h('label', {}, isNum ? 'Minimum value' : 'Minimum length'), min),
          h('div', { class: 'field' }, h('label', {}, isNum ? 'Maximum value' : 'Maximum length'), max)));
      }
      if (f.type === 'file') {
        body.appendChild(h('p', { class: 'muted small' }, 'Visitors can attach a PDF, PNG, JPG or DOCX up to 5 MB. Only you can open the files, from the participant details page. A form can have up to 3 file fields.'));
      }
      if (f.type === 'email' || f.type === 'phone' || f.type === 'date') {
        body.appendChild(h('p', { class: 'muted small' }, f.type === 'date' ? 'Visitors pick a date from a calendar.' : 'The format is validated automatically.'));
      }
    }

    return h('div', { class: 'sec-card' },
      h('div', { class: 'sec-head' },
        BX.dragHandle(),
        h('div', { class: 'grow' }, label), typeSel,
        h('label', { class: 'choice small', style: 'margin:0' }, req, ' Required'),
        BX.moveButtons(fields, i, render),
        (body || isOpen) ? null : null,
        h('button', { type: 'button', class: 'icon-btn', onclick: function () { open[f.key] = !isOpen; render(); } }, isOpen ? 'Hide' : 'More'),
        h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'Remove field', onclick: function () {
          if (window.confirm('Remove the "' + (f.label || 'untitled') + '" field?')) { fields.splice(i, 1); BX.markDirty(); render(); }
        } }, '✕')),
      body);
  }

  function render() {
    var y = window.scrollY;
    root.textContent = '';
    var list = h('div', {});
    if (!fields.length) list.appendChild(h('div', { class: 'empty small' }, 'No extra fields. Visitors will only give name, email and ticket.'));
    fields.forEach(function (f, i) { list.appendChild(card(f, i)); });
    BX.sortable(list, fields, render);

    var presets = h('div', { class: 'row gap wrap' });
    cfg.presets.forEach(function (p) {
      var exists = fields.some(function (f) { return f.label === p.label; });
      presets.appendChild(h('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: exists, onclick: function () {
        var f = newField({ label: p.label, type: p.type, required: !!p.required, options: (p.options || []).slice(), min: p.min, max: p.max });
        fields.push(f); BX.markDirty(); render();
      } }, '+ ' + p.label));
    });

    root.appendChild(h('div', { class: 'card' }, h('h2', {}, 'Form fields'), list,
      h('button', { type: 'button', class: 'btn btn-sm mt', onclick: function () { var f = newField(); fields.push(f); BX.markDirty(); render(); } }, '+ Add custom field')));
    root.appendChild(h('div', { class: 'card' }, h('h2', {}, 'Quick add'), h('p', { class: 'muted small' }, 'Common fields, one click.'), presets));
    window.scrollTo(0, y);
  }

  function validate() {
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!f.label.trim()) return 'Field ' + (i + 1) + ' needs a label.';
      if (CHOICE.indexOf(f.type) !== -1 && !f.options.length) return '"' + f.label + '" needs at least one option.';
      if (f.min !== null && f.max !== null && f.min > f.max) return '"' + f.label + '": minimum is greater than maximum.';
    }
    return null;
  }

  document.getElementById('save-btn').addEventListener('click', function (e) {
    var err = validate();
    if (err) { BX.setStatus(err, 'err'); return; }
    BX.save(cfg.saveUrl, { fields: fields }, e.currentTarget);
  });

  render();
})();
