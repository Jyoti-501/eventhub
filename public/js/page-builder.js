// Landing page builder: template, theme, headline, ordered sections (add / remove / reorder / edit).
(function () {
  var BX = window.BX, h = BX.h;
  var cfg = BX.readData();
  var page = cfg.page;
  var defs = cfg.defs;
  var root = document.getElementById('builder');
  var openIds = {}; // which section cards are expanded (UI state only)
  var uploading = false;

  function bind(obj, key, el) {
    el.addEventListener('input', function () { obj[key] = el.value; BX.markDirty(); });
    return el;
  }

  function uploadImage(file, done) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { BX.toast('Image must be 3 MB or smaller'); return; }
    var fd = new FormData();
    fd.append('image', file);
    uploading = true;
    BX.setStatus('Uploading image…', '');
    fetch(cfg.uploadUrl, { method: 'POST', body: fd, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        uploading = false;
        if (!res.ok) { BX.setStatus(res.d.error || 'Upload failed', 'err'); return; }
        BX.markDirty();
        done(res.d.url);
      })
      .catch(function () { uploading = false; BX.setStatus('Upload failed. Check your connection.', 'err'); });
  }

  // one input for a field definition {k,label,type}
  function fieldInput(obj, f) {
    var wrap = h('div', { class: 'field' }, h('label', {}, f.label));
    if (f.type === 'textarea') {
      wrap.appendChild(bind(obj, f.k, h('textarea', { maxlength: 4000 }, obj[f.k] || '')));
    } else if (f.type === 'image') {
      var preview = obj[f.k] ? h('img', { class: 'thumb', src: obj[f.k], alt: '' }) : null;
      var file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', onchange: function () {
        uploadImage(file.files[0], function (url) { obj[f.k] = url; render(); });
      } });
      wrap.appendChild(h('div', { class: 'row gap wrap' }, preview, file,
        obj[f.k] ? h('button', { type: 'button', class: 'icon-btn danger', onclick: function () { obj[f.k] = ''; BX.markDirty(); render(); } }, 'Remove') : null));
    } else {
      var type = f.type === 'url' ? 'url' : f.type === 'email' ? 'email' : 'text';
      var input = h('input', { type: type, maxlength: 200, placeholder: f.type === 'url' ? 'https://…' : '' });
      input.value = obj[f.k] || '';
      wrap.appendChild(bind(obj, f.k, input));
    }
    return wrap;
  }

  function sectionCard(s, i) {
    var def = defs[s.type];
    var open = !!openIds[s.id];
    var body = null;
    if (open) {
      body = h('div', { class: 'sec-body' });
      if (def.note) body.appendChild(h('p', { class: 'muted' }, def.note + ' ', h('a', { href: cfg.detailsUrl }, 'Edit event details')));
      (def.fields || []).forEach(function (f) { body.appendChild(fieldInput(s, f)); });
      if (def.list) {
        s.items = s.items || [];
        s.items.forEach(function (it, n) {
          var box = h('div', { class: 'item-box' });
          def.list.fields.forEach(function (f) { box.appendChild(fieldInput(it, f)); });
          box.appendChild(h('div', { class: 'row gap' },
            BX.moveButtons(s.items, n, render),
            h('button', { type: 'button', class: 'icon-btn danger', onclick: function () { s.items.splice(n, 1); BX.markDirty(); render(); } }, 'Remove ' + def.list.itemLabel.toLowerCase())));
          body.appendChild(box);
        });
        body.appendChild(h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: function () {
          var it = {}; def.list.fields.forEach(function (f) { it[f.k] = ''; });
          s.items.push(it); BX.markDirty(); render();
        } }, '+ Add ' + def.list.itemLabel.toLowerCase()));
      }
    }
    var titleInput = bind(s, 'title', h('input', { type: 'text', maxlength: 100, 'aria-label': 'Section title' }));
    titleInput.value = s.title;
    var visible = h('input', { type: 'checkbox', onchange: function (e) { s.visible = e.target.checked; BX.markDirty(); } });
    visible.checked = s.visible !== false;
    return h('div', { class: 'sec-card' },
      h('div', { class: 'sec-head' },
        BX.dragHandle(),
        h('span', { class: 'muted small', style: 'min-width:110px' }, def.label),
        h('div', { class: 'grow' }, titleInput),
        h('label', { class: 'choice small', style: 'margin:0' }, visible, ' Show'),
        BX.moveButtons(page.sections, i, render),
        h('button', { type: 'button', class: 'icon-btn', 'aria-expanded': open ? 'true' : 'false', onclick: function () { openIds[s.id] = !open; render(); } }, open ? 'Close' : 'Edit'),
        h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'Remove section', onclick: function () {
          if (window.confirm('Remove the "' + s.title + '" section?')) { page.sections.splice(i, 1); BX.markDirty(); render(); }
        } }, '✕')),
      body);
  }

  function render() {
    // keep scroll position stable across re-renders
    var y = window.scrollY;
    root.textContent = '';

    // --- look & feel ---
    var templates = h('div', { class: 'template-grid' });
    cfg.templates.forEach(function (t) {
      templates.appendChild(h('button', { type: 'button', class: 'template-opt' + (page.template === t.id ? ' sel' : ''), 'aria-pressed': page.template === t.id ? 'true' : 'false',
        onclick: function () { page.template = t.id; BX.markDirty(); render(); } },
        h('span', { class: 'prev prev-' + t.id }), h('span', { class: 'info' }, h('b', {}, t.name), h('span', { class: 'muted small' }, t.desc))));
    });

    var font = h('select', { onchange: function (e) { page.theme.font = e.target.value; BX.markDirty(); } },
      cfg.fonts.map(function (f) { return h('option', { value: f, selected: f === page.theme.font }, f); }));
    function color(key, label) {
      var i = h('input', { type: 'color', 'aria-label': label, oninput: function (e) { page.theme[key] = e.target.value; BX.markDirty(); } });
      i.value = page.theme[key];
      return h('div', { class: 'field' }, h('label', {}, label), i);
    }

    var palette = h('div', { class: 'palette' }, (cfg.palettes || []).map(function (p) {
      return h('button', { type: 'button', class: 'swatch', style: '--a:' + p.primary + ';--b:' + p.accent, title: 'Apply the ' + p.name + ' palette',
        onclick: function () { ['primary', 'accent', 'background', 'text'].forEach(function (k) { page.theme[k] = p[k]; }); BX.markDirty(); render(); } }, h('i', {}), p.name);
    }));

    var hero = h('div', { class: 'field' }, h('label', {}, 'Hero banner image'));
    var heroFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', onchange: function () {
      uploadImage(heroFile.files[0], function (url) { page.heroImage = url; render(); });
    } });
    hero.appendChild(h('div', { class: 'row gap wrap' }, page.heroImage ? h('img', { class: 'thumb', src: page.heroImage, alt: '' }) : null, heroFile,
      page.heroImage ? h('button', { type: 'button', class: 'icon-btn danger', onclick: function () { page.heroImage = ''; BX.markDirty(); render(); } }, 'Remove') : null));
    hero.appendChild(h('div', { class: 'hint' }, 'Wide image, max 3 MB. Defaults to your event banner if empty.'));

    var headline = bind(page, 'headline', h('input', { type: 'text', maxlength: 150 })); headline.value = page.headline || '';
    var tagline = bind(page, 'tagline', h('input', { type: 'text', maxlength: 250 })); tagline.value = page.tagline || '';

    root.appendChild(h('div', { class: 'card' },
      h('h2', {}, '1. Template'), templates,
      h('h2', { style: 'margin-top:20px' }, '2. Headline & look'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Page headline'), headline),
        h('div', { class: 'field' }, h('label', {}, 'Tagline'), tagline)),
      hero,
      h('div', { class: 'field' }, h('label', {}, 'Ready-made palettes'), palette),
      h('div', { class: 'row gap wrap' }, color('primary', 'Main color'), color('accent', 'Highlight color'), color('background', 'Background'), color('text', 'Text color'),
        h('div', { class: 'field' }, h('label', {}, 'Font'), font))));

    // --- sections ---
    var list = h('div', {});
    if (!page.sections.length) list.appendChild(h('div', { class: 'empty small' }, 'No sections yet. Add one below.'));
    page.sections.forEach(function (s, i) { list.appendChild(sectionCard(s, i)); });
    BX.sortable(list, page.sections, render);

    var typeSel = h('select', { 'aria-label': 'Section type' },
      Object.keys(defs).map(function (k) { return h('option', { value: k }, defs[k].label); }));
    root.appendChild(h('div', { class: 'card' },
      h('h2', {}, '3. Sections'),
      h('p', { class: 'muted small' }, 'Drag a section by its handle, or use the arrows. Sections with no content are hidden automatically on the public page.'),
      list,
      h('div', { class: 'row gap wrap mt' }, typeSel,
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: function () {
          var type = typeSel.value;
          var s = { id: BX.uid('s'), type: type, title: defs[type].label, visible: true, items: [] };
          (defs[type].fields || []).forEach(function (f) { s[f.k] = ''; });
          page.sections.push(s); openIds[s.id] = true; BX.markDirty(); render();
        } }, '+ Add section'))));
    window.scrollTo(0, y);
  }

  document.getElementById('save-btn').addEventListener('click', function (e) {
    if (uploading) { BX.toast('Wait for the upload to finish'); return; }
    if (!(page.headline || '').trim()) { BX.setStatus('The page needs a headline.', 'err'); return; }
    BX.save(cfg.saveUrl, page, e.currentTarget);
  });

  render();
})();
