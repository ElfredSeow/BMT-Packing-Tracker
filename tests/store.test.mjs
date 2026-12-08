import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, '../app/js/store.js'), 'utf8');
const FIX = (n) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', n + '.json'), 'utf8'));
const plain = (x) => JSON.parse(JSON.stringify(x));
const NOW = new Date('2026-11-15T15:00:00+08:00');

/* ---------- fake browser + fake supabase ---------- */
function makeEnv(o = {}) {
  const env = {
    ls: new Map(Object.entries(o.storage || {})), calls: [], writeMode: 'ok', readMode: 'ok', online: true,
    data: { items: [], log: [], settings: [{ id: 'main', title: 'Tekong Stock Pile' }], item_notes: [], home_list: [] },
    listeners: {}, channels: [], intervals: [], storageThrows: !!o.storageThrows, uuid: 0
  };
  Object.assign(env.data, o.data || {});
  const localStorage = {
    getItem: (k) => { if (env.storageThrows) throw new Error('denied'); return env.ls.has(k) ? env.ls.get(k) : null; },
    setItem: (k, v) => { if (env.storageThrows) throw new Error('quota'); env.ls.set(k, String(v)); },
    removeItem: (k) => { env.ls.delete(k); }
  };
  const failure = (mode) => (mode === 'network' ? Promise.reject(new TypeError('fetch failed'))
    : Promise.resolve({ data: null, error: { message: 'bad' }, status: mode }));
  const mode = (m, arg) => (typeof m === 'function' ? m(arg) : m);
  const writeRes = (call) => {
    const m = mode(env.writeMode, call);
    if (m !== 'ok') return failure(m);
    const t = env.data[call.table];
    if (call.op === 'upsert') {
      const i = t.findIndex((r) => r.id === call.row.id);
      if (i > -1) t[i] = { ...t[i], ...call.row }; else t.push({ ...call.row });
    } else { env.data[call.table] = t.filter((r) => r.id !== call.id); }
    return Promise.resolve({ data: null, error: null, status: 201 });
  };
  const thenable = (fn) => ({ then: (a, b) => fn().then(a, b) });
  const client = {
    from(table) {
      return {
        upsert(row, opts) { const call = { op: 'upsert', table, row, opts }; env.calls.push(call); return thenable(() => writeRes(call)); },
        delete() { return { eq(col, id) { const call = { op: 'delete', table, col, id }; env.calls.push(call); return thenable(() => writeRes(call)); } }; },
        select() {
          const q = { op: 'select', table };
          const b = { order() { return b; }, gte(c, v) { q.gte = [c, v]; return b; }, limit(n) { q.limit = n; return b; }, eq(c, v) { q.eq = [c, v]; return b; },
            then(a, r) {
              env.calls.push(q);
              const m = mode(env.readMode, q);
              if (m !== 'ok') return failure(m).then(a, r);
              let rows = env.data[table].slice();
              if (q.eq) rows = rows.filter((x) => x[q.eq[0]] === q.eq[1]);
              return Promise.resolve({ data: rows, error: null, status: 200 }).then(a, r);
            } };
          return b;
        }
      };
    },
    channel(name) {
      const ch = { name, handlers: [], on(t, f, cb) { ch.handlers.push({ table: f.table, cb }); return ch; }, subscribe(cb) { ch.statusCb = cb; return ch; } };
      env.channels.push(ch);
      return ch;
    }
  };
  const addL = (t, fn) => { (env.listeners[t] = env.listeners[t] || []).push(fn); };
  const window = {
    STOCKPILE_CONFIG: { supabaseUrl: 'https://x.test', supabaseKey: 'k' },
    crypto: { randomUUID: () => '00000000-0000-4000-8000-' + String(++env.uuid).padStart(12, '0') },
    addEventListener: addL
  };
  if (!o.noSupabase) window.supabase = { createClient: (...a) => { env.clientArgs = a; return client; } };
  const document = { visibilityState: 'visible', addEventListener: addL };
  const navigator = { get onLine() { return env.online; } };
  const setI = (fn, ms) => { const h = setInterval(fn, ms); h.unref(); env.intervals.push(h); return h; };
  const ctx = vm.createContext({ window, localStorage, navigator, document, setTimeout, clearTimeout, setInterval: setI, clearInterval, queueMicrotask, console });
  vm.runInContext(SRC, ctx);
  env.Store = window.Store; env.win = window;
  env.fire = (t) => (env.listeners[t] || []).forEach((f) => f());
  env.queue = () => JSON.parse(env.ls.get('tsp.queue.v1') || '[]');
  env.stop = () => env.intervals.forEach(clearInterval);
  env.selects = () => env.calls.filter((c) => c.op === 'select').length;
  return env;
}
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 2)); };
async function boot(o = {}) { const env = makeEnv(o); env.Store.init(); await settle(); return env; }
const irow = (o = {}) => ({ id: 'thing', name: 'Thing', category: 'Toiletries', kind: 'levels', levels: [100], qty: null, used: 0, unit: '',
  low_at: 25, note: '', sort_order: 1, updated_at: '2026-11-01T00:00:00.000Z', refillable: false, ...o });
// Boot with items, then stop the network from accepting writes so ops stay in the queue where we can read them.
async function held(rows) { const env = await boot({ data: { items: rows, log: [], settings: [] } }); env.writeMode = 'network'; return env; }
const S = (env) => plain(env.Store.getState());
const item = (env, id = 'thing') => S(env).items.find((i) => i.id === id);
// Flush everything to the fake server, then hold writes again.
async function drain(env) { env.writeMode = 'ok'; await env.Store.syncNow(); env.writeMode = 'network'; }
// Exactly one item op and one log op; returns their rows.
function oneEach(env) {
  const q = env.queue();
  assert.equal(q.length, 2, 'two ops queued');
  const i = q.filter((o) => o.table === 'items'), l = q.filter((o) => o.table === 'log');
  assert.equal(i.length, 1); assert.equal(l.length, 1);
  return { item: i[0].row, log: l[0].row, ops: q };
}
function logIs(row, text, kind, amount) {
  assert.equal(row.text, text); assert.equal(row.kind, kind); assert.equal(row.amount, amount);
}

