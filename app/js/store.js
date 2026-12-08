/* Tekong Stockpile v2: data layer. Defines window.Store (see CONTRACT.md).
   Sync engine (cache, op queue, flush, fetch, realtime) is ported from the v1 app, which is proven in production. */
(function () {
  'use strict';

  var CATS = ['Toiletries', 'Skincare', 'Remedies', 'Clothing', 'Food', 'Supplies'];
  var DEFAULT_TITLE = 'Tekong Stock Pile';
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var KEY_CACHE = 'tsp.cache.v2', KEY_CACHE_V1 = 'tsp.cache.v1', KEY_QUEUE = 'tsp.queue.v1';
  var TABLES = ['items', 'log', 'settings', 'item_notes', 'home_list'];
  var LOG_MAX = 1000, LOG_DAYS = 60, DAY_MS = 86400000, SGT_MS = 8 * 3600000;
  var CFG = window.STOCKPILE_CONFIG || {};

  /* ---------- internal state ---------- */
  var S = { items: [], log: [], notes: [], homeList: [], bookoutAt: null, bookinAt: null, title: DEFAULT_TITLE, ready: false, loadError: null, lastError: null,
            booting: true, busy: 0, netErr: false, seq: 0, lastSyncedAt: null };
  var queue = [], inflight = null, flushP = null, syncP = null, syncAgain = false, lastFetchAt = 0;
  var sb = null, channel = null, inited = false, retryTimer = null, lastStamp = 0;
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
  // Postgres timestamps can arrive as "2026-11-13 22:25:31.916+00"; normalise to an ISO string.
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

  /* ---------- model normalisation + row mapping (snake_case lives only here) ---------- */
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
  function itemFromRow(r) {
    return norm(String(r.id), { name: r.name, category: r.category, kind: r.kind, levels: r.levels, qty: r.qty, used: r.used,
      unit: r.unit, lowAt: r.low_at, note: r.note, order: r.sort_order, refillable: r.refillable, updatedAt: r.updated_at });
  }
  function itemToRow(it) {
    return { id: it.id, name: it.name, category: it.category, kind: it.kind, levels: it.levels.slice(), qty: it.qty, used: it.used,
      unit: it.unit, low_at: Math.round(it.lowAt), note: it.note, sort_order: Math.round(it.order),
      updated_at: it.updatedAt || new Date().toISOString(), refillable: it.refillable === true };
  }
  function logFromRow(r) {
    return { id: String(r.id), itemId: r.item_id === null || r.item_id === undefined ? null : String(r.item_id), itemName: str(r.item_name),
      text: str(r.text), at: toIso(r.at), kind: typeof r.kind === 'string' ? r.kind : null, amount: num(r.amount) ? r.amount : null };
  }
  function logToRow(e) {
    return { id: e.id, item_id: e.itemId || null, item_name: e.itemName, text: e.text, at: e.at, kind: e.kind || null, amount: e.amount === undefined ? null : e.amount };
  }
  function noteFromRow(r) { return { id: String(r.id), itemId: String(r.item_id), text: str(r.text), at: toIso(r.at) }; }
  function noteToRow(n) { return { id: n.id, item_id: n.itemId, text: n.text, at: n.at }; }
  function homeFromRow(r) {
    return { id: String(r.id), tripKey: str(r.trip_key), itemId: r.item_id === null || r.item_id === undefined ? null : String(r.item_id),
      text: str(r.text), done: r.done === true, createdAt: toIso(r.created_at) };
  }
  function homeToRow(x) { return { id: x.id, trip_key: x.tripKey, item_id: x.itemId, text: x.text, done: x.done === true, created_at: x.createdAt || new Date().toISOString() }; }
  function isoOrNull(v) { var t = typeof v === 'string' && v ? Date.parse(v) : NaN; return isFinite(t) ? new Date(t).toISOString() : null; }
  function titleFromRow(r) { return r && typeof r.title === 'string' && r.title ? r.title : DEFAULT_TITLE; }

  /* ---------- storage (every access guarded; state also lives in memory) ---------- */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function validLog(x) { return x && typeof x.id === 'string' && typeof x.text === 'string'; }
  function validOp(o) {
    if (!o || TABLES.indexOf(o.table) < 0) return false;
    if (o.op === 'upsert') return !!o.row && typeof o.row === 'object' && typeof o.row.id === 'string';
    return o.op === 'delete' && typeof o.id === 'string';
  }
  function saveCache() {
    lsSet(KEY_CACHE, JSON.stringify({ items: S.items, log: S.log, notes: S.notes, homeList: S.homeList, bookoutAt: S.bookoutAt, bookinAt: S.bookinAt,
      title: S.title, savedAt: Date.now() }));
  }
  // v2 cache first; else migrate v1 (items gain refillable:false, log rows kind/amount null, settings.title -> title).
  function loadCache() {
    try {
      var raw = lsGet(KEY_CACHE), v1 = false;
      if (!raw) { raw = lsGet(KEY_CACHE_V1); v1 = true; }
      if (!raw) return false;
      var o = JSON.parse(raw);
      if (!o || !Array.isArray(o.items)) return false;
      S.items = o.items.filter(function (x) { return x && typeof x.id === 'string'; })
        .map(function (x) { return norm(x.id, x); }).sort(byOrder);
      S.log = (Array.isArray(o.log) ? o.log : []).filter(validLog).map(function (x) {
        return { id: x.id, itemId: x.itemId ? String(x.itemId) : null, itemName: str(x.itemName), text: x.text, at: toIso(x.at),
          kind: typeof x.kind === 'string' ? x.kind : null, amount: num(x.amount) ? x.amount : null };
      }).sort(byAtDesc).slice(0, LOG_MAX);
      S.notes = (Array.isArray(o.notes) ? o.notes : []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.itemId === 'string' && typeof x.text === 'string'; })
        .map(function (x) { return { id: x.id, itemId: x.itemId, text: x.text, at: toIso(x.at) }; }).sort(byAtDesc);
      S.homeList = (Array.isArray(o.homeList) ? o.homeList : []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.tripKey === 'string'; })
        .map(function (x) { return { id: x.id, tripKey: x.tripKey, itemId: x.itemId ? String(x.itemId) : null, text: str(x.text), done: x.done === true, createdAt: toIso(x.createdAt) }; });
      S.bookoutAt = isoOrNull(o.bookoutAt); S.bookinAt = isoOrNull(o.bookinAt);
      var t = v1 ? (o.settings && o.settings.title) : o.title;
      S.title = typeof t === 'string' && t ? t : DEFAULT_TITLE;
      return true;
    } catch (e) {
      S.items = []; S.log = []; S.notes = []; S.homeList = []; S.bookoutAt = null; S.bookinAt = null; S.title = DEFAULT_TITLE;
      return false;
    }
  }
  function saveQueue() { lsSet(KEY_QUEUE, JSON.stringify(queue)); }
  function loadQueue() {
    try {
      var raw = lsGet(KEY_QUEUE);
      var a = raw ? JSON.parse(raw) : [];
      queue = Array.isArray(a) ? a.filter(validOp) : [];
    } catch (e) { queue = []; }
  }

  /* ---------- state snapshot + subscribers ---------- */
  function syncInfo() {
    var n = queue.length, status;
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || S.netErr) status = 'off';
    else if (S.busy > 0 || S.booting || n > 0) status = 'busy';
    else status = 'ok';
    return { status: status, pending: n, lastSyncedAt: S.lastSyncedAt };
  }
  function build() {
    return { ready: S.ready, loadError: S.loadError, sync: syncInfo(), title: S.title, items: S.items, log: S.log, notes: S.notes, homeList: S.homeList,
      bookoutAt: S.bookoutAt, bookinAt: S.bookinAt, lastError: S.lastError };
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

  /* ---------- op queue ---------- */
  function opId(op) { return op.op === 'upsert' ? String(op.row.id) : String(op.id); }
  function opLabel(op) {
    if (op.label) return op.label;
    if (op.op === 'upsert') return str(op.row.name) || str(op.row.item_name) || (op.table === 'settings' ? 'the title' : 'that change');
    return 'that change';
  }
  function hasPending(table, id) { return queue.some(function (q) { return q.table === table && opId(q) === id; }); }
  function pendingMap(table) {
    var m = new Map();
    queue.forEach(function (q) { if (q.table === table) m.set(opId(q), q); });
    return m;
  }
  function removeOp(op) { var i = queue.indexOf(op); if (i > -1) queue.splice(i, 1); }
  // Coalesce: a newer upsert replaces the queued upsert for the same table+id; a delete discards queued upserts for that id.
  // The op currently on the wire is never replaced or discarded.
  function enqueue(op) {
    var id = opId(op);
    if (op.op === 'upsert') {
      var i = -1;
      for (var k = 0; k < queue.length; k++) {
        var q = queue[k];
        if (q !== inflight && q.op === 'upsert' && q.table === op.table && opId(q) === id) { i = k; break; }
      }
      if (i > -1) {
        // settings rows carry different columns (title / book-out); keep the union so a newer partial row loses nothing
        if (op.table === 'settings') op = { op: 'upsert', table: 'settings', row: Object.assign({}, queue[i].row, op.row) };
        queue[i] = op;
      } else queue.push(op);
    } else {
      queue = queue.filter(function (q) { return q === inflight || !(q.op === 'upsert' && q.table === op.table && opId(q) === id); });
      queue.push(op);
    }
    S.seq++;
    saveQueue();
    touch();
    armTimer();
  }
  // Re-flush every 30 s while something is waiting.
  function armTimer() {
    if (queue.length && !retryTimer) retryTimer = setInterval(function () { if (queue.length) syncOrFlush(); else disarmTimer(); }, 30000);
    else if (!queue.length) disarmTimer();
  }
  function disarmTimer() { if (retryTimer) { clearInterval(retryTimer); retryTimer = null; } }
  function syncOrFlush() { if (!flushP && !syncP) flush(); }

  /* ---------- network ---------- */
  function getSb() {
    if (sb) return sb;
    try {
      if (window.supabase && typeof window.supabase.createClient === 'function' && CFG.supabaseUrl && CFG.supabaseKey) {
        sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
      }
    } catch (e) { sb = null; }
    return sb;
  }
  function retryable(st) { st = Number(st) || 0; return st === 0 || st >= 500 || st === 408 || st === 429; }

  async function send(c, op) {
    var r;
    try {
      r = op.op === 'upsert'
        ? await c.from(op.table).upsert(op.row, { onConflict: 'id' })
        : await c.from(op.table).delete().eq('id', op.id);
    } catch (e) { return 'retry'; }
    if (!r || !r.error) return 'ok';
    return retryable(r.status) ? 'retry' : 'drop';
  }

  async function doFlush() {
    var dropped = false;
    S.busy++; touch();
    try {
      while (queue.length) {
        var c = getSb();
        if (!c) { S.netErr = true; break; }
        var op = queue[0];
        inflight = op;
        var out = await send(c, op);
        inflight = null;
        if (out === 'ok') { S.netErr = false; removeOp(op); S.lastSyncedAt = Date.now(); }
        else if (out === 'retry') { S.netErr = true; break; }          // keep the queue, try again later
        else { S.netErr = false; removeOp(op); dropped = true; S.lastError = "Couldn't save " + opLabel(op); }   // server refused it
        saveQueue();
        touch();
      }
    } catch (e) {
      S.netErr = true;
    } finally {
      inflight = null;
      S.busy--;
      armTimer();
      touch();
    }
    if (dropped) setTimeout(syncAll, 0);   // re-read so the screen matches the server
  }
  // Sequential and single-flight: never two flushes at once.
  function flush() {
    if (flushP) return flushP;
    if (!queue.length) return Promise.resolve();
    flushP = doFlush().then(function () { flushP = null; }, function () { flushP = null; });
    return flushP;
  }

  async function fetchAll() {
    var c = getSb();
    if (!c) { S.netErr = true; touch(); return { ok: false }; }
    var seq = S.seq, res;
    var since = new Date(Date.now() - LOG_DAYS * DAY_MS).toISOString();
    try {
      res = await Promise.all([
        c.from('items').select('*').order('sort_order', { ascending: true }),
        c.from('log').select('*').gte('at', since).order('at', { ascending: false }).limit(LOG_MAX),
        c.from('settings').select('*').eq('id', 'main'),
        c.from('item_notes').select('*').order('at', { ascending: false }),
        c.from('home_list').select('*').order('created_at', { ascending: true })
      ]);
    } catch (e) { S.netErr = true; touch(); return { ok: false }; }
    var bad = res.slice(0, 3).filter(function (r) { return !r || r.error; })[0];
    if (bad) {
      if (!bad.error || retryable(bad.status)) S.netErr = true;
      else {
        S.netErr = false;
        if (!S.ready) S.loadError = "Couldn't load the stockpile";
      }
      touch();
      return { ok: false };
    }
    S.netErr = false; S.loadError = null;
    // Local changes still waiting in the queue win over what the server just returned.
    var pi = pendingMap('items');
    var server = (res[0].data || []).map(itemFromRow);
    var byId = {};
    server.forEach(function (it) { byId[it.id] = it; });
    var items = server.filter(function (it) { return !pi.has(it.id); });
    pi.forEach(function (op, id) {
      if (op.op !== 'upsert') return;
      var it = itemFromRow(op.row);
      if (op.row.refillable === undefined && byId[id]) it.refillable = byId[id].refillable;   // v1-era op: keep the server's flag
      items.push(it);
    });
    S.items = items.sort(byOrder);
    var pl = pendingMap('log'), seen = {}, log = [];
    (res[1].data || []).map(logFromRow).forEach(function (e) {
      var p = pl.get(e.id);
      if (p && p.op === 'delete') return;   // an undone entry the server still has
      seen[e.id] = 1; log.push(e);
    });
    pl.forEach(function (op, id) { if (op.op === 'upsert' && !seen[id]) log.push(logFromRow(op.row)); });
    S.log = log.sort(byAtDesc).slice(0, LOG_MAX);
    var ps = pendingMap('settings').get('main');
    var srow = Object.assign({}, (res[2].data || [])[0] || {}, ps && ps.op === 'upsert' ? ps.row : {});
    S.title = titleFromRow(srow);
    S.bookoutAt = isoOrNull(srow.bookout_at); S.bookinAt = isoOrNull(srow.bookin_at);
    // Notes and the home list are optional extras: if their tables are unreachable, keep what we have instead of failing the load.
    if (res[3] && !res[3].error) S.notes = mergePending('item_notes', res[3].data || [], noteFromRow).sort(byAtDesc);
    if (res[4] && !res[4].error) S.homeList = mergePending('home_list', res[4].data || [], homeFromRow);
    S.ready = true;
    lastFetchAt = Date.now();
    S.lastSyncedAt = lastFetchAt;
    saveCache();
    touch();
    return { ok: true, stale: S.seq !== seq };
  }

  function mergePending(table, rows, fromRow) {
    var pm = pendingMap(table), out = rows.map(fromRow).filter(function (x) { return !pm.has(x.id); });
    pm.forEach(function (op) { if (op.op === 'upsert') out.push(fromRow(op.row)); });
    return out;
  }

  // Flush the queue, then replace state from the server. Calls made while one is running trigger one more pass.
  function syncAll() {
    if (syncP) { syncAgain = true; return syncP; }
    if (!channel) openChannel();
    syncP = (async function () {
      S.busy++; touch();
      try {
        do {
          syncAgain = false;
          await flush();
          var r = await fetchAll();
          if (!r.ok) break;
          if (r.stale) syncAgain = true;
        } while (syncAgain);
      } catch (e) {
        S.netErr = true;
      } finally {
        S.busy--;
        S.booting = false;
        touch();
      }
    })().then(function () { syncP = null; });
    return syncP;
  }

  /* ---------- realtime ---------- */
  function onRemote(table, p) {
    var type = p && p.eventType;
    var rec = type === 'DELETE' ? p.old : p.new;
    if (!rec || rec.id === undefined || rec.id === null) return;
    var id = String(rec.id);
    if (hasPending(table, id)) return;
    if (table === 'items') {
      if (type === 'DELETE') S.items = S.items.filter(function (x) { return x.id !== id; });
      else {
        var it = itemFromRow(rec), cur = get(id);
        if (cur && Date.parse(cur.updatedAt) > Date.parse(it.updatedAt)) return;   // echo of an older write
        replaceItem(it);
      }
    } else if (table === 'log') {
      S.log = S.log.filter(function (x) { return x.id !== id; });
      if (type !== 'DELETE') S.log = S.log.concat([logFromRow(rec)]);
      S.log = S.log.sort(byAtDesc).slice(0, LOG_MAX);
    } else if (table === 'settings') {
      if (id !== 'main') return;
      S.title = type === 'DELETE' ? DEFAULT_TITLE : titleFromRow(rec);
      S.bookoutAt = type === 'DELETE' ? null : isoOrNull(rec.bookout_at);
      S.bookinAt = type === 'DELETE' ? null : isoOrNull(rec.bookin_at);
    } else if (table === 'item_notes') {
      S.notes = S.notes.filter(function (x) { return x.id !== id; });
      if (type !== 'DELETE') S.notes = S.notes.concat([noteFromRow(rec)]);
      S.notes = S.notes.sort(byAtDesc);
    } else if (table === 'home_list') {
      S.homeList = S.homeList.filter(function (x) { return x.id !== id; });
      if (type !== 'DELETE') S.homeList = S.homeList.concat([homeFromRow(rec)]);
    } else return;
    saveCache();
    touch();
  }
  function openChannel() {
    var c = getSb();
    if (!c || channel || typeof c.channel !== 'function') return;
    try {
      var ch = c.channel('stockpile-live-v2');
      TABLES.forEach(function (t) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (p) {
          try { onRemote(t, p); } catch (e) { /* ignore a malformed payload */ }
        });
      });
      ch.subscribe(function (status) { if (status === 'SUBSCRIBED') syncAll(); });   // first join and every rejoin
      channel = ch;
    } catch (e) { channel = null; }
  }

  /* ---------- write plumbing ---------- */
  function replaceItem(next) {
    S.items = S.items.filter(function (x) { return x.id !== next.id; }).concat([next]).sort(byOrder);
  }
  function itemOp(it) { return { op: 'upsert', table: 'items', row: itemToRow(it) }; }
  // Build a log entry and its queue op; the entry is added to state (newest first).
  function logOp(it, text, kind, amount) {
    var e = { id: uuid(), itemId: it.id, itemName: it.name, text: text, at: stamp(), kind: kind, amount: amount === undefined ? null : amount };
    S.log = [e].concat(S.log).slice(0, LOG_MAX);
    return { entry: e, op: { op: 'upsert', table: 'log', row: logToRow(e) } };
  }
  function persist(ops) {
    S.lastError = null;
    saveCache();
    ops.forEach(enqueue);
    touch();
    flush();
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
    var hadPending = pendingMap('items').has(prev.id);
    replaceItem(next);
    var io = itemOp(next), lg = logOp(next, text, kind, amount);
    persist([io, lg.op]);
    var res = { ok: true };
    if (undoable) res.undo = makeUndo(prev, next, io, lg, hadPending);
    return res;
  }

  // Undo: put the previous item row back and remove the log row the action created. Refuses if the item changed since.
  function makeUndo(prev, next, io, lg, hadPending) {
    var done = false;
    return function () {
      var cur = get(prev.id);
      if (done || !cur || cur.updatedAt !== next.updatedAt) return { ok: false };
      done = true;
      var restored = Object.assign({}, prev, { updatedAt: stamp(cur.updatedAt) });
      var logQueued = queue.indexOf(lg.op) > -1 && lg.op !== inflight;
      var itemQueued = queue.indexOf(io) > -1 && io !== inflight;
      replaceItem(restored);
      S.log = S.log.filter(function (x) { return x.id !== lg.entry.id; });
      var ops = [];
      if (logQueued) removeOp(lg.op); else ops.push({ op: 'delete', table: 'log', id: lg.entry.id, label: prev.name });
      if (logQueued && itemQueued && !hadPending) removeOp(io);   // neither write ever left the device
      else ops.push(itemOp(restored));
      saveQueue();
      persist(ops);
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
    var lg = logOp(it, 'Added ' + name, 'add', amount);
    persist([itemOp(it), lg.op]);
    return { ok: true, id: id };
  }
  function deleteItem(id) {
    var f = find(id); if (f.err) return f.err;
    var it = f.it;
    S.items = S.items.filter(function (x) { return x.id !== id; });
    var lg = logOp(it, 'Deleted ' + it.name, 'delete', null);
    var gone = S.notes.filter(function (n) { return n.itemId === id; });
    S.notes = S.notes.filter(function (n) { return n.itemId !== id; });
    persist([{ op: 'delete', table: 'items', id: id, label: it.name }, lg.op].concat(gone.map(function (n) {
      return { op: 'delete', table: 'item_notes', id: n.id, label: 'a note' };
    })));
    return { ok: true };
  }
  function setTitle(text) {
    var t = String(text === undefined || text === null ? '' : text).trim();
    if (!t || t.length > 40) return { ok: false, message: 'Title must be 1 to 40 characters' };
    S.title = t;
    persist([{ op: 'upsert', table: 'settings', row: { id: 'main', title: t } }]);
    return { ok: true };
  }

  /* ---------- notes ---------- */
  function noteOp(n) { return { op: 'upsert', table: 'item_notes', row: noteToRow(n), label: 'a note' }; }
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
    persist([noteOp(n)]);
    return { ok: true, id: n.id, undo: function () {
      if (done) return { ok: false };
      done = true;
      S.notes = S.notes.filter(function (x) { return x.id !== n.id; });
      persist([{ op: 'delete', table: 'item_notes', id: n.id, label: 'a note' }]);
      return { ok: true };
    } };
  }
  function deleteNote(id) {
    var n = S.notes.filter(function (x) { return x.id === id; })[0];
    if (!n) return { ok: false, message: 'Note not found' };
    var done = false;
    S.notes = S.notes.filter(function (x) { return x.id !== id; });
    persist([{ op: 'delete', table: 'item_notes', id: id, label: 'a note' }]);
    return { ok: true, undo: function () {
      if (done || S.notes.some(function (x) { return x.id === id; })) return { ok: false };
      done = true;
      S.notes = S.notes.concat([n]).sort(byAtDesc);
      persist([noteOp(n)]);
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
    persist([noteOp(next)]);
    return { ok: true };
  }

  /* ---------- book out + home list ---------- */
  function settingsOp() {
    return { op: 'upsert', table: 'settings', row: { id: 'main', title: S.title, bookout_at: S.bookoutAt, bookin_at: S.bookinAt } };
  }
  function setBookout(v) {
    var iso = v === null || v === undefined || v === '' ? null : isoOrNull(v);
    if (v !== null && v !== undefined && v !== '' && !iso) return { ok: false, message: 'Not a valid date' };
    S.bookoutAt = iso;
    persist([settingsOp()]);
    return { ok: true };
  }
  function setBookin(v) {
    var iso = v === null || v === undefined || v === '' ? null : isoOrNull(v);
    if (v !== null && v !== undefined && v !== '' && !iso) return { ok: false, message: 'Not a valid date' };
    if (iso && S.bookoutAt && Date.parse(iso) <= Date.parse(S.bookoutAt)) return { ok: false, message: 'Book-in must be after book out' };
    S.bookinAt = iso;
    persist([settingsOp()]);
    return { ok: true };
  }
  function endTrip() {
    S.bookoutAt = null; S.bookinAt = null;
    persist([settingsOp()]);
    return { ok: true };
  }
  function homeOp(x) { return { op: 'upsert', table: 'home_list', row: homeToRow(x), label: 'that list entry' }; }
  function putHome(x) { S.homeList = S.homeList.filter(function (r) { return r.id !== x.id; }).concat([x]); }
  function toggleHome(rowId, itemId) {
    var hl = selHomeList(getState(), new Date()), all = hl.buy.concat(hl.bringBack, hl.own);
    var r = all.filter(function (x) { return x.id === rowId; })[0];
    if (!r) return { ok: false, message: 'Entry not found' };
    var stored = S.homeList.filter(function (x) { return x.id === rowId; })[0];
    var next = { id: rowId, tripKey: hl.key, itemId: r.itemId || itemId || null, text: r.text, done: !r.done,
      createdAt: stored ? stored.createdAt : new Date().toISOString() };
    putHome(next);
    persist([homeOp(next)]);
    return { ok: true, done: next.done };
  }
  function addHome(text) {
    if (!S.bookoutAt) return { ok: false, message: 'Set your book-out date first' };
    var t = String(text === undefined || text === null ? '' : text).trim();
    if (!t) return { ok: false, message: 'Write something first' };
    if (t.length > 200) return { ok: false, message: 'Keep it under 200 characters' };
    var x = { id: 'm-' + uuid(), tripKey: dayKey(S.bookoutAt), itemId: null, text: t, done: false, createdAt: stamp() };
    putHome(x);
    persist([homeOp(x)]);
    return { ok: true, id: x.id };
  }
  function deleteHome(id) {
    var x = S.homeList.filter(function (r) { return r.id === id; })[0];
    if (!x) return { ok: false, message: 'Entry not found' };
    var done = false;
    S.homeList = S.homeList.filter(function (r) { return r.id !== id; });
    persist([{ op: 'delete', table: 'home_list', id: id, label: 'that list entry' }]);
    return { ok: true, undo: function () {
      if (done || S.homeList.some(function (r) { return r.id === id; })) return { ok: false };
      done = true; putHome(x); persist([homeOp(x)]);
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
  // Resolve once window.supabase exists, the page load event fires, or 10 s have passed.
  function waitForSupabase() {
    return new Promise(function (resolve) {
      if (window.supabase) return resolve();
      var done = false, poll = null, cap = null;
      function fin() {
        if (done) return;
        done = true; clearTimeout(poll); clearTimeout(cap); resolve();
      }
      function tick() { if (window.supabase) fin(); else poll = setTimeout(tick, 100); }
      try { window.addEventListener('load', function () { if (window.supabase) fin(); else setTimeout(fin, 500); }); } catch (e) { /* no window events */ }
      cap = setTimeout(fin, 10000);
      tick();
    });
  }
  function init() {
    if (inited) return;
    inited = true;
    loadQueue();
    S.ready = loadCache();
    touch();
    armTimer();
    try {
      window.addEventListener('online', function () { S.netErr = false; touch(); syncAll(); });
      window.addEventListener('offline', function () { touch(); });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - lastFetchAt > 60000) syncAll(); else flush();
      });
    } catch (e) { /* events unavailable */ }
    waitForSupabase().then(function () { return syncAll(); }).then(function () { S.booting = false; touch(); });
  }
  function syncNow() { return syncAll(); }

  window.Store = {
    init: init, subscribe: subscribe, getState: getState, syncNow: syncNow,
    useOne: useOne, addOne: addOne, setLevel: setLevel, finishContainer: finishContainer, useSome: useSome, removeStock: removeStock,
    adjustQty: adjustQty, adjustUsed: adjustUsed, setCount: setCount, markWashed: markWashed,
    setRefillable: setRefillable, editItem: editItem, addItem: addItem, deleteItem: deleteItem, setTitle: setTitle,
    addNote: addNote, deleteNote: deleteNote, editNote: editNote,
    setBookout: setBookout, setBookin: setBookin, endTrip: endTrip, toggleHome: toggleHome, addHome: addHome, deleteHome: deleteHome,
    sel: { status: status, total: total, headroom: headroom, nextIndex: nextIndex, iconKey: iconKey, unitWord: unitWord,
      amountText: amountText, classify: classify, dayKey: dayKey, dayLabel: dayLabel, today: today, history: history,
      categories: categories, frequent: frequent, search: search, recentFor: recentFor,
      notesFor: notesFor, noteCount: noteCount, trip: trip, homeList: selHomeList }
  };
})();
