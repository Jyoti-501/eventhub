// Shared helpers for the three builders. Everything is built with DOM APIs (never innerHTML),
// so user text can never be interpreted as markup.
window.BX = (function () {
  function h(tag, attrs) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v === null || v === undefined) return;
      if (k === 'class') el.className = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) return c.forEach(function (x) { append(el, x); });
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }

  var statusEl = document.getElementById('status');
  var dirty = false;
  function setStatus(text, kind) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = 'status-text' + (kind ? ' ' + kind : '');
  }
  function markDirty() {
    dirty = true;
    setStatus('Unsaved changes', '');
  }
  window.addEventListener('beforeunload', function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  function toast(msg) {
    var t = h('div', { class: 'toast', role: 'status' }, msg);
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2200);
  }

  // POST JSON and show progress on the save button.
  function save(url, payload, btn) {
    var label = btn.textContent;
    btn.setAttribute('aria-busy', 'true');
    btn.disabled = true;
    setStatus('Saving…', '');
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
      })
      .then(function (res) {
        if (res.ok) {
          dirty = false;
          setStatus('All changes saved', 'ok');
          toast('Saved ✓');
          return true;
        }
        if (res.status === 401) { setStatus('Your session expired. Please log in again.', 'err'); return false; }
        setStatus(res.data.error || 'Could not save. Please try again.', 'err');
        return false;
      })
      .catch(function () { setStatus('Network error. Check your connection and try again.', 'err'); return false; })
      .then(function (ok) { btn.removeAttribute('aria-busy'); btn.disabled = false; btn.textContent = label; return ok; });
  }

  function uid(prefix) { return prefix + Math.random().toString(36).slice(2, 8); }

  function move(arr, i, dir) {
    var j = i + dir;
    if (j < 0 || j >= arr.length) return false;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    return true;
  }

  function moveButtons(arr, i, rerender) {
    return [
      h('button', { type: 'button', class: 'icon-btn', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: function () { if (move(arr, i, -1)) { markDirty(); rerender(); } } }, '↑'),
      h('button', { type: 'button', class: 'icon-btn', title: 'Move down', 'aria-label': 'Move down', disabled: i === arr.length - 1, onclick: function () { if (move(arr, i, 1)) { markDirty(); rerender(); } } }, '↓'),
    ];
  }

  // ---- drag and drop reordering (the arrow buttons stay for keyboard and touch users) ----
  function dragHandle() {
    return h('span', { class: 'drag-handle', title: 'Drag to reorder', 'aria-hidden': 'true' });
  }

  // list: element whose children are the cards, in the same order as arr. A card can only be
  // dragged by its .drag-handle, so selecting text inside inputs still works normally.
  function sortable(list, arr, rerender) {
    var from = null;
    function clearMarks() {
      Array.prototype.forEach.call(list.children, function (c) { c.classList.remove('drop-before', 'drop-after'); });
    }
    Array.prototype.forEach.call(list.children, function (card, i) {
      var handle = card.querySelector('.drag-handle');
      if (!handle) return;
      handle.addEventListener('mousedown', function () { card.draggable = true; });
      document.addEventListener('mouseup', function () { card.draggable = false; });
      card.addEventListener('dragstart', function (e) {
        from = i;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
        setTimeout(function () { card.classList.add('dragging'); }, 0);
      });
      card.addEventListener('dragend', function () {
        card.draggable = false; card.classList.remove('dragging'); clearMarks(); from = null;
      });
      card.addEventListener('dragover', function (e) {
        if (from === null) return; // not one of our cards (e.g. a file dragged from the desktop)
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        var r = card.getBoundingClientRect();
        clearMarks();
        card.classList.add(e.clientY > r.top + r.height / 2 ? 'drop-after' : 'drop-before');
      });
      card.addEventListener('drop', function (e) {
        if (from === null) return;
        e.preventDefault();
        var r = card.getBoundingClientRect();
        var to = i + (e.clientY > r.top + r.height / 2 ? 1 : 0);
        if (from < to) to--;
        var moved = from; from = null; clearMarks();
        if (to !== moved) {
          var item = arr.splice(moved, 1)[0];
          arr.splice(to, 0, item);
          markDirty();
          rerender();
        }
      });
    });
  }

  function readData() { return JSON.parse(document.getElementById('builder-data').textContent); }

  return { h: h, save: save, uid: uid, move: move, moveButtons: moveButtons, dragHandle: dragHandle, sortable: sortable, markDirty: markDirty, setStatus: setStatus, readData: readData, toast: toast };
})();