/* ---------- actions ---------- */
test('useOne levels takes the lowest bottle and logs #k', async () => {
  const env = await held([irow({ levels: [100, 40, 80] })]);
  const r = env.Store.useOne('thing');
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [100, 80]); assert.equal(it.used, 1); assert.equal(it.refillable, false);
  assert.ok(it.updated_at > '2026-11-01');
  logIs(log, 'Thing #2 finished (was 40%)', 'used', 1);
  assert.equal(log.item_id, 'thing'); assert.equal(log.item_name, 'Thing'); assert.match(log.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(item(env).levels, [100, 80]);
  env.stop();
});
test('useOne levels with a single container has no #k', async () => {
  const env = await held([irow({ levels: [55] })]);
  env.Store.useOne('thing');
  logIs(oneEach(env).log, 'Thing finished (was 55%)', 'used', 1);
  env.stop();
});
test('useOne count', async () => {
  const env = await held([irow({ kind: 'count', levels: [], qty: 3, unit: 'packs' })]);
  env.Store.useOne('thing');
  const { item: it, log } = oneEach(env);
  assert.equal(it.qty, 2); assert.equal(it.used, 1);
  logIs(log, 'Thing used 1 · on hand 3 → 2 packs', 'used', 1);
  env.stop();
});
test('useOne failure messages write nothing', async () => {
  const env = await held([irow({ id: 'a', name: 'A', levels: [] }), irow({ id: 'b', name: 'B', kind: 'count', levels: [], qty: null }),
    irow({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 0 })]);
  assert.deepEqual(plain(env.Store.useOne('a')), { ok: false, message: 'No A left' });
  assert.deepEqual(plain(env.Store.useOne('b')), { ok: false, message: 'Set a count for B first' });
  assert.deepEqual(plain(env.Store.useOne('c')), { ok: false, message: 'No C left' });
  assert.equal(env.queue().length, 0);
  env.stop();
});
test('addOne levels and count', async () => {
  const env = await held([irow(), irow({ id: 'k', name: 'K', kind: 'count', levels: [], qty: null, unit: 'pcs', sort_order: 2 })]);
  env.Store.addOne('thing');
  let o = oneEach(env);
  assert.deepEqual(o.item.levels, [100, 100]); logIs(o.log, 'Thing new container added (100%)', 'restock', 1);
  await drain(env);
  env.Store.addOne('k');
  const q = env.queue().filter((x) => x.row.id === 'k' || x.row.item_id === 'k');
  assert.equal(q.length, 2);
  assert.equal(q.find((x) => x.table === 'items').row.qty, 1);
  logIs(q.find((x) => x.table === 'log').row, 'K on hand 0 → 1 pcs', 'restock', 1);
  env.stop();
});
test('setLevel: rounds to 5, clamps, unchanged is a no-op', async () => {
  const env = await held([irow({ levels: [100, 60] })]);
  assert.deepEqual(plain(env.Store.setLevel('thing', 1, 60)), { ok: true });
  assert.equal(env.queue().length, 0);
  env.Store.setLevel('thing', 1, 47);
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [100, 45]); logIs(log, 'Thing #2 60% → 45%', 'adjust', null);
  await drain(env);
  env.Store.setLevel('thing', 0, 250);
  assert.equal(item(env).levels[0], 100);
  env.stop();
});
test('setLevel to 0 on a non-refillable item finishes the container (with undo)', async () => {
  const env = await held([irow({ levels: [100, 30] })]);
  const r = env.Store.setLevel('thing', 1, 0);
  assert.equal(typeof r.undo, 'function');
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [100]); assert.equal(it.used, 1);
  logIs(log, 'Thing #2 finished (was 30%)', 'used', 1);
  env.stop();
});
test('setLevel on a refillable item: to 0 stays, refill counts as restock', async () => {
  const env = await held([irow({ levels: [50], refillable: true })]);
  env.Store.setLevel('thing', 0, 0);
  let o = oneEach(env);
  assert.deepEqual(o.item.levels, [0]); assert.equal(o.item.used, 0); logIs(o.log, 'Thing 50% → 0%', 'adjust', null);
  await drain(env);
  env.Store.setLevel('thing', 0, 100);
  o = oneEach(env);
  logIs(o.log, 'Thing 0% → 100%', 'restock', 1);
  env.stop();
});
test('finishContainer removes any container', async () => {
  const env = await held([irow({ levels: [90, 20, 70] })]);
  const r = env.Store.finishContainer('thing', 0);
  assert.equal(typeof r.undo, 'function');
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [20, 70]); assert.equal(it.used, 1);
  logIs(log, 'Thing #1 finished (was 90%)', 'used', 1);
  env.stop();
});
test('adjustQty / adjustUsed / setCount', async () => {
  const env = await held([irow({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 5, unit: 'sets', used: 2 }),
    irow({ id: 'l', name: 'L', sort_order: 2, used: 1 }),
    irow({ id: 'w', name: 'W', category: 'Clothing', kind: 'count', levels: [], qty: 1, used: 3, sort_order: 3 })]);
  const last = (id, t) => env.queue().filter((o) => o.table === t && (o.row.item_id === id || o.row.id === id)).pop().row;
  env.Store.adjustQty('c', -1);
  logIs(last('c', 'log'), 'C on hand 5 → 4 sets', 'adjust', null); assert.equal(last('c', 'items').qty, 4);
  env.Store.adjustQty('c', -10);
  logIs(last('c', 'log'), 'C on hand 4 → 0 sets', 'adjust', null);
  env.Store.adjustUsed('l', 2);
  logIs(last('l', 'log'), 'L finished 1 → 3', 'adjust', null);
  env.Store.adjustUsed('c', -1);
  logIs(last('c', 'log'), 'C used 2 → 1', 'adjust', null);
  env.Store.adjustUsed('w', -1);
  logIs(last('w', 'log'), 'W worn 3 → 2', 'adjust', null);
  env.Store.setCount('c', 7);
  logIs(last('c', 'log'), 'C clean count set to 7 sets', 'adjust', null); assert.equal(last('c', 'items').qty, 7);
  assert.equal(env.Store.setCount('c', -1).ok, false);
  env.stop();
});
test('markWashed', async () => {
  const env = await held([irow({ id: 'u', name: 'Underwear', category: 'Clothing', kind: 'count', levels: [], qty: 10, used: 2 }),
    irow({ id: 'z', name: 'Z', category: 'Clothing', kind: 'count', levels: [], qty: 1, used: 0, sort_order: 2 })]);
  assert.equal(env.Store.markWashed('z').ok, false);
  env.Store.markWashed('u');
  const { item: it, log } = oneEach(env);
  assert.equal(it.qty, 12); assert.equal(it.used, 0);
  logIs(log, 'Underwear: 2 washed, 12 clean now', 'wash', 2);
  env.stop();
});
test('setRefillable', async () => {
  const env = await held([irow()]);
  assert.deepEqual(plain(env.Store.setRefillable('thing', false)), { ok: true });
  assert.equal(env.queue().length, 0);
  env.Store.setRefillable('thing', true);
  const { item: it, log } = oneEach(env);
  assert.equal(it.refillable, true); logIs(log, 'Thing refillable on', 'edit', null);
  env.stop();
});
test('editItem joins parts, ignores unchanged fields, no-op writes nothing', async () => {
  const env = await held([irow({ unit: 'tubes', note: '' })]);
  assert.deepEqual(plain(env.Store.editItem('thing', { name: 'Thing', unit: 'tubes' })), { ok: true });
  assert.equal(env.queue().length, 0);
  env.Store.editItem('thing', { name: 'Gel', category: 'Skincare', unit: '', lowAt: 40, note: 'hi' });
  const { item: it, log } = oneEach(env);
  assert.equal(it.name, 'Gel'); assert.equal(it.category, 'Skincare'); assert.equal(it.unit, ''); assert.equal(it.low_at, 40); assert.equal(it.note, 'hi');
  logIs(log, 'Renamed Thing → Gel; Gel moved to Skincare; Gel unit set to none; Gel low mark 25 → 40; Gel note edited', 'edit', null);
  assert.equal(log.item_name, 'Gel');
  assert.equal(env.Store.editItem('thing', { lowAt: -1 }).ok, false);
  env.stop();
});
test('addItem levels / count / null count, slug clash, order', async () => {
  const env = await held([irow({ sort_order: 7 })]);
  const a = env.Store.addItem({ name: '  Thing  ', kind: 'levels', category: 'Food', unit: '', count: 3 });
  assert.deepEqual(plain(a), { ok: true, id: 'thing-2' });
  let q = env.queue();
  let it = q.find((o) => o.table === 'items').row, log = q.find((o) => o.table === 'log').row;
  assert.deepEqual(it.levels, [100, 100, 100]); assert.equal(it.qty, null); assert.equal(it.low_at, 25); assert.equal(it.sort_order, 8);
  assert.equal(it.refillable, false); assert.equal(it.used, 0); assert.equal(it.note, '');
  logIs(log, 'Added Thing', 'add', 3);
  await drain(env);
  const b = env.Store.addItem({ name: 'Thing', kind: 'count', category: 'Supplies', unit: 'pcs', count: null });
  assert.equal(b.id, 'thing-3');
  q = env.queue(); it = q.find((o) => o.table === 'items').row; log = q.find((o) => o.table === 'log').row;
  assert.equal(it.qty, null); assert.deepEqual(it.levels, []); assert.equal(it.low_at, 0);
  logIs(log, 'Added Thing', 'add', null);
  const c = env.Store.addItem({ name: 'Q', kind: 'count', category: 'Supplies', unit: '', count: 12 });
  assert.equal(item(env, c.id).qty, 12);
  assert.equal(env.Store.addItem({ name: '   ', kind: 'levels' }).ok, false);
  env.stop();
});
test('deleteItem queues a delete op + log', async () => {
  const env = await held([irow()]);
  assert.equal(env.Store.deleteItem('thing').ok, true);
  const q = env.queue();
  assert.equal(q.length, 2);
  assert.equal(q.filter((o) => o.op === 'delete' && o.table === 'items' && o.id === 'thing').length, 1);
  logIs(q.find((o) => o.table === 'log').row, 'Deleted Thing', 'delete', null);
  assert.equal(item(env), undefined);
  env.stop();
});
test('setTitle', async () => {
  const env = await held([irow()]);
  assert.equal(env.Store.setTitle('   ').ok, false);
  assert.equal(env.Store.setTitle('x'.repeat(41)).ok, false);
  assert.equal(env.Store.setTitle('  My pile ').ok, true);
  assert.deepEqual(env.queue(), [{ op: 'upsert', table: 'settings', row: { id: 'main', title: 'My pile' } }]);
  assert.equal(S(env).title, 'My pile');
  env.stop();
});

