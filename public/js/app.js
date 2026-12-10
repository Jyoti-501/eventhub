// Small progressive-enhancement helpers used on every page. No inline JS anywhere (CSP forbids it),
// so behaviour is attached through data-* attributes.
(function () {
  // mobile nav
  var toggle = document.querySelector('[data-nav-toggle]');
  var nav = document.getElementById('nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // confirm dialogs: <form data-confirm="Are you sure?">
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.matches && f.matches('form[data-confirm]') && !window.confirm(f.getAttribute('data-confirm'))) {
      e.preventDefault();
    }
  }, true);

  // at least one checkbox in a required checkbox group
  document.addEventListener('submit', function (e) {
    var groups = e.target.querySelectorAll ? e.target.querySelectorAll('[data-checkbox-required]') : [];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      var any = g.querySelector('input[type=checkbox]:checked');
      var msg = g.querySelector('.js-error');
      if (!any) {
        e.preventDefault();
        if (!msg) {
          msg = document.createElement('div');
          msg.className = 'field-error js-error';
          msg.textContent = 'Select at least one option.';
          g.appendChild(msg);
        }
        g.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      } else if (msg) { msg.remove(); }
    }
  });

  // loading state: <form data-loading>. Runs after validation passes and the submit isn't cancelled.
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f.matches || !f.matches('form[data-loading]')) return;
    setTimeout(function () {
      if (e.defaultPrevented) return;
      var btns = f.querySelectorAll('button[type=submit]');
      btns.forEach(function (b) { b.setAttribute('aria-busy', 'true'); b.disabled = true; });
    }, 0);
  });
  // bfcache: restore buttons when the user comes back with the Back button
  window.addEventListener('pageshow', function (ev) {
    if (!ev.persisted) return;
    document.querySelectorAll('button[aria-busy]').forEach(function (b) { b.removeAttribute('aria-busy'); b.disabled = false; });
  });

  // copy to clipboard: <button data-copy="#selector">
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-copy]');
    if (btn) {
      var el = document.querySelector(btn.getAttribute('data-copy'));
      if (el) {
        var done = function () { var t = btn.textContent; btn.textContent = 'Copied!'; setTimeout(function () { btn.textContent = t; }, 1500); };
        if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(done);
        else { el.select(); document.execCommand('copy'); done(); }
      }
    }
    if (e.target.closest && e.target.closest('[data-print]')) window.print();
  });
})();
