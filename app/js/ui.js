/* BMT Packing Buddy - UI entry: render loop, welcome gate, init. */
(function () {
  'use strict';
  var UI = window.UI, h = UI.h, lastKey = null, redirecting = false;

  UI.render = function () {
    var st = UI.state = window.Store.getState(), view = document.getElementById('view');
    if (!view) return;
    var route = UI.parse(), key = location.hash.split('?')[0];
    var act = document.activeElement, fk = act && act.getAttribute && act.getAttribute('data-k'), ss = null, se = null;
    if (fk && act.selectionStart != null) { try { ss = act.selectionStart; se = act.selectionEnd; } catch (e) {} }
    var sy = window.scrollY, el;
    var welcome = !!(st.ready && st.profile && !st.profile.onboarded);
    if (!st.ready) el = h('div', { class: 'screen' });
    else if (welcome) el = UI.screens.welcome(st, route);
    else {
      var fn = UI.screens[route.name];
      el = fn ? fn(st, route) : null;
      if (!el) {
        if (!redirecting) { redirecting = true; setTimeout(function () { redirecting = false; }, 50); history.replaceState(null, '', '#/'); route = { name: 'home', params: {} }; el = UI.screens.home(st, route); }
        else el = UI.screens.home(st, route);
      }
    }
    // layout hook only: lets CSS shape each screen on tablets
    if (el && el.classList) el.classList.add(welcome ? 's-welcome' : 's-' + route.name);
    view.textContent = '';
    view.appendChild(el);
    var app = document.getElementById('app'), old = app.querySelector('.tabbar');
    if (old) old.remove();
    var tb = document.getElementById('toasts');
    if (welcome || !st.ready) { tb.classList.add('noTab'); }
    else if (route.name === 'item') tb.classList.add('noTab'); else { tb.classList.remove('noTab'); app.appendChild(UI.tabbar(route)); }
    if (key !== lastKey) { window.scrollTo(0, 0); lastKey = key; } else window.scrollTo(0, sy);
    if (fk) {
      var nf = view.querySelector('[data-k="' + fk.replace(/"/g, '\\"') + '"]');
      if (nf) { try { nf.focus({ preventScroll: true }); if (ss != null) nf.setSelectionRange(ss, se); } catch (e) {} }
    }
    document.title = st.title || 'BMT Packing Buddy';
    if (UI.logDyn) UI.refreshLog();
    if (UI.picker) UI.refreshPicker();
    // Tutorial: once, right after the welcome screen (also if the app was closed during it).
    if (st.ready && st.profile && st.profile.onboarded && st.profile.tutorialDone === false && !UI.tut && UI.openTutorial) UI.openTutorial(UI.mode(st));
  };

  function start() {
    UI.loadPrefs();
    window.Store.subscribe(function () { UI.render(); });
    window.addEventListener('hashchange', function () { if (UI.picker) UI.closePicker(true); if (UI.sheet) UI.closeSheet(); UI.render(); });
    UI.render();
    window.Store.init();
    if (window.Notify && window.Notify.init) { try { window.Notify.init(); } catch (e) {} }
    UI.render();
    // Countdowns on Home and Book out refresh every 30 s.
    setInterval(function () { var n = UI.parse().name; if (n === 'home' || n === 'bookout') UI.render(); }, 30000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