/* ---------- undo ---------- */
test('undo while the log op is still queued drops it and restores the item', async () => {
  const env = await held([irow({ levels: [100, 40] })]);
  const r = env.Store.useOne('thing');
  await settle();   // the first attempt fails (offline); both ops stay queued
  assert.equal(env.queue().length, 2);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(env.queue(), []);
  assert.deepEqual(item(env).levels, [100, 40]); assert.equal(item(env).used, 0);
  assert.equal(S(env).log.length, 0);
  env.stop();
});
test('undo after everything flushed queues a log delete and an item restore', async () => {
  const env = await boot({ data: { items: [irow({ levels: [100, 40] })], log: [], settings: [] } });
  const r = env.Store.useOne('thing');
  await settle();
  assert.equal(env.data.log.length, 1); assert.equal(env.queue().length, 0);
  assert.equal(r.undo().ok, true);
  await settle();
  assert.equal(env.data.log.length, 0);
  assert.deepEqual(env.data.items[0].levels, [100, 40]); assert.equal(env.data.items[0].used, 0);
  assert.ok(env.calls.some((c) => c.op === 'delete' && c.table === 'log'));
  assert.deepEqual(item(env).levels, [100, 40]); assert.equal(S(env).log.length, 0);
  env.stop();
});
test('undo refuses after a later change; works for addOne', async () => {
  const env = await held([irow({ levels: [100, 40, 70] })]);
  const first = env.Store.useOne('thing');
  const second = env.Store.useOne('thing');
  assert.deepEqual(plain(first.undo()), { ok: false });
  assert.equal(second.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 70]);
  const add = env.Store.addOne('thing');
  assert.equal(add.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 70]);
  env.stop();
});

/* ---------- queue + sync ---------- */
test('coalescing: one queued item op per id, every log op kept', async () => {
  const env = await held([irow({ levels: [100, 50, 20] })]);
  env.Store.useOne('thing'); await settle(); env.Store.useOne('thing');
  const q = env.queue();
  assert.equal(q.filter((o) => o.table === 'items').length, 1);
  assert.equal(q.filter((o) => o.table === 'log').length, 2);
  assert.deepEqual(q.find((o) => o.table === 'items').row.levels, [100]);
  env.stop();
});
test('retryable failure (500) stops the flush and keeps the queue; recovers on online', async () => {
  const env = await held([irow({ levels: [100, 50] })]);
  env.writeMode = 500;
  env.Store.useOne('thing');
  await settle();
  assert.equal(env.queue().length, 2);
  assert.equal(S(env).sync.status, 'off'); assert.equal(S(env).sync.pending, 2); assert.equal(S(env).lastError, null);
  assert.equal(env.calls.filter((c) => c.op === 'upsert').length, 1, 'stopped after the first failure');
  env.writeMode = 'ok';
  env.fire('online');
  await settle();
  assert.equal(env.queue().length, 0); assert.equal(env.data.log.length, 1);
  assert.equal(S(env).sync.status, 'ok');
  env.stop();
});
test('network error is retryable too', async () => {
  const env = await held([irow({ levels: [100, 50] })]);
  env.Store.useOne('thing'); await settle();
  assert.equal(env.queue().length, 2); assert.equal(S(env).sync.status, 'off');
  env.stop();
});
test('4xx drops the op, sets lastError, and re-syncs from the server', async () => {
  const env = await held([irow({ levels: [100, 50] })]);
  env.writeMode = 400;
  const before = env.selects();
  env.Store.useOne('thing');
  await settle(20);
  assert.equal(env.queue().length, 0);
  assert.equal(S(env).lastError, "Couldn't save Thing");
  assert.ok(env.selects() > before, 'refetched');
  assert.deepEqual(item(env).levels, [100, 50], 'screen matches server again');
  env.stop();
});
test('v1 queue is picked up and flushed', async () => {
  const v1 = [{ op: 'upsert', table: 'items', row: { id: 'thing', name: 'Thing', category: 'Toiletries', kind: 'levels', levels: [100], qty: null, used: 1, unit: '', low_at: 25, note: '', sort_order: 1, updated_at: '2026-11-10T00:00:00.000Z' } },
    { op: 'upsert', table: 'log', row: { id: 'aaaaaaaa-0000-4000-8000-000000000001', item_id: 'thing', item_name: 'Thing', text: 'Thing #2 finished (was 40%)', at: '2026-11-10T00:00:00.000Z' } }];
  const env = await boot({ storage: { 'tsp.queue.v1': JSON.stringify(v1) }, data: { items: [irow({ levels: [100, 40] })], log: [], settings: [] } });
  assert.deepEqual(env.calls.filter((c) => c.op === 'upsert').map((c) => c.table), ['items', 'log']);
  assert.equal(env.queue().length, 0);
  assert.equal(env.data.items[0].used, 1); assert.equal(env.data.log[0].text, 'Thing #2 finished (was 40%)');
  assert.equal(env.calls.find((c) => c.op === 'upsert').opts.onConflict, 'id');
  env.stop();
});
test('cache v1 migrates to v2 (offline boot, then saved as v2)', async () => {
  const v1 = { items: [{ id: 'thing', name: 'Thing', category: 'Toiletries', kind: 'levels', levels: [100], qty: null, used: 0, unit: '', lowAt: 25, note: '', order: 1, updatedAt: '2026-10-01T00:00:00.000Z' }],
    log: [{ id: 'l1', itemId: 'thing', itemName: 'Thing', text: 'Thing new container added (100%)', at: '2026-10-01T00:00:00.000Z' }],
    settings: { title: 'Old title' }, savedAt: 1 };
  const env = makeEnv({ storage: { 'tsp.cache.v1': JSON.stringify(v1) } });
  env.readMode = 'network';
  env.Store.init();
  await settle();
  const st = S(env);
  assert.equal(st.ready, true); assert.equal(st.title, 'Old title');
  assert.equal(st.items[0].refillable, false);
  assert.equal(st.log[0].kind, null); assert.equal(st.log[0].amount, null); assert.equal(st.log[0].itemId, 'thing');
  assert.equal(st.sync.status, 'off');
  env.readMode = 'ok'; env.data.items = [irow()];
  await env.Store.syncNow();
  assert.ok(env.ls.has('tsp.cache.v2'));
  assert.equal(JSON.parse(env.ls.get('tsp.cache.v2')).title, 'Tekong Stock Pile');
  env.stop();
});
test('v2 cache renders before the network answers', async () => {
  const cache = { items: [{ id: 'thing', name: 'Thing', category: 'Toiletries', kind: 'levels', levels: [60], qty: null, used: 0, unit: '', lowAt: 25, note: '', order: 1, refillable: true, updatedAt: '' }], log: [], title: 'Cached', savedAt: 1 };
  const env = makeEnv({ storage: { 'tsp.cache.v2': JSON.stringify(cache) } });
  env.Store.init();
  assert.equal(S(env).ready, true); assert.equal(S(env).title, 'Cached'); assert.equal(S(env).items[0].refillable, true);
  env.stop();
});
test('works in memory when storage throws', async () => {
  const env = await boot({ storageThrows: true, data: { items: [irow({ levels: [100, 40] })], log: [], settings: [] } });
  assert.equal(S(env).ready, true);
  env.writeMode = 'network';
  assert.equal(env.Store.useOne('thing').ok, true);
  assert.deepEqual(item(env).levels, [100]);
  assert.equal(S(env).sync.pending, 2);
  env.stop();
});
test('non-retryable load failure sets loadError; subscribe coalesces notifications', async () => {
  const env = makeEnv();
  env.readMode = 403;
  let n = 0; env.Store.subscribe(() => { n++; });
  env.Store.init(); await settle();
  assert.equal(S(env).ready, false); assert.equal(S(env).loadError, "Couldn't load the stockpile");
  assert.ok(n >= 1 && n < 10);
  env.stop();
});
test('sync status: off when navigator is offline; client created with the contract options', async () => {
  const env = await boot({ data: { items: [irow()], log: [], settings: [] } });
  assert.equal(S(env).sync.status, 'ok'); assert.ok(S(env).sync.lastSyncedAt > 0);
  assert.deepEqual(plain(env.clientArgs[2]), { auth: { persistSession: false, autoRefreshToken: false } });
  env.online = false; env.fire('offline'); await settle();
  assert.equal(S(env).sync.status, 'off');
  const log = env.calls.find((c) => c.op === 'select' && c.table === 'log');
  assert.equal(log.limit, 1000); assert.equal(log.gte[0], 'at');
  env.stop();
});

