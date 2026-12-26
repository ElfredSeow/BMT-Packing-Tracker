/* BMT Packing Buddy: nightly stock-check reminder.
   Uses @capacitor/local-notifications through window.Capacitor.Plugins.LocalNotifications (the native runtime injects
   it; there is no bundler). In a plain browser every method resolves to 'unavailable' and nothing throws. */
(function () {
  'use strict';

  var IDS = [2201, 2202, 2203, 2204, 2205, 2206, 2207];
  var TEST_ID = 2299;
  var CHANNEL = 'nightly';
  var SMALL_ICON = 'ic_stat_bmt';
  var DEBOUNCE_MS = 2000;

  var started = false;
  var timer = null;
  var running = false;
  var again = false;
  var lastKey = null;

  function plugin() {
    try {
      var cap = window.Capacitor;
      if (!cap || !cap.Plugins || !cap.Plugins.LocalNotifications) return null;
      if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
      return cap.Plugins.LocalNotifications;
    } catch (e) { return null; }
  }

  function call(p, name, arg) {
    try {
      if (!p || typeof p[name] !== 'function') return Promise.resolve(undefined);
      return Promise.resolve(arg === undefined ? p[name]() : p[name](arg));
    } catch (e) { return Promise.reject(e); }
  }

  function mapPerm(v) {
    if (v === 'granted') return 'granted';
    return 'denied';
  }

  function state() {
    try { return window.Store && window.Store.getState ? window.Store.getState() : null; } catch (e) { return null; }
  }

  function nightly(st, nowMs) {
    try {
      if (window.Store && window.Store.sel && window.Store.sel.nightly) return window.Store.sel.nightly(st, nowMs);
    } catch (e) { /* fall through */ }
    return { title: 'Stock check before lights out', body: 'Open the app and check your stock.' };
  }

  function parseTime(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    var h = m ? Math.min(23, +m[1]) : 22;
    var mi = m ? Math.min(59, +m[2]) : 0;
    return { h: h, m: mi };
  }

  function ensureChannel(p) {
    return call(p, 'createChannel', {
      id: CHANNEL, name: 'Nightly stock check', description: 'Reminder to check your stock before lights out',
      importance: 4, visibility: 1, vibration: true
    }).catch(function () {});
  }

  function exactAllowed(p) {
    return call(p, 'checkExactNotificationSetting').then(function (r) {
      return !r || !r.exact_alarm || r.exact_alarm === 'granted';
    }, function () { return false; });
  }

  function cancelIds(p, ids) {
    return call(p, 'cancel', { notifications: ids.map(function (id) { return { id: id }; }) }).catch(function () {});
  }

  function doReschedule() {
    var p = plugin();
    if (!p) return Promise.resolve('unavailable');
    var st = state();
    if (!st || !st.profile) return Promise.resolve('unavailable');
    var prof = st.profile;
    if (prof.reminderOn === false || !prof.onboarded) {
      lastKey = null;
      return cancelIds(p, IDS).then(function () { return 'off'; });
    }
    var t = parseTime(prof.reminderTime);
    var now = new Date();
    var first = new Date(now.getFullYear(), now.getMonth(), now.getDate(), t.h, t.m, 0, 0);
    if (first.getTime() <= now.getTime() + 15000) first = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1, t.h, t.m, 0, 0);
    var list = [];
    for (var i = 0; i < IDS.length; i++) {
      var at = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i, t.h, t.m, 0, 0);
      var n = nightly(st, i === 0 ? Date.now() : at.getTime()) || {};
      list.push({ id: IDS[i], at: at, title: n.title || 'Stock check before lights out', body: n.body || 'Check your stock.' });
    }
    var key = JSON.stringify(list.map(function (x) { return [x.id, +x.at, x.title, x.body]; }));
    if (key === lastKey) return Promise.resolve('unchanged');
    return call(p, 'checkPermissions').then(function (r) {
      if (!r || r.display !== 'granted') return 'denied';
      return ensureChannel(p).then(function () { return exactAllowed(p); }).then(function (exact) {
        return cancelIds(p, IDS).then(function () {
          return call(p, 'schedule', {
            notifications: list.map(function (x) {
              return {
                id: x.id, title: x.title, body: x.body, largeBody: x.body, channelId: CHANNEL, smallIcon: SMALL_ICON,
                schedule: { at: x.at, allowWhileIdle: true }, isExactNotification: exact
              };
            })
          });
        }).then(function () { lastKey = key; return 'scheduled'; });
      });
    }).catch(function () { return 'error'; });
  }

  function reschedule() {
    // Serialise runs so two overlapping reschedules never interleave cancel and schedule.
    if (running) { again = true; return Promise.resolve('queued'); }
    running = true;
    return doReschedule().then(function (r) {
      running = false;
      if (again) { again = false; return reschedule(); }
      return r;
    }, function () { running = false; return 'error'; });
  }

  function later() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; reschedule(); }, DEBOUNCE_MS);
  }

  function status() {
    var p = plugin();
    if (!p) return Promise.resolve('unavailable');
    return call(p, 'checkPermissions').then(function (r) {
      return r && r.display === 'granted' ? 'granted' : 'denied';
    }, function () { return 'unavailable'; });
  }

  function requestPermission() {
    var p = plugin();
    if (!p) return Promise.resolve('unavailable');
    return call(p, 'requestPermissions').then(function (r) {
      var res = mapPerm(r && r.display);
      if (res !== 'granted') return res;
      // Exact alarms (Android 12+): opens the system "Alarms & reminders" page once if still needed.
      return exactAllowed(p).then(function (ok) {
        if (ok) return null;
        return call(p, 'changeExactNotificationSetting').catch(function () {});
      }).then(function () { lastKey = null; reschedule(); return 'granted'; });
    }, function () { return 'denied'; });
  }

  function test() {
    var p = plugin();
    if (!p) return Promise.resolve('unavailable');
    var st = state();
    var n = (st && nightly(st, Date.now())) || {};
    return status().then(function (s) {
      if (s !== 'granted') return s;
      return ensureChannel(p).then(function () {
        return call(p, 'schedule', {
          notifications: [{
            id: TEST_ID, title: n.title || 'Stock check before lights out', body: n.body || 'Check your stock.',
            channelId: CHANNEL, smallIcon: SMALL_ICON, schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
            isExactNotification: false
          }]
        });
      }).then(function () { return 'scheduled'; }, function () { return 'error'; });
    });
  }

  function init() {
    if (started) return;
    started = true;
    try {
      if (window.Store && window.Store.subscribe) window.Store.subscribe(later);
    } catch (e) { /* ignore */ }
    if (plugin()) later();
  }

  function cancelAll() { var p = plugin(); lastKey = null; return p ? cancelIds(p, IDS.concat([2299])) : Promise.resolve(); }
  window.Notify = { cancelAll: cancelAll, init: init, reschedule: reschedule, requestPermission: requestPermission, status: status, test: test };
})();
