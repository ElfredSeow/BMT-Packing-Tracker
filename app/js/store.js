/* BMT Packing Buddy: data layer. Defines window.Store (see CONTRACT.md).
   Fully offline: all state lives in memory and is saved to localStorage after every change. No network, no account. */
(function () {
  'use strict';

  var CATS = ['Toiletries', 'Skincare', 'Remedies', 'Clothing', 'Food', 'Supplies'];
  var DEFAULT_TITLE = 'BMT Packing Buddy';
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var KEY_STATE = 'bmtpack.state.v1';
  var BACKUP_APP = 'bmt-packing-tracker';
  var LOG_MAX = 1000, DAY_MS = 86400000, SGT_MS = 8 * 3600000;

  /* ---------- internal state ---------- */
  var S = { items: [], log: [], notes: [], homeList: [], bookoutAt: null, bookinAt: null, title: DEFAULT_TITLE,
            profile: null, packing: [], ready: false, loadError: null, lastError: null };
  var inited = false, lastStamp = 0;
  var subs = [], snap = null, notifyPending = false;

  /* ---------- small helpers ---------- */
  function sum(a) { return a.reduce(function (t, n) { return t + n; }, 0); }
  function clampPct(n) { return Math.max(0, Math.min(100, Math.round(n))); }
  function str(v) { return typeof v === 'string' ? v : ''; }
  function num(v) { return typeof v === 'number' && isFinite(v); }
  function byOrder(a, b) { return a.order - b.order || a.name.localeCompare(b.name); }
  function byAtDesc(a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0); }
  function get(id) { return S.items.find(function (i) { return i.id === id; }); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function slug(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item'; }
  // Normalise any date string (including "2026-11-13 22:25:31.916+00") to an ISO string.
  function toIso(v) {
    if (typeof v !== 'string' || !v) return '';
    var t = Date.parse(v);
    if (!isFinite(t)) t = Date.parse(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
    return isFinite(t) ? new Date(t).toISOString() : v;
  }
  // Strictly increasing timestamps (also above `floor`), so "did the item change since?" can compare updatedAt.
  function stamp(floorIso) {
    var t = Math.max(Date.now(), lastStamp + 1, (Date.parse(floorIso) || 0) + 1);
    lastStamp = t;
    return new Date(t).toISOString();
  }
  function uuid() {
    try { if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID(); } catch (e) { /* fall through */ }
    var b = new Uint8Array(16);
    try { window.crypto.getRandomValues(b); } catch (e) { for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var x = Array.prototype.map.call(b, function (n) { return (n + 256).toString(16).slice(1); }).join('');
    return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20);
  }

  /* ---------- model normalisation ---------- */
  function norm(id, d) {
    d = d || {};
    var kind = d.kind === 'count' ? 'count' : 'levels';
    var levels = Array.isArray(d.levels) ? d.levels.map(Number).filter(isFinite).map(clampPct) : [];
    return {
      id: id,
      name: typeof d.name === 'string' && d.name ? d.name : id,
      category: CATS.indexOf(d.category) > -1 ? d.category : 'Supplies',
      kind: kind,
      levels: kind === 'levels' ? levels : [],
      qty: kind === 'count' && num(d.qty) ? Math.max(0, Math.round(d.qty)) : null,
      used: num(d.used) ? Math.max(0, Math.round(d.used)) : 0,
      unit: str(d.unit),
      lowAt: num(d.lowAt) ? d.lowAt : (kind === 'levels' ? 25 : 0),
      note: str(d.note),
      order: num(d.order) ? d.order : 1e9,
      refillable: d.refillable === true,
      updatedAt: toIso(d.updatedAt)
    };
  }
  function isoOrNull(v) { var t = typeof v === 'string' && v ? Date.parse(v) : NaN; return isFinite(t) ? new Date(t).toISOString() : null; }
  /* ---------- storage (every access guarded; state also lives in memory) ---------- */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function validLog(x) { return x && typeof x.id === 'string' && typeof x.text === 'string'; }

  /* ---------- profile + packing normalisation ---------- */
  var PACK_STATUSES = ['todo', 'packed', 'buy'];
  var MODES = ['prepack', 'inbmt'];
  var CUSTOM_GROUPS = ['must', 'recommend', 'nice'];
  function defaultProfile() { return { enlistDate: null, reminderOn: true, reminderTime: '22:00', onboarded: false, mode: null, tutorialDone: false, enlistNudgeDismissed: false }; }
  function validDate(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var d = new Date(v + 'T00:00:00Z');
    return isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }
  function validTime(v) { return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v); }
  function normProfile(p) {
    var d = defaultProfile(); p = p && typeof p === 'object' ? p : {};
    var onboarded = p.onboarded === true, mode = MODES.indexOf(p.mode) > -1 ? p.mode : null, tut = p.tutorialDone === true;
    // v1.0 profiles (onboarded, no mode) become 'prepack' and never see the new tutorial.
    if (!mode && onboarded) { mode = 'prepack'; tut = true; }
    return { enlistDate: validDate(p.enlistDate) ? p.enlistDate : null, reminderOn: typeof p.reminderOn === 'boolean' ? p.reminderOn : d.reminderOn,
      reminderTime: validTime(p.reminderTime) ? p.reminderTime : d.reminderTime, onboarded: onboarded, mode: mode, tutorialDone: tut, enlistNudgeDismissed: p.enlistNudgeDismissed === true };
  }
  function normStock(s) {
    if (!s || typeof s !== 'object') return null;
    return { category: CATS.indexOf(s.category) > -1 ? s.category : 'Supplies', kind: s.kind === 'count' ? 'count' : 'levels',
      qty: num(s.qty) ? Math.max(0, Math.round(s.qty)) : 1, unit: str(s.unit) };
  }
  function normCustom(c) {
    if (!c || typeof c !== 'object' || !str(c.name)) return null;
    return { name: str(c.name), qty: str(c.qty), tip: str(c.tip), group: CUSTOM_GROUPS.indexOf(c.group) > -1 ? c.group : 'nice', stock: normStock(c.stock) };
  }
  function normPacking(a) {
    var seen = {};
    return (Array.isArray(a) ? a : []).map(function (x) {
      if (!x || typeof x.id !== 'string' || !x.id || seen[x.id]) return null;
      var custom = x.custom ? normCustom(x.custom) : null;
      if (x.custom && !custom) return null;
      var st = PACK_STATUSES.indexOf(x.status) > -1 || x.status === 'hidden' ? x.status : (x.status === 'skip' ? 'hidden' : 'todo');
      if (custom && st === 'hidden') st = 'todo';
      seen[x.id] = 1;
      return { id: x.id, status: st, moved: x.moved === true, custom: custom };
    }).filter(Boolean);
  }
  function seed() { return (window.PACKLIST && window.PACKLIST.items) || []; }
  function seedGroups() { return (window.PACKLIST && window.PACKLIST.groups) || []; }
  function seedById(id) { return seed().filter(function (x) { return x.id === id; })[0]; }

  // Turn untrusted data (storage or an imported backup) into clean state fields. Returns null if it is not a state object.
  function cleanState(o) {
    if (!o || typeof o !== 'object' || !Array.isArray(o.items)) return null;
    var out = {};
    out.items = o.items.filter(function (x) { return x && typeof x.id === 'string'; }).map(function (x) { return norm(x.id, x); }).sort(byOrder);
    out.log = (Array.isArray(o.log) ? o.log : []).filter(validLog).map(function (x) {
      return { id: x.id, itemId: x.itemId ? String(x.itemId) : null, itemName: str(x.itemName), text: x.text, at: toIso(x.at),
        kind: typeof x.kind === 'string' ? x.kind : null, amount: num(x.amount) ? x.amount : null };
    }).sort(byAtDesc).slice(0, LOG_MAX);
    out.notes = (Array.isArray(o.notes) ? o.notes : []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.itemId === 'string' && typeof x.text === 'string'; })
      .map(function (x) { return { id: x.id, itemId: x.itemId, text: x.text, at: toIso(x.at) }; }).sort(byAtDesc);
    out.homeList = (Array.isArray(o.homeList) ? o.homeList : []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.tripKey === 'string'; })
      .map(function (x) { return { id: x.id, tripKey: x.tripKey, itemId: x.itemId ? String(x.itemId) : null, text: str(x.text), done: x.done === true, createdAt: toIso(x.createdAt) }; });
    out.bookoutAt = isoOrNull(o.bookoutAt); out.bookinAt = isoOrNull(o.bookinAt);
    out.title = typeof o.title === 'string' && o.title.trim() && o.title.length <= 40 && o.title !== 'BMT Pack & Stock' ? o.title : DEFAULT_TITLE;
    out.profile = normProfile(o.profile);
    out.packing = normPacking(o.packing);
    return out;
  }
  function apiState(o) {
    S.items = o.items; S.log = o.log; S.notes = o.notes; S.homeList = o.homeList; S.bookoutAt = o.bookoutAt; S.bookinAt = o.bookinAt;
    S.title = o.title; S.profile = o.profile; S.packing = o.packing;
  }
  function resetState() {
    apiState({ items: [], log: [], notes: [], homeList: [], bookoutAt: null, bookinAt: null, title: DEFAULT_TITLE, profile: defaultProfile(), packing: [] });
  }
  function dump() {
    return { items: S.items, log: S.log, notes: S.notes, homeList: S.homeList, bookoutAt: S.bookoutAt, bookinAt: S.bookinAt,
      title: S.title, profile: S.profile, packing: S.packing };
  }
  function save() { return lsSet(KEY_STATE, JSON.stringify(Object.assign({ savedAt: Date.now() }, dump()))); }
  function load() {
    try {
      var raw = lsGet(KEY_STATE);
      if (!raw) return false;
      var o = cleanState(JSON.parse(raw));
      if (!o) return false;
      apiState(o);
      return true;
    } catch (e) { resetState(); return false; }
  }

  /* ---------- state snapshot + subscribers ---------- */
  function build() {
    return { ready: S.ready, loadError: S.loadError, sync: { status: 'ok', pending: 0, lastSyncedAt: null }, title: S.title, items: S.items, log: S.log,
      notes: S.notes, homeList: S.homeList, bookoutAt: S.bookoutAt, bookinAt: S.bookinAt, lastError: S.lastError,
      profile: S.profile, packing: S.packing, netErr: false, booting: false };
  }
  function getState() { return snap || (snap = build()); }
  // Mark state changed; subscribers are called once per microtask burst.
  function touch() {
    snap = null;
    if (notifyPending) return;
    notifyPending = true;
    queueMicrotask(function () {
      notifyPending = false;
      var st = getState();
      subs.slice().forEach(function (fn) { try { fn(st); } catch (e) { /* a bad subscriber must not break the store */ } });
    });
  }
  function subscribe(fn) {
    subs.push(fn);
    return function () { subs = subs.filter(function (f) { return f !== fn; }); };
  }

  /* ---------- write plumbing ---------- */
  function replaceItem(next) {
    S.items = S.items.filter(function (x) { return x.id !== next.id; }).concat([next]).sort(byOrder);
  }
  // Build a log entry and add it to state (newest first).
  function logOp(it, text, kind, amount) {
    var e = { id: uuid(), itemId: it.id, itemName: it.name, text: text, at: stamp(), kind: kind, amount: amount === undefined ? null : amount };
    S.log = [e].concat(S.log).slice(0, LOG_MAX);
    return e;
  }
  // Every change ends here: save everything to localStorage and tell subscribers.
  function persist() {
    S.lastError = null;
    if (!save()) S.lastError = "Couldn't save on this device";
    touch();
  }
  function find(id) {
    var it = get(id);
    return it ? { it: it } : { err: { ok: false, message: S.ready ? 'Item not found' : 'Still loading' } };
  }
  function unitSfx(it) { return it.unit ? ' ' + it.unit : ''; }
  function tag(it, i) { return it.levels.length > 1 ? ' #' + (i + 1) : ''; }

  // One item write + one log write. `changes` are merged into the item; returns the undo for undoable actions.
  function apply(prev, changes, text, kind, amount, undoable) {
    var next = Object.assign({}, prev, changes, { updatedAt: stamp(prev.updatedAt) });
    replaceItem(next);
    var e = logOp(next, text, kind, amount);
    persist();
    var res = { ok: true };
    if (undoable) res.undo = makeUndo(prev, next, e);
    return res;
  }

  // Undo: put the previous item back and remove the log row the action created. Refuses if the item changed since.
  function makeUndo(prev, next, entry) {
    var done = false;
    return function () {
      var cur = get(prev.id);
      if (done || !cur || cur.updatedAt !== next.updatedAt) return { ok: false };
      done = true;
      replaceItem(Object.assign({}, prev, { updatedAt: stamp(cur.updatedAt) }));
      S.log = S.log.filter(function (x) { return x.id !== entry.id; });
      persist();
      return { ok: true };
    };
  }

  /* ---------- actions ---------- */
  function finishAt(it, i) {
    var lv = it.levels.filter(function (_, j) { return j !== i; });
    return apply(it, { levels: lv, used: it.used + 1 }, it.name + tag(it, i) + ' finished (was ' + it.levels[i] + '%)', 'used', 1, true);
  }
  function useOne(id) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind === 'levels') {
      var i = nextIndex(it);
      if (i < 0) return { ok: false, message: 'No ' + it.name + ' left' };
      return finishAt(it, i);
    }
    if (it.qty === null) return { ok: false, message: 'Set a count for ' + it.name + ' first' };
    if (it.qty <= 0) return { ok: false, message: 'No ' + it.name + ' left' };
    return apply(it, { qty: it.qty - 1, used: it.used + 1 },
      it.name + ' used 1 · on hand ' + it.qty + ' → ' + (it.qty - 1) + unitSfx(it), 'used', 1, true);
  }
  // Use a slice (default 10%) of ONE pack. A pack that reaches 0% and is not refillable is finished and removed.
  function useSome(id, i, step) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind !== 'levels') return { ok: false, message: 'Use one for count items' };
    if (typeof i !== 'number' || i % 1 !== 0 || it.levels[i] === undefined) return { ok: false, message: 'Pick a pack' };
    var a = it.levels[i];
    if (a === 0) return { ok: false, message: 'That one is empty' };
    var st = step === undefined ? 10 : Number(step);
    if (!isFinite(st) || st <= 0) return { ok: false, message: 'Not a valid amount' };
    var b = Math.max(0, a - st), res;
    if (b === 0 && !it.refillable) res = finishAt(it, i);
    else {
      var lv = it.levels.slice(); lv[i] = b;
      res = apply(it, { levels: lv }, it.name + tag(it, i) + ' used ' + (a - b) + '% · ' + a + '% → ' + b + '%', 'used', null, true);
    }
    res.finished = b === 0 && !it.refillable; res.from = a; res.to = b; res.index = i;
    return res;
  }
  // Take stock away without using it (took home, gave away...). `used` is left alone.
  var REASONS = ['took home', 'gave away', 'threw away', 'expired'];
  function removeStock(id, spec) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it; spec = spec || {};
    var reason = spec.reason === undefined || spec.reason === null ? 'took home' : spec.reason;
    if (REASONS.indexOf(reason) < 0) return { ok: false, message: 'Pick a reason' };
    var n, ch;
    if (it.kind === 'levels') {
      var ix = Array.isArray(spec.indexes) ? spec.indexes : [];
      if (!ix.length) return { ok: false, message: 'Nothing to remove' };
      var seen = {};
      for (var k = 0; k < ix.length; k++) {
        if (typeof ix[k] !== 'number' || ix[k] % 1 !== 0 || it.levels[ix[k]] === undefined || seen[ix[k]]) return { ok: false, message: 'Pick valid packs' };
        seen[ix[k]] = 1;
      }
      n = ix.length;
      ch = { levels: it.levels.filter(function (_, j) { return !seen[j]; }) };
    } else {
      if (!it.qty) return { ok: false, message: 'Nothing to remove' };
      n = Number(spec.qty);
      if (!isFinite(n) || n % 1 !== 0 || n < 1) return { ok: false, message: 'Enter 1 or more' };
      if (n > it.qty) return { ok: false, message: 'Only ' + it.qty + ' on hand' };
      ch = { qty: it.qty - n };
    }
    var w = unitWord(it, n);
    return apply(it, ch, it.name + ': removed ' + n + (w ? ' ' + w : '') + ' (' + reason + ')', 'remove', n, true);
  }
  function addOne(id) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind === 'levels') return apply(it, { levels: it.levels.concat([100]) }, it.name + ' new container added (100%)', 'restock', 1, true);
    var a = it.qty === null ? 0 : it.qty;
    return apply(it, { qty: a + 1 }, it.name + ' on hand ' + a + ' → ' + (a + 1) + unitSfx(it), 'restock', 1, true);
  }
  function finishContainer(id, i) {
    var f = find(id); if (f.err) return f.err;
    if (f.it.kind !== 'levels' || f.it.levels[i] === undefined) return { ok: false, message: 'No such container' };
    return finishAt(f.it, i);
  }
  function setLevel(id, i, pct) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind !== 'levels' || it.levels[i] === undefined) return { ok: false, message: 'No such container' };
    var b = clampPct(Math.round(Number(pct) / 5) * 5), a = it.levels[i];
    if (!isFinite(b)) return { ok: false, message: 'Not a valid level' };
    if (a === b) return { ok: true };
    if (b === 0 && !it.refillable) return finishAt(it, i);
    var lv = it.levels.slice(); lv[i] = b;
    var refill = it.refillable && a === 0 && b > 0;
    return apply(it, { levels: lv }, it.name + tag(it, i) + ' ' + a + '% → ' + b + '%', refill ? 'restock' : 'adjust', refill ? 1 : null, false);
  }
  function adjustQty(id, delta) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind !== 'count') return { ok: false, message: it.name + ' is not counted' };
    var a = it.qty === null ? 0 : it.qty, b = Math.max(0, a + Math.round(Number(delta) || 0));
    if (a === b) return { ok: true };
    return apply(it, { qty: b }, it.name + ' on hand ' + a + ' → ' + b + unitSfx(it), 'adjust', null, false);
  }
  function adjustUsed(id, delta) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it, a = it.used, b = Math.max(0, a + Math.round(Number(delta) || 0));
    if (a === b) return { ok: true };
    var word = it.kind === 'levels' ? ' finished ' : (it.category === 'Clothing' ? ' worn ' : ' used ');
    return apply(it, { used: b }, it.name + word + a + ' → ' + b, 'adjust', null, false);
  }
  function setCount(id, n) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind !== 'count') return { ok: false, message: it.name + ' is not counted' };
    n = Math.round(Number(n));
    if (!isFinite(n) || n < 0) return { ok: false, message: 'Enter 0 or more' };
    if (it.qty === n) return { ok: true };
    return apply(it, { qty: n }, it.name + ' clean count set to ' + n + unitSfx(it), 'adjust', null, false);
  }
  function markWashed(id) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    if (it.kind !== 'count' || it.category !== 'Clothing' || it.used <= 0) return { ok: false, message: 'Nothing to wash' };
    var q = (it.qty === null ? 0 : it.qty) + it.used;
    return apply(it, { qty: q, used: 0 }, it.name + ': ' + it.used + ' washed, ' + q + ' clean now', 'wash', it.used, false);
  }
  function setRefillable(id, b) {
    var f = find(id); if (f.err) return f.err;
    b = b === true;
    if (f.it.refillable === b) return { ok: true };
    return apply(f.it, { refillable: b }, f.it.name + ' refillable ' + (b ? 'on' : 'off'), 'edit', null, false);
  }
  function editItem(id, patch) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it, p = patch || {}, ch = {}, parts = [], name = it.name;
    if (p.name !== undefined) {
      var nn = String(p.name).trim().slice(0, 40);
      if (!nn) return { ok: false, message: 'Name needed' };
      if (nn !== it.name) { ch.name = nn; name = nn; parts.push('Renamed ' + it.name + ' → ' + nn); }
    }
    if (p.category !== undefined && p.category !== it.category) {
      if (CATS.indexOf(p.category) < 0) return { ok: false, message: 'Pick a category' };
      ch.category = p.category; parts.push(name + ' moved to ' + p.category);
    }
    if (p.unit !== undefined) {
      var u = String(p.unit).trim();
      if (u !== it.unit) { ch.unit = u; parts.push(name + ' unit set to ' + (u || 'none')); }
    }
    if (p.lowAt !== undefined) {
      var lo = Number(p.lowAt);
      if (!isFinite(lo) || lo < 0) return { ok: false, message: 'Low mark must be 0 or more' };
      lo = Math.round(lo);
      if (lo !== it.lowAt) { ch.lowAt = lo; parts.push(name + ' low mark ' + it.lowAt + ' → ' + lo); }
    }
    if (p.note !== undefined && String(p.note) !== it.note) { ch.note = String(p.note); parts.push(name + ' note edited'); }
    if (!parts.length) return { ok: true };
    return apply(it, ch, parts.join('; '), 'edit', null, false);
  }
  function addItem(spec) {
    spec = spec || {};
    if (!S.ready) return { ok: false, message: 'Still loading' };
    var name = String(spec.name || '').trim().slice(0, 40);
    if (!name) return { ok: false, message: 'Name needed' };
    var kind = spec.kind === 'count' ? 'count' : 'levels';
    var id = slug(name), n = 2;
    while (get(id)) { id = slug(name) + '-' + n; n++; }
    var maxOrder = S.items.reduce(function (m, x) { return Math.max(m, x.order < 1e9 ? x.order : 0); }, 0);
    var it = { id: id, name: name, category: CATS.indexOf(spec.category) > -1 ? spec.category : 'Supplies', kind: kind,
      levels: [], qty: null, used: 0, unit: String(spec.unit || '').trim(), lowAt: 25, note: '', order: maxOrder + 1,
      refillable: false, updatedAt: stamp() };
    var amount;
    if (kind === 'levels') {
      var c = Math.round(Number(spec.count)); if (!isFinite(c)) c = 1;
      c = Math.max(1, Math.min(20, c));
      for (var k = 0; k < c; k++) it.levels.push(100);
      amount = c;
    } else {
      it.lowAt = 0;
      var q = spec.count === null || spec.count === undefined || spec.count === '' ? null : Math.round(Number(spec.count));
      it.qty = q !== null && isFinite(q) ? Math.max(0, q) : null;
      amount = it.qty;
    }
    replaceItem(it);
    logOp(it, 'Added ' + name, 'add', amount);
    persist();
    return { ok: true, id: id };
  }
  function deleteItem(id) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    S.items = S.items.filter(function (x) { return x.id !== id; });
    logOp(it, 'Deleted ' + it.name, 'delete', null);
    S.notes = S.notes.filter(function (n) { return n.itemId !== id; });
    persist();
    return { ok: true };
  }
  function setTitle(text) {
    var t = String(text === undefined || text === null ? '' : text).trim();
    if (!t || t.length > 40) return { ok: false, message: 'Title must be 1 to 40 characters' };
    S.title = t;
    persist();
    return { ok: true };
  }

  /* ---------- profile + packing ---------- */
  function setProfile(patch) {
    patch = patch && typeof patch === 'object' ? patch : {};
    var p = Object.assign({}, S.profile);
    if (patch.enlistDate !== undefined) {
      if (patch.enlistDate === null || patch.enlistDate === '') p.enlistDate = null;
      else if (validDate(patch.enlistDate)) p.enlistDate = patch.enlistDate;
      else return { ok: false, message: 'Not a valid date' };
    }
    if (patch.reminderTime !== undefined) {
      if (!validTime(patch.reminderTime)) return { ok: false, message: 'Not a valid time' };
      p.reminderTime = patch.reminderTime;
    }
    if (patch.reminderOn !== undefined) p.reminderOn = patch.reminderOn === true;
    if (patch.onboarded !== undefined) p.onboarded = patch.onboarded === true;
    if (patch.mode !== undefined) {
      if (patch.mode === null) p.mode = null;
      else if (MODES.indexOf(patch.mode) > -1) p.mode = patch.mode;
      else return { ok: false, message: 'Not a valid mode' };
    }
    if (patch.tutorialDone !== undefined) p.tutorialDone = patch.tutorialDone === true;
    if (patch.enlistNudgeDismissed !== undefined) p.enlistNudgeDismissed = patch.enlistNudgeDismissed === true;
    S.profile = p;
    persist();
    return { ok: true };
  }
  function packEntry(id) { return S.packing.filter(function (x) { return x.id === id; })[0]; }
  // Store only entries that differ from the seed default (todo, not moved, no custom data).
  function putPack(e) {
    S.packing = S.packing.filter(function (x) { return x.id !== e.id; });
    if (e.custom || e.status !== 'todo' || e.moved) S.packing = S.packing.concat([e]);
  }
  function setPackStatus(id, status) {
    if (status === 'skip') return hidePackItem(id);
    if (PACK_STATUSES.indexOf(status) < 0) return { ok: false, message: 'Not a valid status' };
    var seedItem = seedById(id), e = packEntry(id);
    if (!seedItem && !(e && e.custom)) return { ok: false, message: 'Item not found' };
    if (e && e.status === 'hidden') return { ok: false, message: 'Item not found' };
    var cur = e ? e.status : 'todo';
    var next = cur === status ? 'todo' : status;
    putPack({ id: id, status: next, moved: !!(e && e.moved), custom: e ? e.custom : null });
    persist();
    return { ok: true, status: next };
  }
  function addPackItem(spec) {
    spec = spec || {};
    var name = String(spec.name === undefined || spec.name === null ? '' : spec.name).trim().slice(0, 40);
    if (!name) return { ok: false, message: 'Name needed' };
    var group = spec.group === undefined || spec.group === null || spec.group === '' ? 'nice' : spec.group;
    if (CUSTOM_GROUPS.indexOf(group) < 0) return { ok: false, message: 'Pick a group' };
    var qtyText = String(spec.qty === undefined || spec.qty === null ? '' : spec.qty).trim().slice(0, 40);
    var stock = null;
    if (CATS.indexOf(spec.category) > -1) {
      var m = /\d+/.exec(qtyText), n = m ? Math.max(1, Math.min(99, parseInt(m[0], 10))) : 1;
      stock = { category: spec.category, kind: spec.kind === 'count' ? 'count' : 'levels', qty: n, unit: String(spec.unit || '').trim().slice(0, 20) };
    }
    var id = 'c-' + uuid();
    putPack({ id: id, status: 'todo', moved: false, custom: { name: name, qty: qtyText, tip: '', group: group, stock: stock } });
    persist();
    return { ok: true, id: id };
  }
  function hidePackItem(id) {
    var e = packEntry(id);
    if (e && e.custom) { S.packing = S.packing.filter(function (x) { return x.id !== id; }); persist(); return { ok: true }; }
    if (!seedById(id)) return { ok: false, message: 'Item not found' };
    putPack({ id: id, status: 'hidden', moved: !!(e && e.moved), custom: null });
    persist();
    return { ok: true };
  }
  function resetPacking() {
    S.packing = [];
    persist();
    return { ok: true };
  }
  // Seed items with their saved status laid over them, plus custom items. Hidden items are left out.
  function packItems(state) {
    var byId = {}, out = [];
    (state.packing || []).forEach(function (e) { byId[e.id] = e; });
    seed().forEach(function (it) {
      var e = byId[it.id];
      if (e && e.status === 'hidden') return;
      out.push({ id: it.id, name: it.name, qty: it.qty || '', tip: it.tip || '', group: it.group, status: e ? e.status : 'todo',
        moved: !!(e && e.moved), hasStock: !!it.stock, custom: null, stock: it.stock || null });
    });
    (state.packing || []).forEach(function (e) {
      if (!e.custom || e.status === 'hidden') return;
      out.push({ id: e.id, name: e.custom.name, qty: e.custom.qty, tip: e.custom.tip, group: e.custom.group, status: e.status, moved: e.moved,
        hasStock: !!e.custom.stock, custom: e.custom, stock: e.custom.stock });
    });
    return out;
  }
  function selPacking(state) {
    state = state || getState();
    var all = packItems(state), counts = { total: 0, packed: 0, buy: 0, todo: 0 }, toMove = 0;
    var groups = seedGroups().map(function (g) {
      var items = all.filter(function (x) { return x.group === g.key; });
      items.forEach(function (x) {
        counts.total++; counts[x.status]++;
        if (x.status === 'packed' && !x.moved && x.hasStock) toMove++;
      });
      return { key: g.key, label: g.label, hint: g.hint, items: items.map(function (x) {
        return { id: x.id, name: x.name, qty: x.qty, tip: x.tip, group: x.group, status: x.status, moved: x.moved, hasStock: x.hasStock, custom: x.custom };
      }) };
    });
    return { groups: groups, counts: counts, toMove: toMove };
  }
  function findByName(name) {
    var k = String(name).trim().toLowerCase();
    return S.items.filter(function (i) { return i.name.trim().toLowerCase() === k; })[0];
  }
  // Add n of a stock spec to the kit: merge into a same-name item or create a new one.
  function stockInto(name, st, n) {
    var ex = findByName(name);
    if (ex) {
      if (ex.kind === 'count') {
        var a = ex.qty === null ? 0 : ex.qty;
        apply(ex, { qty: a + n }, ex.name + ' on hand ' + a + ' → ' + (a + n) + unitSfx(ex), 'restock', n, false);
      } else {
        var lv = ex.levels.slice(); for (var k = 0; k < n; k++) lv.push(100);
        apply(ex, { levels: lv }, ex.name + (n === 1 ? ' new container added (100%)' : ' ' + n + ' new containers added (100%)'), 'restock', n, false);
      }
    } else {
      addItem({ name: name, category: st.category, kind: st.kind, unit: st.unit, count: n });
    }
  }
  function addStarterStock(list) {
    var c = 0;
    (Array.isArray(list) ? list : []).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var n = Math.round(Number(r.qty));
      if (!isFinite(n) || n < 1) return;
      n = Math.min(n, 99);
      var name, st;
      if (typeof r.id === 'string' && r.id) {
        var sd = seedById(r.id);
        if (!sd || !sd.stock) return;
        name = sd.name; st = sd.stock;
      } else {
        name = String(r.name || '').trim().slice(0, 40);
        if (!name) return;
        st = { category: CATS.indexOf(r.category) > -1 ? r.category : 'Supplies', kind: r.kind === 'count' ? 'count' : 'levels', unit: String(r.unit || '').trim().slice(0, 20) };
      }
      stockInto(name, st, n);
      c++;
    });
    if (c) persist();
    return { ok: true, added: c, message: c ? 'Added ' + c + (c === 1 ? ' item' : ' items') + ' to your stock' : 'Nothing to add' };
  }
  // Every PACKLIST item that can be stock, grouped by category (CATS order), with how many the kit already has.
  function selStarterList(state) {
    state = state || getState();
    var items = (state && state.items) || [], groups = [];
    CATS.forEach(function (cat) {
      var rows = seed().filter(function (x) { return x.stock && x.stock.category === cat; }).map(function (x) {
        var k = x.name.trim().toLowerCase(), ex = items.filter(function (i) { return i.name.trim().toLowerCase() === k; })[0], have = 0;
        if (ex) have = ex.kind === 'count' ? (ex.qty || 0) : ex.levels.length;
        return { id: x.id, name: x.name, unit: x.stock.unit, kind: x.stock.kind, have: have };
      });
      if (rows.length) groups.push({ category: cat, items: rows });
    });
    return groups;
  }
  function movePackedToStock() {
    var todo = packItems(getState()).filter(function (x) { return x.status === 'packed' && !x.moved && x.stock; });
    todo.forEach(function (x) {
      stockInto(x.name, x.stock, Math.max(1, x.stock.qty));
      var e = packEntry(x.id);
      putPack({ id: x.id, status: 'packed', moved: true, custom: e ? e.custom : null });
    });
    persist();
    var c = todo.length;
    return { ok: true, moved: c, message: c ? 'Moved ' + c + (c === 1 ? ' item' : ' items') + ' into your stock' : 'Nothing new to move' };
  }

  /* ---------- backup ---------- */
  function exportBackup() {
    return JSON.stringify(Object.assign({ app: BACKUP_APP, version: 1, exportedAt: new Date().toISOString() }, dump()));
  }
  function importBackup(text) {
    var o;
    try { o = JSON.parse(String(text)); } catch (e) { return { ok: false, message: "That file isn't a backup from this app" }; }
    if (!o || typeof o !== 'object' || o.app !== BACKUP_APP) return { ok: false, message: "That file isn't a backup from this app" };
    if (o.version !== 1) return { ok: false, message: 'This backup is from a different version of the app' };
    var c = cleanState(o);
    if (!c) return { ok: false, message: 'The backup is damaged' };
    apiState(c);
    persist();
    return { ok: true, message: 'Backup restored' };
  }
  // Wipe everything back to a first launch.
  function resetAll() {
    resetState();
    persist();
    return { ok: true };
  }

  /* ---------- notes ---------- */
  function cleanNote(text) {
    var t = String(text === undefined || text === null ? '' : text).trim();
    return t && t.length <= 500 ? t : null;
  }
  function addNote(itemId, text) {
    var f = find(itemId); if (f.err) return f.err;
    var t = cleanNote(text);
    if (!t) return { ok: false, message: String(text || '').trim() ? 'Notes are 500 characters at most' : 'Write something first' };
    var n = { id: uuid(), itemId: itemId, text: t, at: stamp() }, done = false;
    S.notes = [n].concat(S.notes).sort(byAtDesc);
    persist();
    return { ok: true, id: n.id, undo: function () {
      if (done) return { ok: false };
      done = true;
      S.notes = S.notes.filter(function (x) { return x.id !== n.id; });
      persist();
      return { ok: true };
    } };
  }
  function deleteNote(id) {
    var n = S.notes.filter(function (x) { return x.id === id; })[0];
    if (!n) return { ok: false, message: 'Note not found' };
    var done = false;
    S.notes = S.notes.filter(function (x) { return x.id !== id; });
    persist();
    return { ok: true, undo: function () {
      if (done || S.notes.some(function (x) { return x.id === id; })) return { ok: false };
      done = true;
      S.notes = S.notes.concat([n]).sort(byAtDesc);
      persist();
      return { ok: true };
    } };
  }
  function editNote(id, text) {
    var n = S.notes.filter(function (x) { return x.id === id; })[0];
    if (!n) return { ok: false, message: 'Note not found' };
    var t = cleanNote(text);
    if (!t) return { ok: false, message: String(text || '').trim() ? 'Notes are 500 characters at most' : 'Write something first' };
    if (t === n.text) return { ok: true };
    var next = { id: n.id, itemId: n.itemId, text: t, at: n.at };
    S.notes = S.notes.filter(function (x) { return x.id !== id; }).concat([next]).sort(byAtDesc);
    persist();
    return { ok: true };
  }

  /* ---------- book out + home list ---------- */
  function setBookout(v) {
    var iso = v === null || v === undefined || v === '' ? null : isoOrNull(v);
    if (v !== null && v !== undefined && v !== '' && !iso) return { ok: false, message: 'Not a valid date' };
    S.bookoutAt = iso;
    persist();
    return { ok: true };
  }
  function setBookin(v) {
    var iso = v === null || v === undefined || v === '' ? null : isoOrNull(v);
    if (v !== null && v !== undefined && v !== '' && !iso) return { ok: false, message: 'Not a valid date' };
    if (iso && S.bookoutAt && Date.parse(iso) <= Date.parse(S.bookoutAt)) return { ok: false, message: 'Book-in must be after book out' };
    S.bookinAt = iso;
    persist();
    return { ok: true };
  }
  function endTrip() {
    S.bookoutAt = null; S.bookinAt = null;
    persist();
    return { ok: true };
  }
  function putHome(x) { S.homeList = S.homeList.filter(function (r) { return r.id !== x.id; }).concat([x]); }
  function toggleHome(rowId, itemId) {
    var hl = selHomeList(getState(), new Date()), all = hl.buy.concat(hl.bringBack, hl.own);
    var r = all.filter(function (x) { return x.id === rowId; })[0];
    if (!r) return { ok: false, message: 'Entry not found' };
    var stored = S.homeList.filter(function (x) { return x.id === rowId; })[0];
    var next = { id: rowId, tripKey: hl.key, itemId: r.itemId || itemId || null, text: r.text, done: !r.done,
      createdAt: stored ? stored.createdAt : new Date().toISOString() };
    putHome(next);
    persist();
    return { ok: true, done: next.done };
  }
  function addHome(text) {
    if (!S.bookoutAt) return { ok: false, message: 'Set your book-out date first' };
    var t = String(text === undefined || text === null ? '' : text).trim();
    if (!t) return { ok: false, message: 'Write something first' };
    if (t.length > 200) return { ok: false, message: 'Keep it under 200 characters' };
    var x = { id: 'm-' + uuid(), tripKey: dayKey(S.bookoutAt), itemId: null, text: t, done: false, createdAt: stamp() };
    putHome(x);
    persist();
    return { ok: true, id: x.id };
  }
  function deleteHome(id) {
    var x = S.homeList.filter(function (r) { return r.id === id; })[0];
    if (!x) return { ok: false, message: 'Entry not found' };
    var done = false;
    S.homeList = S.homeList.filter(function (r) { return r.id !== id; });
    persist();
    return { ok: true, undo: function () {
      if (done || S.homeList.some(function (r) { return r.id === id; })) return { ok: false };
      done = true; putHome(x); persist();
      return { ok: true };
    } };
  }

  /* ---------- selectors (pure) ---------- */
  function total(it) { return sum(it.levels); }
  function status(it) {
    if (it.kind === 'count') return it.qty === null ? 'need' : (it.qty <= it.lowAt ? 'low' : 'ok');
    return total(it) <= it.lowAt ? 'low' : 'ok';
  }
  function headroom(it) {
    if (it.kind === 'count') return it.qty === null ? -Infinity : it.qty - it.lowAt;
    return (total(it) - it.lowAt) / 100;
  }
  function cmpHeadroom(a, b) {
    var x = headroom(a), y = headroom(b);
    if (x !== y) return x < y ? -1 : 1;
    return a.name.localeCompare(b.name);
  }
  function nextIndex(it) {
    var best = -1;
    it.levels.forEach(function (v, i) { if (best < 0 || v < it.levels[best]) best = i; });
    return best;
  }
  function iconKey(it) {
    var n = String(it.name || '').toLowerCase();
    if (/wipe|wet tissue|wet toilet/.test(n)) return 'wipes';
    if (/tissue/.test(n)) return 'tissue';
    if (/toilet paper|roll/.test(n)) return 'roll';
    if (/toothpaste|skinoren|differin|cream|gel|ointment/.test(n)) return 'tube';
    if (/freshener|spray|repellent|furbreeze|febreze/.test(n)) return 'spray';
    if (/milk|ensure/.test(n)) return 'milk';
    if (/ziplock|bag/.test(n)) return 'bag';
    if (/towel/.test(n)) return 'towel';
    if (/glove/.test(n)) return 'glove';
    if (/cap|hat/.test(n)) return 'cap';
    if (/wu bi gao|feng you|balm|oil/.test(n)) return 'balm';
    if (/underwear|clothes|attire|shirt|kit|no\.? ?4|uniform|sock/.test(n)) return 'shirt';
    if (it.category === 'Clothing') return 'shirt';
    if (it.category === 'Food') return 'food';
    if (it.category === 'Supplies') return 'box';
    return 'bottle';   // Toiletries, Skincare, Remedies (and anything unknown)
  }
  var DEFAULT_UNIT = { bottle: 'bottle', milk: 'bottle', tube: 'tube', roll: 'roll', wipes: 'pack', tissue: 'pack', bag: 'pack', spray: 'can' };
  function unitWord(it, n) {
    var u = String(it.unit || '').trim();
    if (u) {
      if (n === 1 && u.length > 3 && /[^sS][sS]$/.test(u)) u = u.slice(0, -1);
      return u;
    }
    var d = DEFAULT_UNIT[iconKey(it)];
    if (!d) return '';
    return n === 1 ? d : d + 's';
  }
  function amountText(it) {
    if (it.kind === 'count') return it.qty === null ? 'Not counted' : it.qty + (unitWord(it, it.qty) ? ' ' + unitWord(it, it.qty) : '');
    var n = it.levels.length;
    if (!n) return 'Empty';
    if (n === 1) return it.levels[0] + '%';
    var w = unitWord(it, n);
    return total(it) + '% · ' + n + (w ? ' ' + w : '');
  }
  function classify(e) {
    var k = e.kind;
    if (k) {
      var t = ['used', 'restock', 'add', 'delete', 'wash', 'adjust', 'edit', 'remove'].indexOf(k) > -1 ? k : 'adjust';
      var fm = /finished \(was (\d+)%\)/.exec(String(e.text || '')), um = /used (\d+)% · /.exec(String(e.text || ''));
      if (fm) return { type: t, units: num(e.amount) ? e.amount : 1, onHandDelta: null, pct: Number(fm[1]) };
      if (t === 'used' && !num(e.amount) && um) return { type: 'used', units: 0, onHandDelta: null, pct: Number(um[1]) };
      return { type: t, units: num(e.amount) ? e.amount : null, onHandDelta: null, pct: null };
    }
    var s = String(e.text || ''), m;
    if ((m = /finished \(was (\d+)%\)/.exec(s))) return { type: 'used', units: 1, onHandDelta: null, pct: Number(m[1]) };
    if ((m = /used (\d+)% · /.exec(s))) return { type: 'used', units: 0, onHandDelta: null, pct: Number(m[1]) };
    if (/new container added \(100%\)/.test(s)) return { type: 'restock', units: 1, onHandDelta: null, pct: null };
    if (/^Added /.test(s)) return { type: 'add', units: null, onHandDelta: null, pct: null };
    if (/^Deleted /.test(s)) return { type: 'delete', units: null, onHandDelta: null, pct: null };
    if ((m = /on hand (\d+) → (\d+)/.exec(s))) return { type: 'adjust', units: null, onHandDelta: Number(m[2]) - Number(m[1]), pct: null };
    if ((m = /: (\d+) washed, /.exec(s))) return { type: 'wash', units: Number(m[1]), onHandDelta: null, pct: null };
    if (/^Renamed | moved to | unit set to | low mark | note edited$| refillable (on|off)$/.test(s)) return { type: 'edit', units: null, onHandDelta: null, pct: null };
    return { type: 'adjust', units: null, onHandDelta: null, pct: null };
  }
  // Singapore time is UTC+8 with no DST.
  function dayKey(d) { return new Date((typeof d === 'number' ? d : d && d.getTime ? d.getTime() : Date.parse(d)) + SGT_MS).toISOString().slice(0, 10); }
  function dayLabel(key) {
    var p = key.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONS[d.getUTCMonth()];
  }
  function leftOf(it) {
    if (!it) return '';
    if (it.kind === 'count') {
      if (it.qty === null) return '';
      var w = unitWord(it, it.qty);
      return it.qty + (w ? ' ' + w : '') + ' left';
    }
    var n = it.levels.length, u = unitWord(it, n);
    return n + (u ? ' ' + u : '') + ' left';
  }
  // Net the log into per-day, per-item rows. Returns {dayKey: {itemKey: row}}.
  function tally(state, fromMs, toMs) {
    var days = {}, byId = {};
    state.items.forEach(function (it) { byId[it.id] = it; });
    state.log.forEach(function (e) {
      var t = Date.parse(e.at);
      if (!isFinite(t) || t < fromMs || t > toMs) return;
      var c = classify(e), key = e.itemId || e.itemName, dk = dayKey(t);
      var day = days[dk] || (days[dk] = {});
      var r = day[key] || (day[key] = { itemId: e.itemId, name: e.itemName, used: 0, pct: 0, restock: 0, delta: 0, isNew: false, addUnits: 0, lastAt: 0, firstSeen: false });
      if (!r.firstSeen || t >= r.lastAt) { r.name = byId[e.itemId] ? byId[e.itemId].name : e.itemName; }
      r.firstSeen = true;
      if (t > r.lastAt) r.lastAt = t;
      if (c.type === 'used') { r.used += c.units === null ? 1 : c.units; r.pct += c.pct || 0; }
      else if (c.type === 'restock') r.restock += c.units === null ? 1 : c.units;
      else if (c.type === 'add') { r.isNew = true; if (c.units) r.addUnits += c.units; }
      else if (c.onHandDelta) r.delta += c.onHandDelta;
    });
    return days;
  }
  function rowsOf(state, day) {
    var byId = {}, used = [], restocked = [];
    state.items.forEach(function (it) { byId[it.id] = it; });
    Object.keys(day || {}).forEach(function (k) {
      var r = day[k], it = byId[r.itemId];
      var u = r.used + Math.max(0, -r.delta), rs = r.restock + Math.max(0, r.delta) + r.addUnits;
      if (u > 0 || r.pct > 0) used.push({ itemId: r.itemId, name: r.name, units: u, pct: r.pct, lastAt: r.lastAt, item: it });
      if (rs > 0 || r.isNew) restocked.push({ itemId: r.itemId, name: r.name, units: rs, isNew: r.isNew, lastAt: r.lastAt, item: it });
    });
    return { used: used, restocked: restocked };
  }
  function usedCmp(a, b) { return (b.units * 100 + b.pct) - (a.units * 100 + a.pct) || b.lastAt - a.lastAt; }
  function today(state, now) {
    now = now || new Date();
    var dk = dayKey(now);
    var rows = rowsOf(state, tally(state, 0, Infinity)[dk]);
    var used = rows.used.sort(usedCmp)
      .map(function (r) { return { itemId: r.itemId, name: r.name, units: r.units, pct: r.pct, leftText: leftOf(r.item) }; });
    var restocked = rows.restocked.sort(function (a, b) { return b.lastAt - a.lastAt; })
      .map(function (r) { return { itemId: r.itemId, name: r.name, units: r.units, isNew: r.isNew }; });
    return { key: dk, label: dayLabel(dk), used: used, restocked: restocked, low: state.items.filter(function (i) { return status(i) !== 'ok'; }).sort(cmpHeadroom) };
  }
  function history(state, which, days, now) {
    days = days || 30; now = now || new Date();
    var t = now.getTime ? now.getTime() : Date.parse(now);
    var tl = tally(state, t - days * DAY_MS, Infinity);
    return Object.keys(tl).sort().reverse().map(function (dk) {
      var rows = rowsOf(state, tl[dk]);
      var list = which === 'restock' ? rows.restocked.sort(function (a, b) { return b.lastAt - a.lastAt; })
        : rows.used.sort(usedCmp);
      return { key: dk, label: dayLabel(dk), entries: list.map(function (r) {
        var w = r.item ? unitWord(r.item, r.units) : '';
        if (which === 'used' && r.item && r.item.kind === 'levels' && r.pct > 0) {
          w = r.units > 0 ? '\u2212' + r.units + (w ? ' ' + w : '') + ' \u00b7 ' + r.pct + '%' : '\u2212' + r.pct + '%';
        }
        return { itemId: r.itemId, name: r.name, units: r.units, pct: which === 'used' ? r.pct : 0, isNew: which === 'restock' ? !!r.isNew : false, unitText: w };
      }) };
    }).filter(function (d) { return d.entries.length; });
  }
  function categories(state) {
    return CATS.map(function (c) {
      var its = state.items.filter(function (i) { return i.category === c; });
      return { name: c, count: its.length, lowCount: its.filter(function (i) { return status(i) !== 'ok'; }).length };
    }).filter(function (c) { return c.count > 0; });
  }
  function frequent(state, n, now) {
    n = n === undefined ? 4 : n;
    var t = now ? (now.getTime ? now.getTime() : Date.parse(now)) : Date.now(), cnt = {};
    state.log.forEach(function (e) {
      var ts = Date.parse(e.at);
      if (!e.itemId || !isFinite(ts) || ts < t - 30 * DAY_MS) return;
      var c = classify(e);
      if (c.type === 'used' || c.type === 'restock' || (c.onHandDelta && c.onHandDelta !== 0)) cnt[e.itemId] = (cnt[e.itemId] || 0) + 1;
    });
    var hot = state.items.filter(function (i) { return cnt[i.id]; })
      .sort(function (a, b) { return cnt[b.id] - cnt[a.id] || a.order - b.order; }).slice(0, n);
    if (hot.length < n) {
      var rest = state.items.filter(function (i) { return hot.indexOf(i) < 0; }).sort(cmpHeadroom);
      hot = hot.concat(rest.slice(0, n - hot.length));
    }
    return hot;
  }

  function notesFor(state, itemId) { return (state.notes || []).filter(function (n) { return n.itemId === itemId; }).sort(byAtDesc); }
  function noteCount(state, itemId) {
    var it = state.items.filter(function (x) { return x.id === itemId; })[0];
    return notesFor(state, itemId).length + (it && it.note ? 1 : 0);
  }
  function clock24(ms) {
    var d = new Date(ms + SGT_MS);
    return (d.getUTCHours() < 10 ? '0' : '') + d.getUTCHours() + ':' + (d.getUTCMinutes() < 10 ? '0' : '') + d.getUTCMinutes();
  }
  function tripLabel(iso) { return iso ? dayLabel(dayKey(iso)) + ' · ' + clock24(Date.parse(iso)) : ''; }
  function trip(state, now) {
    if (!state.bookoutAt) return null;
    var n = now === undefined || now === null ? Date.now() : (now.getTime ? now.getTime() : Number(now)) , bo = Date.parse(state.bookoutAt);
    var bi = state.bookinAt ? Date.parse(state.bookinAt) : null, phase, ms;
    if (n < bo) { phase = 'upcoming'; ms = bo - n; }
    else if (bi === null || n < bi) { phase = 'out'; ms = bi === null ? null : bi - n; }
    else { phase = 'back'; ms = 0; }
    return { bookoutAt: state.bookoutAt, bookinAt: state.bookinAt || null, key: dayKey(bo), phase: phase, msLeft: ms,
      label: tripLabel(state.bookoutAt), bookinLabel: tripLabel(state.bookinAt) };
  }
  function selHomeList(state, now) {
    var t = trip(state, now);
    if (!t) return { key: null, buy: [], bringBack: [], own: [], doneCount: 0, total: 0 };
    var stored = {};
    (state.homeList || []).forEach(function (r) { if (r.tripKey === t.key) stored[r.id] = r; });
    var isDone = function (id) { return !!(stored[id] && stored[id].done); };
    var buy = state.items.filter(function (i) { return status(i) !== 'ok'; }).sort(cmpHeadroom).map(function (i) {
      var id = 'auto-' + i.id + '-' + t.key;
      return { id: id, itemId: i.id, text: i.name, hint: amountText(i), done: isDone(id), auto: true };
    });
    var bringBack = state.items.filter(function (i) { return i.category === 'Clothing' && i.kind === 'count' && i.used > 0; }).sort(byOrder).map(function (i) {
      var id = 'wash-' + i.id + '-' + t.key;
      return { id: id, itemId: i.id, text: i.name, hint: i.used + ' to wash', done: isDone(id), auto: true };
    });
    var own = (state.homeList || []).filter(function (r) { return r.tripKey === t.key && r.id.indexOf('m-') === 0; })
      .sort(function (a, b) { return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0); })
      .map(function (r) { return { id: r.id, itemId: null, text: r.text, hint: '', done: r.done, auto: false }; });
    var all = buy.concat(bringBack, own);
    return { key: t.key, buy: buy, bringBack: bringBack, own: own, total: all.length,
      doneCount: all.filter(function (r) { return r.done; }).length };
  }
  function toDate(now) { return now === undefined || now === null ? new Date() : (now.getTime ? now : new Date(now)); }
  function dayNum(key) { var p = key.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY_MS; }
  function selWeek(state, now) {
    var p = state && state.profile, none = { started: false, week: 0, day: 0, daysToGo: null };
    if (!p || !validDate(p.enlistDate)) return none;
    var diff = dayNum(dayKey(toDate(now))) - dayNum(p.enlistDate);
    if (diff < 0) return { started: false, week: 0, day: 0, daysToGo: -diff };
    return { started: true, week: Math.floor(diff / 7) + 1, day: diff % 7 + 1, daysToGo: null };
  }
  function selNightly(state, now) {
    var d = toDate(now), t = today(state, d);
    var low = state.items.filter(function (i) { return status(i) !== 'ok'; }).sort(cmpHeadroom);
    var byId = {};
    state.items.forEach(function (i) { byId[i.id] = i; });
    var usedToday = t.used.map(function (r) {
      var it = byId[r.itemId], w = it ? unitWord(it, r.units) : '', text = '';
      if (r.units > 0) text = '−' + r.units + (w ? ' ' + w : '') + (r.pct > 0 ? ' · ' + r.pct + '%' : '');
      else text = '−' + r.pct + '%';
      return { name: r.name, text: text };
    });
    var toWash = state.items.filter(function (i) { return i.category === 'Clothing' && i.kind === 'count' && i.used > 0; }).length;
    var parts = [];
    if (low.length) {
      var names = low.slice(0, 4).map(function (i) { return i.name; });
      parts.push('Low: ' + names.join(', ') + (low.length > 4 ? ' +' + (low.length - 4) + ' more' : '') + '.');
    } else parts.push('All stocked up. Nothing running low.');
    if (usedToday.length) parts.push('Used today: ' + usedToday.length + (usedToday.length === 1 ? ' item.' : ' items.'));
    else if (dayKey(d) > dayKey(Date.now())) parts.push('Used today: nothing logged yet.');
    if (toWash) parts.push(toWash === 1 ? '1 clothing item to wash.' : toWash + ' clothes to wash.');
    return { title: 'Stock check before lights out', body: parts.join(' '), low: low.map(function (i) { return i.name; }), usedToday: usedToday, toWash: toWash };
  }
  function search(state, query, filter) {
    filter = filter || 'all';
    var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).map(function (w) {
      if (w.length > 3) { if (/es$/.test(w)) return w.slice(0, -2); if (/s$/.test(w)) return w.slice(0, -1); }
      return w;
    });
    var noteText = {};
    (state.notes || []).forEach(function (n) { noteText[n.itemId] = (noteText[n.itemId] || '') + ' ' + n.text; });
    return state.items.filter(function (it) {
      if (filter === 'low' && status(it) === 'ok') return false;
      if (filter !== 'all' && filter !== 'low' && it.category !== filter) return false;
      var hay = (it.name + ' ' + it.category + ' ' + it.note + (noteText[it.id] || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) > -1; });
    }).sort(cmpHeadroom);
  }
  function recentFor(state, id, n) {
    return state.log.filter(function (e) { return e.itemId === id; }).sort(byAtDesc).slice(0, n === undefined ? 5 : n);
  }

  /* ---------- lifecycle ---------- */
  function init() {
    if (inited) return;
    inited = true;
    resetState();
    load();
    S.ready = true;
    touch();
  }
  resetState();

  window.Store = {
    init: init, subscribe: subscribe, getState: getState,
    useOne: useOne, addOne: addOne, setLevel: setLevel, finishContainer: finishContainer, useSome: useSome, removeStock: removeStock,
    adjustQty: adjustQty, adjustUsed: adjustUsed, setCount: setCount, markWashed: markWashed,
    setRefillable: setRefillable, editItem: editItem, addItem: addItem, deleteItem: deleteItem, setTitle: setTitle,
    addNote: addNote, deleteNote: deleteNote, editNote: editNote,
    setBookout: setBookout, setBookin: setBookin, endTrip: endTrip, toggleHome: toggleHome, addHome: addHome, deleteHome: deleteHome,
    setProfile: setProfile, setPackStatus: setPackStatus, addPackItem: addPackItem, hidePackItem: hidePackItem, resetPacking: resetPacking,
    movePackedToStock: movePackedToStock, addStarterStock: addStarterStock, exportBackup: exportBackup, importBackup: importBackup, resetAll: resetAll,
    sel: { status: status, total: total, headroom: headroom, nextIndex: nextIndex, iconKey: iconKey, unitWord: unitWord,
      amountText: amountText, classify: classify, dayKey: dayKey, dayLabel: dayLabel, today: today, history: history,
      categories: categories, frequent: frequent, search: search, recentFor: recentFor,
      notesFor: notesFor, noteCount: noteCount, trip: trip, homeList: selHomeList,
      packing: selPacking, starterList: selStarterList, week: selWeek, nightly: selNightly }
  };
})();