/* ---------- realtime ---------- */
test('realtime: one channel, ignores pending ids and older updates, refetches on SUBSCRIBED', async () => {
  const env = await boot({ data: { items: [irow({ levels: [100, 40], updated_at: '2026-11-05T00:00:00.000Z' })], log: [], settings: [] } });
  assert.equal(env.channels.length, 1); assert.equal(env.channels[0].name, 'stockpile-live-v2');
  const h = (t) => env.channels[0].handlers.find((x) => x.table === t).cb;
  assert.deepEqual(env.channels[0].handlers.map((x) => x.table).sort(), ['home_list', 'item_notes', 'items', 'log', 'settings']);
  h('items')({ eventType: 'UPDATE', new: irow({ name: 'Old echo', updated_at: '2026-11-01T00:00:00.000Z' }) });
  assert.equal(item(env).name, 'Thing');
  h('items')({ eventType: 'UPDATE', new: irow({ name: 'Newer', updated_at: '2026-11-09T00:00:00.000Z' }) });
  assert.equal(item(env).name, 'Newer');
  h('settings')({ eventType: 'UPDATE', new: { id: 'main', title: 'Remote title' } });
  assert.equal(S(env).title, 'Remote title');
  env.writeMode = 'network';
  env.Store.useOne('thing');
  h('items')({ eventType: 'UPDATE', new: irow({ name: 'Clobber', updated_at: '2030-01-01T00:00:00.000Z' }) });
  assert.equal(item(env).name, 'Newer', 'pending local op wins');
  h('log')({ eventType: 'INSERT', new: { id: 'r1', item_id: 'thing', item_name: 'Thing', text: 'x', at: '2026-11-09T00:00:00.000Z', kind: null, amount: null } });
  assert.ok(S(env).log.some((e) => e.id === 'r1'));
  const before = env.selects();
  env.writeMode = 'ok';
  env.channels[0].statusCb('SUBSCRIBED');
  await settle();
  assert.ok(env.selects() > before);
  env.stop();
});

/* ---------- selectors on the invented fixtures ---------- */
async function real() {
  const env = await boot({ data: { items: FIX('items'), log: FIX('log'), settings: FIX('settings') } });
  const st = env.Store.getState();
  const byName = (n) => st.items.find((i) => i.name === n);
  return { env, st, byName, sel: env.Store.sel };
}
const norm = (s) => s.toLowerCase().replace(/[\s()]/g, '');
function dayEntries(h, label) { const d = h.find((x) => x.label === label); assert.ok(d, 'day ' + label + ' present'); return d.entries; }
function has(entries, name, units) {
  const e = entries.find((x) => norm(x.name) === norm(name));
  assert.ok(e, 'entry ' + name + ' in ' + entries.map((x) => x.name + ' ' + x.units).join(', '));
  if (units !== undefined) assert.equal(e.units, units, name);
  return e;
}

