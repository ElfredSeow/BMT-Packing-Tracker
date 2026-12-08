/* Tekong Stockpile v2 - UI entry: render loop, loading/error states, init. */
(function () {
  'use strict';
  var UI = window.UI, h = UI.h, lastKey = null, lastErr = null, redirecting = false;

  function skeleton() {
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(true, [UI.headline('Used today')]));
    root.appendChild(h('div', { class: 'body', 'aria-busy': 'true' }, [h('div', { class: 'used-row' }, [h('div', { class: 'skel', style: 'flex:1' }), h('div', { class: 'skel', style: 'flex:1' })]), h('div', { class: 'skel', style: 'height:48px;border-radius:999px' }), h('div', { class: 'skel', style: 'height:96px' })]));
    return root;
  }
  function loadFailed(st) {
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.headline('Stockpile')]));
    root.appendChild(h('div', { class: 'body pull' }, h('div', { class: 'notice glass', role: 'alert' }, [
      h('b', { text: 'Could not load your kit' }), h('span', { class: 'helper', style: 'padding:0', text: st.loadError }),
      h('button', { type: 'button', class: 'btn primary', text: 'Try again', onclick: function () { window.Store.syncNow(); } })])));
    return root;
  }

  UI.render = function () {
    var st = UI.state = window.Store.getState(), view = document.getElementById('view');
    if (!view) return;
    var route = UI.parse(), key = location.hash.split('?')[0];
    var act = document.activeElement, fk = act && act.getAttribute && act.getAttribute('data-k'), ss = null, se = null;
    if (fk && act.selectionStart != null) { try { ss = act.selectionStart; se = act.selectionEnd; } catch (e) {} }
    var sy = window.scrollY, el;
    if (!st.ready) el = st.loadError ? loadFailed(st) : skeleton();
    else {
      var fn = UI.screens[route.name];
      el = fn ? fn(st, route) : null;
      if (!el) {
        if (!redirecting) { redirecting = true; setTimeout(function () { redirecting = false; }, 50); history.replaceState(null, '', '#/'); route = { name: 'home', params: {} }; el = UI.screens.home(st, route); }
        else el = UI.screens.home(st, route);
      }
    }
    view.textContent = '';
    view.appendChild(el);
    var app = document.getElementById('app'), old = app.querySelector('.tabbar');
    if (old) old.remove();
    var tb = document.getElementById('toasts');
    if (route.name === 'item') tb.classList.add('noTab'); else { tb.classList.remove('noTab'); app.appendChild(UI.tabbar(route)); }
    if (key !== lastKey) { window.scrollTo(0, 0); lastKey = key; } else window.scrollTo(0, sy);
    if (fk) {
      var nf = view.querySelector('[data-k="' + fk.replace(/"/g, '\\"') + '"]');
      if (nf) { try { nf.focus({ preventScroll: true }); if (ss != null) nf.setSelectionRange(ss, se); } catch (e) {} }
    }
    document.title = (st.title || 'Tekong Stock Pile');
    if (st.lastError && st.lastError !== lastErr) UI.toast(st.lastError);
    lastErr = st.lastError;
    if (UI.logDyn) UI.refreshLog();
    if (UI.picker) UI.refreshPicker();
  };

  function start() {
    UI.loadPrefs();
    window.Store.subscribe(function () { UI.render(); });
    window.addEventListener('hashchange', function () { if (UI.picker) UI.closePicker(true); if (UI.sheet) UI.closeSheet(); UI.render(); });
    UI.render();
    window.Store.init();
    // Countdowns on Home and Book out refresh every 30 s.
    setInterval(function () { var n = UI.parse().name; if (n === 'home' || n === 'bookout') UI.render(); }, 30000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