test('fixtures load: timestamps normalised, maps to camelCase', async () => {
  const { env, st } = await real();
  assert.equal(st.ready, true); assert.equal(st.items.length, FIX('items').length); assert.equal(st.log.length, FIX('log').length);
  const m = st.items.find((i) => i.id === 'choco-milk');
  assert.equal(m.lowAt, 5); assert.equal(m.order, 6); assert.equal(m.updatedAt, '2026-11-13T01:56:06.556Z'); assert.equal(m.refillable, false);
  assert.equal(st.log[0].itemId, 'pocket-tissue'); assert.equal(st.log[0].kind, null);
  assert.equal(st.title, 'Tekong Stock Pile');
  env.stop();
});
test('unitWord / amountText / iconKey / status on fixture items', async () => {
  const { env, byName, sel } = await real();
  const milk = byName('Choco Milk');
  assert.equal(sel.iconKey(milk), 'milk'); assert.equal(sel.unitWord(milk, 1), 'Bottle'); assert.equal(sel.unitWord(milk, 10), 'Bottles');
  assert.equal(sel.amountText(milk), '10 Bottles');
  const wipes = byName('Lakeside Wet Wipes');
  assert.equal(sel.iconKey(wipes), 'wipes'); assert.equal(sel.unitWord(wipes, 1), 'pack'); assert.equal(sel.unitWord(wipes, 3), 'packs');
  assert.equal(sel.amountText(wipes), '175% · 3 packs');
  assert.equal(sel.iconKey(byName('Pocket Tissue')), 'tissue'); assert.equal(sel.amountText(byName('Pocket Tissue')), '375% · 4 packs');
  assert.equal(sel.iconKey(byName('Minty Toothpaste')), 'tube'); assert.equal(sel.unitWord(byName('Minty Toothpaste'), 2), 'tubes');
  assert.equal(sel.iconKey(byName('Cooling Gel')), 'tube'); assert.equal(sel.amountText(byName('Cooling Gel')), '60%');
  assert.equal(sel.iconKey(byName('Field Cap')), 'cap'); assert.equal(sel.unitWord(byName('Field Cap'), 1), 'pcs');
  assert.equal(sel.amountText(byName('Field Cap')), '1 pcs');
  assert.equal(sel.iconKey(byName('Grey Socks')), 'shirt'); assert.equal(sel.amountText(byName('Grey Socks')), '2');
  assert.equal(sel.iconKey(byName('Duct Tape')), 'box'); assert.equal(sel.amountText(byName('Duct Tape')), 'Not counted');
  assert.equal(sel.status(wipes), 'ok'); assert.equal(sel.status(milk), 'ok'); assert.equal(sel.status(byName('Pocket Tissue')), 'ok');
  assert.equal(sel.status(byName('Grey Socks')), 'low'); assert.equal(sel.status(byName('Field Cap')), 'low');
  assert.equal(sel.status(byName('Duct Tape')), 'need');
  assert.equal(sel.nextIndex(wipes), 0); assert.equal(sel.nextIndex(byName('Pocket Tissue')), 1);
  env.stop();
});
test('history(restock) on fixtures by Singapore day', async () => {
  const { env, st, sel } = await real();
  const h = sel.history(st, 'restock', 30, NOW);
  const nov10 = dayEntries(h, 'Tue 10 Nov');
  has(nov10, 'Lakeside Wet Wipes', 3); has(nov10, 'Choco Milk', 12); has(nov10, 'Duct Tape', 6);
  assert.equal(has(nov10, 'Duct Tape').isNew, true); assert.equal(has(nov10, 'Field Cap').isNew, true);
  assert.equal(has(nov10, 'Choco Milk').unitText, 'Bottles');
  const nov14 = dayEntries(h, 'Sat 14 Nov');
  has(nov14, 'Pocket Tissue', 2); has(nov14, 'Minty Toothpaste', 1);
  assert.equal(h[0].key > h[h.length - 1].key, true, 'newest day first');
  assert.equal(h.some((d) => d.key < '2026-10-16'), false, 'rows older than 30 days are left out');
  env.stop();
});
test('history(used) on fixtures', async () => {
  const { env, st, sel } = await real();
  const h = sel.history(st, 'used', 30, NOW);
  has(dayEntries(h, 'Fri 13 Nov'), 'Choco Milk', 3);
  const nov14 = dayEntries(h, 'Sat 14 Nov');
  has(nov14, 'Grey Socks', 3); has(nov14, 'Lakeside Wet Wipes', 2); has(nov14, 'Pocket Tissue', 1);
  const nov12 = dayEntries(h, 'Thu 12 Nov');
  has(nov12, 'Choco Milk', 1); has(nov12, 'Minty Toothpaste', 1); has(nov12, 'Cooling Gel', 1);
  env.stop();
});
test('today, categories, frequent, search, recentFor, dayKey/dayLabel, classify', async () => {
  const { env, st, sel } = await real();
  assert.equal(sel.dayKey(new Date('2026-11-13T16:00:00Z')), '2026-11-14'); assert.equal(sel.dayLabel('2026-11-15'), 'Sun 15 Nov');
  const t = sel.today(st, new Date('2026-11-14T12:00:00+08:00'));
  assert.equal(t.key, '2026-11-14'); assert.equal(t.label, 'Sat 14 Nov');
  assert.deepEqual(plain(t.used.map((u) => u.name + ':' + u.units)), ['Grey Socks:3', 'Lakeside Wet Wipes:2', 'Pocket Tissue:1']);
  assert.equal(t.used[1].leftText, '3 packs left');
  assert.ok(t.restocked.some((r) => r.name === 'Pocket Tissue' && r.units === 2));
  assert.deepEqual(plain(t.low.map((i) => i.name)), ['Duct Tape', 'Grey Socks', 'Field Cap']);
  assert.equal(sel.today(st, NOW).used.length, 0);
  const cats = sel.categories(st);
  assert.deepEqual(plain(cats.map((c) => c.name)), ['Toiletries', 'Skincare', 'Remedies', 'Clothing', 'Food', 'Supplies']);
  assert.equal(cats.reduce((a, c) => a + c.count, 0), st.items.length);
  assert.equal(cats.find((c) => c.name === 'Clothing').lowCount, 2);
  const f = sel.frequent(st, 4, NOW);
  assert.equal(f.length, 4); assert.equal(f[0].name, 'Lakeside Wet Wipes');
  assert.deepEqual(sel.search(st, 'wipes').map((i) => i.name), ['Lakeside Wet Wipes']);
  assert.ok(sel.search(st, 'tissues pocket').every((i) => /tissue/i.test(i.name)));
  assert.ok(sel.search(st, '', 'low').every((i) => sel.status(i) !== 'ok'));
  assert.ok(sel.search(st, '', 'Food').every((i) => i.category === 'Food'));
  const rf = sel.recentFor(st, 'pocket-tissue', 3);
  assert.equal(rf.length, 3); assert.ok(rf[0].at >= rf[1].at);
  assert.deepEqual(plain(sel.classify({ kind: null, text: 'Choco Milk on hand 17 → 16 bottles' })), { type: 'adjust', units: null, onHandDelta: -1, pct: null });
  assert.deepEqual(plain(sel.classify({ kind: null, text: 'Grey Socks: 3 washed, 1 clean now' })), { type: 'wash', units: 3, onHandDelta: null, pct: null });
  assert.deepEqual(plain(sel.classify({ kind: 'restock', amount: 2, text: 'x' })), { type: 'restock', units: 2, onHandDelta: null, pct: null });
  assert.equal(sel.classify({ kind: null, text: 'Deleted Foo' }).type, 'delete');
  assert.equal(sel.headroom({ kind: 'count', qty: null, lowAt: 2 }), -Infinity);
  env.stop();
});

/* ---------- useSome (use 10% of one pack) ---------- */
test('useSome takes 10% off one pack: log text, kind, amount null, used unchanged', async () => {
  const env = await held([irow({ levels: [100, 90] })]);
  const r = env.Store.useSome('thing', 1);
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  assert.equal(r.finished, false); assert.equal(r.from, 90); assert.equal(r.to, 80); assert.equal(r.index, 1);
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [100, 80]); assert.equal(it.used, 0);
  logIs(log, 'Thing #2 used 10% · 90% → 80%', 'used', null);
  env.stop();
});
test('useSome on a single pack has no #k and honours a custom step', async () => {
  const env = await held([irow({ levels: [55] })]);
  const r = env.Store.useSome('thing', 0, 25);
  assert.equal(r.to, 30);
  logIs(oneEach(env).log, 'Thing used 25% · 55% → 30%', 'used', null);
  env.stop();
});
test('useSome 10% -> 0% on a non-refillable pack finishes it', async () => {
  const env = await held([irow({ levels: [10, 60] })]);
  const r = env.Store.useSome('thing', 0);
  assert.equal(r.ok, true); assert.equal(r.finished, true); assert.equal(r.to, 0);
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [60]); assert.equal(it.used, 1);
  logIs(log, 'Thing #1 finished (was 10%)', 'used', 1);
  env.stop();
});
test('useSome 10% -> 0% on a refillable pack keeps the empty pack', async () => {
  const env = await held([irow({ levels: [10], refillable: true })]);
  const r = env.Store.useSome('thing', 0);
  assert.equal(r.finished, false); assert.equal(r.to, 0);
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [0]); assert.equal(it.used, 0);
  logIs(log, 'Thing used 10% · 10% → 0%', 'used', null);
  env.stop();
});
test('useSome rejects an empty pack, a bad index and count items, writing nothing', async () => {
  const env = await held([irow({ levels: [0, 50], refillable: true }), irow({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 3, sort_order: 2 })]);
  assert.deepEqual(plain(env.Store.useSome('thing', 0)), { ok: false, message: 'That one is empty' });
  assert.deepEqual(plain(env.Store.useSome('thing', 5)), { ok: false, message: 'Pick a pack' });
  assert.deepEqual(plain(env.Store.useSome('thing')), { ok: false, message: 'Pick a pack' });
  assert.deepEqual(plain(env.Store.useSome('c', 0)), { ok: false, message: 'Use one for count items' });
  assert.equal(env.queue().length, 0);
  env.stop();
});
test('useSome undo restores the pack and drops the log row', async () => {
  const env = await held([irow({ levels: [100, 90] })]);
  const r = env.Store.useSome('thing', 1);
  assert.deepEqual(item(env).levels, [100, 80]);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 90]); assert.equal(item(env).used, 0);
  assert.equal(S(env).log.length, 0);
  const f = env.Store.useSome('thing', 0); const g = env.Store.useSome('thing', 0);
  assert.equal(f.undo().ok, false);   // changed since
  assert.equal(g.undo().ok, true);
  env.stop();
});
test('useSome undo of a finishing use brings the pack back', async () => {
  const env = await held([irow({ levels: [10, 60] })]);
  const r = env.Store.useSome('thing', 0);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [10, 60]); assert.equal(item(env).used, 0);
  env.stop();
});

test('classify pct: new partial rows, finished rows and legacy text', () => {
  const sel = makeEnv().Store.sel;
  assert.deepEqual(plain(sel.classify({ kind: 'used', amount: null, text: 'Thing #2 used 10% · 90% → 80%' })), { type: 'used', units: 0, onHandDelta: null, pct: 10 });
  assert.deepEqual(plain(sel.classify({ kind: 'used', amount: 1, text: 'Thing finished (was 40%)' })), { type: 'used', units: 1, onHandDelta: null, pct: 40 });
  assert.deepEqual(plain(sel.classify({ kind: null, text: 'Thing finished (was 40%)' })), { type: 'used', units: 1, onHandDelta: null, pct: 40 });
  assert.deepEqual(plain(sel.classify({ kind: null, text: 'Thing used 20% · 50% → 30%' })), { type: 'used', units: 0, onHandDelta: null, pct: 20 });
  assert.equal(sel.classify({ kind: 'used', amount: 1, text: 'Count thing used 1 · on hand 3 → 2' }).pct, null);
  assert.equal(sel.classify({ kind: 'restock', amount: 1, text: 'Thing new container added (100%)' }).pct, null);
  assert.equal(sel.classify({ kind: null, text: 'Deleted Foo' }).pct, null);
});

test('today and history sum pct per item per day and build unitText', async () => {
  const at = (h, m) => new Date(Date.UTC(2026, 10, 15, h, m)).toISOString();
  const L = (id, item, text, kind, amount, t) => ({ id, item_id: item, item_name: item, text, kind, amount, at: t });
  const env = await boot({ data: { settings: [], items: [
    irow({ id: 'A', name: 'A', unit: 'packs', levels: [60], sort_order: 1 }),
    irow({ id: 'B', name: 'B', levels: [50], sort_order: 2 }),
    irow({ id: 'C', name: 'C', kind: 'count', levels: [], qty: 2, unit: 'pcs', sort_order: 3 })],
    log: [
      L('1', 'A', 'A used 10% · 100% → 90%', 'used', null, at(1, 0)),
      L('2', 'A', 'A used 10% · 90% → 80%', 'used', null, at(2, 0)),
      L('3', 'A', 'A finished (was 30%)', 'used', 1, at(3, 0)),
      L('4', 'B', 'B used 10% · 60% → 50%', 'used', null, at(4, 0)),
      L('5', 'B', 'B used 10% · 70% → 60%', 'used', null, at(5, 0)),
      L('6', 'B', 'B used 10% · 80% → 70%', 'used', null, at(6, 0)),
      L('7', 'C', 'C used 1 · on hand 3 → 2 pcs', 'used', 1, at(7, 0)),
      L('8', null, 'legacy', null, null, at(0, 30))].map((r) => (r.text === 'legacy' ? { ...r, item_id: 'B', item_name: 'B', text: 'B used 10% · 90% → 80%' } : r)) } });
  const st = env.Store.getState(), sel = env.Store.sel, now = new Date(Date.UTC(2026, 10, 15, 10, 0));
  const t = sel.today(st, now);
  assert.deepEqual(plain(t.used.map((u) => [u.name, u.units, u.pct])), [['A', 1, 50], ['B', 0, 40], ['C', 1, 0]].sort((x, y) => (y[1] * 100 + y[2]) - (x[1] * 100 + x[2])));
  const h = sel.history(st, 'used', 30, now);
  assert.equal(h.length, 1);
  const by = Object.fromEntries(h[0].entries.map((e) => [e.name, e]));
  assert.equal(by.A.unitText, '−1 packs · 50%'.replace('packs', sel.unitWord(st.items[0], 1)));
  assert.equal(by.B.unitText, '−40%'); assert.equal(by.B.pct, 40);
  assert.equal(by.C.unitText, sel.unitWord(st.items[2], 1)); assert.equal(by.C.pct, 0);
  env.stop();
});
test('history unitText without a unit word reads "-1 · 40%"', async () => {
  const env = await boot({ data: { settings: [], items: [irow({ id: 'A', name: 'Plain thing', category: 'Supplies', levels: [60] })],
    log: [{ id: '1', item_id: 'A', item_name: 'Plain thing', text: 'Plain thing finished (was 40%)', kind: 'used', amount: 1, at: '2026-11-15T01:00:00.000Z' }] } });
  const e = env.Store.sel.history(env.Store.getState(), 'used', 30, new Date('2026-11-15T10:00:00Z'))[0].entries[0];
  assert.equal(env.Store.sel.unitWord(env.Store.getState().items[0], 1), '');
  assert.equal(e.unitText, '−1 · 40%');
  env.stop();
});


/* ---------- item notes ---------- */
const lastOp = (env, table) => env.queue().filter((o) => o.table === table).pop();
const notesOf = (env, id = 'thing') => S(env).notes.filter((n) => n.itemId === id);
test('addNote validates, trims, writes one note row and no log row', async () => {
  const env = await held([irow()]);
  assert.deepEqual(plain(env.Store.addNote('thing', '   ')), { ok: false, message: 'Write something first' });
  assert.equal(env.Store.addNote('thing', 'x'.repeat(501)).ok, false);
  assert.equal(env.Store.addNote('nope', 'hi').ok, false);
  assert.equal(env.queue().length, 0);
  const r = env.Store.addNote('thing', '  buy the big one  ');
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  const q = env.queue();
  assert.equal(q.length, 1); assert.equal(q[0].table, 'item_notes');
  assert.equal(q[0].row.text, 'buy the big one'); assert.equal(q[0].row.item_id, 'thing'); assert.match(q[0].row.id, /^[0-9a-f-]{36}$/);
  assert.equal(S(env).log.length, 0);
  assert.equal(notesOf(env).length, 1);
  assert.equal(env.Store.addNote('thing', 'x'.repeat(500)).ok, true);
  env.stop();
});
test('addNote undo removes the note and never sends it', async () => {
  const env = await held([irow()]);
  const r = env.Store.addNote('thing', 'temp');
  assert.equal(r.undo().ok, true);
  assert.equal(notesOf(env).length, 0);
  assert.deepEqual(env.queue().filter((o) => o.id === r.id || (o.row && o.row.id === r.id)).pop().op, 'delete');   // (the first write may already be on the wire)
  assert.equal(r.undo().ok, false);
  env.stop();
});
test('deleteNote queues a delete and undo brings it back with the same time', async () => {
  const env = await held([irow()]);
  env.Store.addNote('thing', 'keep me');
  await drain(env);
  const n = notesOf(env)[0];
  const r = env.Store.deleteNote(n.id);
  assert.equal(r.ok, true); assert.equal(notesOf(env).length, 0);
  assert.deepEqual(env.queue().map((o) => [o.op, o.table, o.id]), [['delete', 'item_notes', n.id]]);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(notesOf(env), [n]);
  assert.equal(env.queue().filter((o) => o.op === 'upsert' && o.table === 'item_notes').length, 1);
  assert.equal(env.Store.deleteNote('zzz').ok, false);
  env.stop();
});
test('editNote keeps the time, validates, and no-ops on same text', async () => {
  const env = await held([irow()]);
  env.Store.addNote('thing', 'first');
  const n = notesOf(env)[0];
  await drain(env);
  assert.equal(env.Store.editNote(n.id, '  ').ok, false);
  assert.deepEqual(plain(env.Store.editNote(n.id, 'first')), { ok: true });
  assert.equal(env.queue().length, 0);
  assert.equal(env.Store.editNote(n.id, 'second').ok, true);
  assert.equal(notesOf(env)[0].text, 'second'); assert.equal(notesOf(env)[0].at, n.at);
  assert.equal(env.queue()[0].row.at, n.at);
  env.stop();
});
test('deleteItem also deletes the item notes', async () => {
  const env = await held([irow(), irow({ id: 'other', name: 'Other', sort_order: 2 })]);
  env.Store.addNote('thing', 'a'); env.Store.addNote('thing', 'b'); env.Store.addNote('other', 'c');
  await drain(env);
  env.Store.deleteItem('thing');
  assert.equal(notesOf(env).length, 0); assert.equal(notesOf(env, 'other').length, 1);
  assert.equal(env.queue().filter((o) => o.op === 'delete' && o.table === 'item_notes').length, 2);
  env.stop();
});
test('noteCount includes the older single note; notesFor is newest first', async () => {
  const env = await held([irow({ note: 'old one' })]);
  const sel = env.Store.sel;
  assert.equal(sel.noteCount(env.Store.getState(), 'thing'), 1);
  env.Store.addNote('thing', 'one'); await settle(3); env.Store.addNote('thing', 'two');
  const st = env.Store.getState();
  assert.equal(sel.noteCount(st, 'thing'), 3);
  assert.deepEqual(plain(sel.notesFor(st, 'thing').map((n) => n.text)), ['two', 'one']);
  assert.equal(sel.noteCount(st, 'missing'), 0);
  env.stop();
});
test('search matches note texts (and the older note)', async () => {
  const env = await held([irow({ name: 'Alpha' }), irow({ id: 'b', name: 'Beta', sort_order: 2, note: 'smells like pineapple' })]);
  env.Store.addNote('thing', 'ask mum for the lavender kind');
  const sel = env.Store.sel, st = env.Store.getState();
  assert.deepEqual(plain(sel.search(st, 'lavender').map((i) => i.id)), ['thing']);
  assert.deepEqual(plain(sel.search(st, 'pineapple').map((i) => i.id)), ['b']);
  assert.equal(sel.search(st, 'zzz').length, 0);
  env.stop();
});
test('notes survive a reload from the cache and arrive from the server', async () => {
  const env = await boot({ data: { items: [irow()], log: [], settings: [],
    item_notes: [{ id: 'n1', item_id: 'thing', text: 'from server', at: '2026-11-20 10:00:00+00' }] } });
  assert.equal(S(env).notes[0].text, 'from server'); assert.equal(S(env).notes[0].at, '2026-11-20T10:00:00.000Z');
  const env2 = makeEnv({ storage: { 'tsp.cache.v2': env.ls.get('tsp.cache.v2') } });
  env2.Store.init();
  assert.equal(S(env2).notes[0].text, 'from server');
  env.stop(); env2.stop();
});

/* ---------- book out + home list ---------- */
const BO = '2026-11-27T11:30:00+08:00', BI = '2026-11-29T20:30:00+08:00';
const ms = (iso) => Date.parse(iso);
test('trip is null without a book out; setBookout/setBookin write the settings row and keep the title', async () => {
  const env = await held([irow()]);
  assert.equal(env.Store.sel.trip(env.Store.getState(), NOW), null);
  assert.equal(env.Store.setBookout('garbage').ok, false);
  assert.equal(env.Store.setBookout(BO).ok, true);
  assert.equal(env.Store.setBookin(BI).ok, true);
  assert.equal(lastOp(env, 'settings').op, 'upsert');
  assert.deepEqual(lastOp(env, 'settings').row, { id: 'main', title: 'Tekong Stock Pile', bookout_at: '2026-11-27T03:30:00.000Z', bookin_at: '2026-11-29T12:30:00.000Z' });
  assert.equal(S(env).log.length, 0);
  assert.equal(env.Store.setBookin('2026-11-26T00:00:00Z').ok, false);   // before the book out
  env.Store.setTitle('New title');
  assert.equal(lastOp(env, 'settings').row.bookout_at, '2026-11-27T03:30:00.000Z');   // title edit does not drop the trip
  assert.equal(lastOp(env, 'settings').row.title, 'New title');
  env.stop();
});
test('trip phases, msLeft, key and label', async () => {
  const env = await held([irow()]);
  env.Store.setBookout(BO); env.Store.setBookin(BI);
  const st = env.Store.getState(), sel = env.Store.sel;
  let t = sel.trip(st, new Date(ms(BO) - 5 * 3600000 - 60000));
  assert.equal(t.phase, 'upcoming'); assert.equal(t.msLeft, 5 * 3600000 + 60000); assert.equal(t.key, '2026-11-27'); assert.equal(t.label, 'Fri 27 Nov · 11:30');
  t = sel.trip(st, new Date(ms(BO)));
  assert.equal(t.phase, 'out'); assert.equal(t.msLeft, ms(BI) - ms(BO));
  t = sel.trip(st, new Date(ms(BI) - 1));
  assert.equal(t.phase, 'out');
  t = sel.trip(st, new Date(ms(BI)));
  assert.equal(t.phase, 'back'); assert.equal(t.msLeft, 0);
  env.Store.setBookin(null);
  t = sel.trip(env.Store.getState(), new Date(ms(BO) + 99 * 3600000));
  assert.equal(t.phase, 'out'); assert.equal(t.msLeft, null);
  env.stop();
});
const homeEnv = async () => {
  const env = await held([
    irow({ id: 'soap', name: 'Soap', levels: [10], sort_order: 1 }),
    irow({ id: 'ok', name: 'Fine', levels: [90], sort_order: 2 }),
    irow({ id: 'tee', name: 'Tee', category: 'Clothing', kind: 'count', levels: [], qty: 5, low_at: 0, used: 3, sort_order: 3 }),
    irow({ id: 'sock', name: 'Socks', category: 'Clothing', kind: 'count', levels: [], qty: null, low_at: 0, used: 0, sort_order: 4 })]);
  env.Store.setBookout(BO);
  return env;
};
test('homeList: auto buy and bring back rows, hints, none without a trip', async () => {
  const env = await homeEnv(), sel = env.Store.sel;
  const hl = sel.homeList(env.Store.getState(), NOW);
  assert.equal(hl.key, '2026-11-27');
  assert.deepEqual(plain(hl.buy.map((r) => [r.id, r.text, r.hint, r.done])), [['auto-sock-2026-11-27', 'Socks', 'Not counted', false], ['auto-soap-2026-11-27', 'Soap', '10%', false]]);
  assert.deepEqual(plain(hl.bringBack.map((r) => [r.text, r.hint])), [['Tee', '3 to wash']]);
  assert.equal(hl.total, 3); assert.equal(hl.doneCount, 0); assert.deepEqual(plain(hl.own), []);
  env.Store.endTrip();
  const none = sel.homeList(env.Store.getState(), NOW);
  assert.equal(none.total, 0); assert.equal(none.key, null);
  env.stop();
});
test('toggleHome on an auto row stores it, on a manual row flips it; done state comes from stored rows', async () => {
  const env = await homeEnv(), sel = env.Store.sel;
  assert.equal(env.Store.toggleHome('auto-soap-2026-11-27', 'soap').ok, true);
  let q = env.queue().filter((o) => o.table === 'home_list');
  assert.deepEqual(q[0].row, { ...q[0].row, id: 'auto-soap-2026-11-27', trip_key: '2026-11-27', item_id: 'soap', text: 'Soap', done: true });
  assert.equal(sel.homeList(env.Store.getState(), NOW).buy.find((r) => r.itemId === 'soap').done, true);
  env.Store.toggleHome('auto-soap-2026-11-27');
  assert.equal(sel.homeList(env.Store.getState(), NOW).buy.find((r) => r.itemId === 'soap').done, false);
  const a = env.Store.addHome('  pay the bill ');
  assert.equal(a.ok, true); assert.match(a.id, /^m-/);
  assert.equal(sel.homeList(env.Store.getState(), NOW).own[0].text, 'pay the bill');
  env.Store.toggleHome(a.id);
  assert.equal(sel.homeList(env.Store.getState(), NOW).own[0].done, true);
  assert.equal(sel.homeList(env.Store.getState(), NOW).doneCount, 1);
  assert.equal(env.Store.toggleHome('nope').ok, false);
  const d = env.Store.deleteHome(a.id);
  assert.equal(d.ok, true); assert.equal(sel.homeList(env.Store.getState(), NOW).own.length, 0);
  assert.equal(d.undo().ok, true); assert.equal(sel.homeList(env.Store.getState(), NOW).own.length, 1);
  env.stop();
});
test('home list rows belong to their trip: a new book-out date starts fresh', async () => {
  const env = await homeEnv(), sel = env.Store.sel;
  env.Store.toggleHome('auto-soap-2026-11-27'); env.Store.addHome('old thing');
  env.Store.setBookout('2026-12-04T11:30:00+08:00');
  const hl = sel.homeList(env.Store.getState(), NOW);
  assert.equal(hl.key, '2026-12-04'); assert.equal(hl.buy[0].done, false); assert.equal(hl.own.length, 0);
  env.stop();
});
test('addHome without a trip fails; validates text', async () => {
  const env = await held([irow()]);
  assert.deepEqual(plain(env.Store.addHome('x')), { ok: false, message: 'Set your book-out date first' });
  env.Store.setBookout(BO);
  assert.equal(env.Store.addHome('   ').ok, false);
  assert.equal(env.Store.addHome('x'.repeat(201)).ok, false);
  env.stop();
});
test('endTrip clears both dates but keeps the rows', async () => {
  const env = await homeEnv();
  env.Store.setBookin(BI); env.Store.addHome('keep');
  assert.equal(env.Store.endTrip().ok, true);
  assert.equal(S(env).bookoutAt, null); assert.equal(S(env).bookinAt, null);
  assert.equal(S(env).homeList.length, 1);
  const row = lastOp(env, 'settings').row;
  assert.equal(row.bookout_at, null); assert.equal(row.bookin_at, null);
  env.stop();
});
test('trip comes from the settings row and is cached', async () => {
  const env = await boot({ data: { items: [irow()], log: [], settings: [{ id: 'main', title: 'T', bookout_at: '2026-11-27 03:30:00+00', bookin_at: null }] } });
  assert.equal(S(env).bookoutAt, '2026-11-27T03:30:00.000Z'); assert.equal(S(env).bookinAt, null);
  assert.equal(JSON.parse(env.ls.get('tsp.cache.v2')).bookoutAt, '2026-11-27T03:30:00.000Z');
  env.stop();
});
test('cache written before notes/book out existed loads with defaults', () => {
  const cache = { items: [irow({ id: 'a', name: 'A' })].map((r) => ({ id: r.id, name: r.name })), log: [], title: 'Old', savedAt: 1 };
  const env = makeEnv({ storage: { 'tsp.cache.v2': JSON.stringify(cache) } });
  env.Store.init();
  const st = S(env);
  assert.equal(st.ready, true); assert.deepEqual(st.notes, []); assert.deepEqual(st.homeList, []);
  assert.equal(st.bookoutAt, null); assert.equal(st.bookinAt, null);
  assert.equal(env.Store.sel.noteCount(st, 'a'), 0);
  assert.equal(env.Store.sel.trip(st, NOW), null);
  env.stop();
});
test('a missing notes table does not break loading', async () => {
  const env = makeEnv({ data: { items: [irow()], log: [], settings: [] } });
  env.readMode = (q) => (q.table === 'item_notes' || q.table === 'home_list' ? 404 : 'ok');
  env.Store.init(); await settle();
  assert.equal(S(env).ready, true); assert.equal(S(env).loadError, null); assert.equal(S(env).items.length, 1);
  env.stop();
});


/* ---------- remove (not used) ---------- */
test('removeStock levels: removes chosen packs, keeps used, logs kind remove', async () => {
  const env = await held([irow({ name: 'Sebamed', levels: [100, 40, 100, 70], used: 3, unit: 'bottles' })]);
  const r = env.Store.removeStock('thing', { indexes: [0, 2] });
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  const { item: it, log } = oneEach(env);
  assert.deepEqual(it.levels, [40, 70]); assert.equal(it.used, 3);
  logIs(log, 'Sebamed: removed 2 bottles (took home)', 'remove', 2);
  env.stop();
});
test('removeStock count: reason, singular unit, used unchanged', async () => {
  const env = await held([irow({ kind: 'count', levels: [], qty: 5, used: 1, unit: 'packs' })]);
  assert.equal(env.Store.removeStock('thing', { qty: 1, reason: 'expired' }).ok, true);
  const { item: it, log } = oneEach(env);
  assert.equal(it.qty, 4); assert.equal(it.used, 1);
  logIs(log, 'Thing: removed 1 pack (expired)', 'remove', 1);
  env.stop();
});
test('removeStock rejects bad input and writes nothing', async () => {
  const env = await held([irow({ levels: [100, 50] }), irow({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 2, sort_order: 2 }),
    irow({ id: 'z', name: 'Z', kind: 'count', levels: [], qty: null, sort_order: 3 })]);
  const R = (id, spec) => plain(env.Store.removeStock(id, spec));
  assert.equal(R('thing', { indexes: [] }).ok, false);
  assert.equal(R('thing', { indexes: [5] }).ok, false);
  assert.equal(R('thing', { indexes: [0, 0] }).ok, false);
  assert.equal(R('thing', { indexes: [-1] }).ok, false);
  assert.equal(R('thing', { indexes: [0], reason: 'sold' }).ok, false);
  assert.equal(R('c', { qty: 3 }).ok, false);
  assert.equal(R('c', { qty: 0 }).ok, false);
  assert.equal(R('c', { qty: 1.5 }).ok, false);
  assert.deepEqual(R('z', { qty: 1 }), { ok: false, message: 'Nothing to remove' });
  assert.equal(R('nope', { qty: 1 }).ok, false);
  assert.equal(env.queue().length, 0);
  env.stop();
});
test('removeStock undo restores the item and drops the log row', async () => {
  const env = await held([irow({ levels: [100, 40, 70] })]);
  const r = env.Store.removeStock('thing', { indexes: [1], reason: 'gave away' });
  assert.deepEqual(item(env).levels, [100, 70]);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 40, 70]); assert.equal(S(env).log.length, 0);
  env.stop();
});
test('classify remove; today/history/frequent ignore it', async () => {
  const sel = makeEnv().Store.sel;
  assert.deepEqual(plain(sel.classify({ kind: 'remove', amount: 2, text: 'Sebamed: removed 2 bottles (took home)' })), { type: 'remove', units: 2, onHandDelta: null, pct: null });
  const env = await boot({ data: { settings: [], items: [irow({ levels: [100] })], log: [
    { id: '1', item_id: 'thing', item_name: 'Thing', text: 'Thing: removed 2 (took home)', kind: 'remove', amount: 2, at: '2026-11-15T01:00:00.000Z' }] } });
  const st = env.Store.getState(), now = new Date('2026-11-15T10:00:00Z');
  assert.equal(env.Store.sel.today(st, now).used.length, 0); assert.equal(env.Store.sel.today(st, now).restocked.length, 0);
  assert.equal(env.Store.sel.history(st, 'used', 30, now).length, 0); assert.equal(env.Store.sel.history(st, 'restock', 30, now).length, 0);
  assert.equal(env.Store.sel.recentFor(st, 'thing').length, 1);
  env.stop();
});
