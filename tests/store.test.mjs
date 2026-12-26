import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, '../app/js/store.js'), 'utf8');
const PACK_SRC = fs.readFileSync(path.join(here, '../app/js/packlist.js'), 'utf8');
const FIX = (n) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', n + '.json'), 'utf8'));
const plain = (x) => JSON.parse(JSON.stringify(x));
const NOW = new Date('2026-11-15T15:00:00+08:00');
const KEY = 'bmtpack.state.v1';

/* ---------- fake browser (no network objects at all: the store must not need any) ---------- */
function makeEnv(o = {}) {
  const env = { ls: new Map(Object.entries(o.storage || {})), storageThrows: !!o.storageThrows, uuid: 0 };
  const localStorage = {
    getItem: (k) => { if (env.storageThrows) throw new Error('denied'); return env.ls.has(k) ? env.ls.get(k) : null; },
    setItem: (k, v) => { if (env.storageThrows) throw new Error('quota'); env.ls.set(k, String(v)); },
    removeItem: (k) => { env.ls.delete(k); }
  };
  const window = { crypto: { randomUUID: () => '00000000-0000-4000-8000-' + String(++env.uuid).padStart(12, '0') } };
  const ctx = vm.createContext({ window, localStorage, setTimeout, clearTimeout, queueMicrotask, console });
  vm.runInContext(PACK_SRC, ctx);
  vm.runInContext(SRC, ctx);
  env.Store = window.Store; env.win = window;
  env.saved = () => JSON.parse(env.ls.get(KEY));
  return env;
}
const settle = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 2)); };
// Boot with a saved state (fields are merged over an empty one).
function boot(state) {
  const env = makeEnv(state ? { storage: { [KEY]: JSON.stringify(state) } } : {});
  env.Store.init();
  return env;
}
const mk = (o = {}) => ({ id: 'thing', name: 'Thing', category: 'Toiletries', kind: 'levels', levels: [100], qty: null, used: 0, unit: '',
  lowAt: 25, note: '', order: 1, refillable: false, updatedAt: '2026-11-01T00:00:00.000Z', ...o });
const withItems = (items, extra = {}) => boot({ items, ...extra });
const S = (env) => plain(env.Store.getState());
const item = (env, id = 'thing') => S(env).items.find((i) => i.id === id);
const lastLog = (env) => S(env).log[0];
function logIs(e, text, kind, amount) { assert.equal(e.text, text); assert.equal(e.kind, kind); assert.equal(e.amount, amount); }

/* ---------- lifecycle ---------- */
test('first launch: ready at once, empty kit, default title/profile, all packing todo', () => {
  const env = makeEnv();
  env.Store.init();
  const st = S(env);
  assert.equal(st.ready, true); assert.equal(st.booting, false); assert.equal(st.netErr, false); assert.equal(st.loadError, null);
  assert.equal(st.title, 'BMT Packing Buddy');
  assert.deepEqual(st.items, []); assert.deepEqual(st.log, []); assert.deepEqual(st.packing, []);
  assert.deepEqual(st.profile, { enlistDate: null, reminderOn: true, reminderTime: '22:00', onboarded: false, mode: null, tutorialDone: false, enlistNudgeDismissed: false });
  const p = env.Store.sel.packing(env.Store.getState());
  assert.deepEqual(plain(p.groups.map((g) => g.key)), ['must', 'recommend', 'nice']);
  const total = env.win.PACKLIST.items.length;
  assert.deepEqual(plain(p.counts), { total, packed: 0, buy: 0, todo: total });
  assert.equal(p.toMove, 0);
  assert.ok(p.groups.every((g) => g.items.every((i) => i.status === 'todo' && i.moved === false)));
  const nric = p.groups[0].items.find((i) => i.id === 'nric');
  assert.deepEqual(plain(nric), { id: 'nric', name: 'NRIC', qty: '1', tip: nric.tip, group: 'must', status: 'todo', moved: false, hasStock: false, custom: null });
  assert.equal(env.Store.syncNow, undefined);
});
test('no network, timers or listeners are needed: store loads with only localStorage', () => {
  const env = makeEnv();   // the fake window has no supabase, no addEventListener, no navigator, no document
  assert.doesNotThrow(() => env.Store.init());
  env.Store.init();   // second call is a no-op
  assert.equal(S(env).ready, true);
});
test('every action saves to localStorage immediately and a reload restores it', () => {
  const env = withItems([mk()]);
  env.Store.useOne('thing');
  const saved = env.saved();
  assert.deepEqual(saved.items[0].levels, []); assert.equal(saved.log.length, 1);
  const again = makeEnv({ storage: { [KEY]: env.ls.get(KEY) } });
  again.Store.init();
  assert.equal(item(again).used, 1); assert.equal(S(again).log.length, 1);
  assert.equal([...env.ls.keys()].join(), KEY, 'only the new key is used');
});
test('old tsp.* keys are ignored (no migration)', () => {
  const env = makeEnv({ storage: { 'tsp.cache.v2': JSON.stringify({ items: [mk()] }), 'tsp.cache.v1': JSON.stringify({ items: [mk()] }) } });
  env.Store.init();
  assert.deepEqual(S(env).items, []);
});
test('corrupt storage falls back to an empty kit; works in memory when storage throws', () => {
  const bad = makeEnv({ storage: { [KEY]: '{nope' } });
  bad.Store.init();
  assert.equal(S(bad).ready, true); assert.deepEqual(S(bad).items, []);
  const env = makeEnv({ storageThrows: true });
  env.Store.init();
  assert.equal(env.Store.addItem({ name: 'Soap', kind: 'levels', category: 'Toiletries', count: 1 }).ok, true);
  assert.equal(S(env).items.length, 1);
  assert.ok(S(env).lastError);
});
test('subscribe coalesces notifications and unsubscribes', async () => {
  const env = withItems([mk({ levels: [100, 50] })]);
  await settle();
  let n = 0;
  const off = env.Store.subscribe(() => { n++; });
  env.Store.useOne('thing'); env.Store.addOne('thing');
  await settle();
  assert.equal(n, 1);
  off(); env.Store.addOne('thing'); await settle();
  assert.equal(n, 1);
});

/* ---------- stock actions ---------- */
test('useOne levels takes the lowest bottle and logs #k', () => {
  const env = withItems([mk({ levels: [100, 40, 80] })]);
  const r = env.Store.useOne('thing');
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  assert.deepEqual(item(env).levels, [100, 80]); assert.equal(item(env).used, 1);
  assert.ok(item(env).updatedAt > '2026-11-01');
  logIs(lastLog(env), 'Thing #2 finished (was 40%)', 'used', 1);
  assert.equal(lastLog(env).itemId, 'thing'); assert.equal(lastLog(env).itemName, 'Thing'); assert.match(lastLog(env).id, /^[0-9a-f-]{36}$/);
});
test('useOne levels with a single container has no #k', () => {
  const env = withItems([mk({ levels: [55] })]);
  env.Store.useOne('thing');
  logIs(lastLog(env), 'Thing finished (was 55%)', 'used', 1);
});
test('useOne count', () => {
  const env = withItems([mk({ kind: 'count', levels: [], qty: 3, unit: 'packs' })]);
  env.Store.useOne('thing');
  assert.equal(item(env).qty, 2); assert.equal(item(env).used, 1);
  logIs(lastLog(env), 'Thing used 1 · on hand 3 → 2 packs', 'used', 1);
});
test('useOne failure messages write nothing', () => {
  const env = withItems([mk({ id: 'a', name: 'A', levels: [] }), mk({ id: 'b', name: 'B', kind: 'count', levels: [], qty: null }),
    mk({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 0 })]);
  assert.deepEqual(plain(env.Store.useOne('a')), { ok: false, message: 'No A left' });
  assert.deepEqual(plain(env.Store.useOne('b')), { ok: false, message: 'Set a count for B first' });
  assert.deepEqual(plain(env.Store.useOne('c')), { ok: false, message: 'No C left' });
  assert.deepEqual(plain(env.Store.useOne('zz')), { ok: false, message: 'Item not found' });
  assert.equal(S(env).log.length, 0);
});
test('addOne levels and count', () => {
  const env = withItems([mk(), mk({ id: 'k', name: 'K', kind: 'count', levels: [], qty: null, unit: 'pcs', order: 2 })]);
  env.Store.addOne('thing');
  assert.deepEqual(item(env).levels, [100, 100]); logIs(lastLog(env), 'Thing new container added (100%)', 'restock', 1);
  env.Store.addOne('k');
  assert.equal(item(env, 'k').qty, 1);
  logIs(lastLog(env), 'K on hand 0 → 1 pcs', 'restock', 1);
});
test('setLevel: rounds to 5, clamps, unchanged is a no-op', () => {
  const env = withItems([mk({ levels: [100, 60] })]);
  assert.deepEqual(plain(env.Store.setLevel('thing', 1, 60)), { ok: true });
  assert.equal(S(env).log.length, 0);
  env.Store.setLevel('thing', 1, 47);
  assert.deepEqual(item(env).levels, [100, 45]); logIs(lastLog(env), 'Thing #2 60% → 45%', 'adjust', null);
  env.Store.setLevel('thing', 0, 250);
  assert.equal(item(env).levels[0], 100);
});
test('setLevel to 0 on a non-refillable item finishes the container (with undo)', () => {
  const env = withItems([mk({ levels: [100, 30] })]);
  const r = env.Store.setLevel('thing', 1, 0);
  assert.equal(typeof r.undo, 'function');
  assert.deepEqual(item(env).levels, [100]); assert.equal(item(env).used, 1);
  logIs(lastLog(env), 'Thing #2 finished (was 30%)', 'used', 1);
});
test('setLevel on a refillable item: to 0 stays, refill counts as restock', () => {
  const env = withItems([mk({ levels: [50], refillable: true })]);
  env.Store.setLevel('thing', 0, 0);
  assert.deepEqual(item(env).levels, [0]); assert.equal(item(env).used, 0); logIs(lastLog(env), 'Thing 50% → 0%', 'adjust', null);
  env.Store.setLevel('thing', 0, 100);
  logIs(lastLog(env), 'Thing 0% → 100%', 'restock', 1);
});
test('finishContainer removes any container', () => {
  const env = withItems([mk({ levels: [90, 20, 70] })]);
  const r = env.Store.finishContainer('thing', 0);
  assert.equal(typeof r.undo, 'function');
  assert.deepEqual(item(env).levels, [20, 70]); assert.equal(item(env).used, 1);
  logIs(lastLog(env), 'Thing #1 finished (was 90%)', 'used', 1);
});
test('adjustQty / adjustUsed / setCount', () => {
  const env = withItems([mk({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 5, unit: 'sets', used: 2 }),
    mk({ id: 'l', name: 'L', order: 2, used: 1 }),
    mk({ id: 'w', name: 'W', category: 'Clothing', kind: 'count', levels: [], qty: 1, used: 3, order: 3 })]);
  env.Store.adjustQty('c', -1);
  logIs(lastLog(env), 'C on hand 5 → 4 sets', 'adjust', null); assert.equal(item(env, 'c').qty, 4);
  env.Store.adjustQty('c', -10);
  logIs(lastLog(env), 'C on hand 4 → 0 sets', 'adjust', null);
  env.Store.adjustUsed('l', 2);
  logIs(lastLog(env), 'L finished 1 → 3', 'adjust', null);
  env.Store.adjustUsed('c', -1);
  logIs(lastLog(env), 'C used 2 → 1', 'adjust', null);
  env.Store.adjustUsed('w', -1);
  logIs(lastLog(env), 'W worn 3 → 2', 'adjust', null);
  env.Store.setCount('c', 7);
  logIs(lastLog(env), 'C clean count set to 7 sets', 'adjust', null); assert.equal(item(env, 'c').qty, 7);
  assert.equal(env.Store.setCount('c', -1).ok, false);
});
test('markWashed', () => {
  const env = withItems([mk({ id: 'u', name: 'Underwear', category: 'Clothing', kind: 'count', levels: [], qty: 10, used: 2 }),
    mk({ id: 'z', name: 'Z', category: 'Clothing', kind: 'count', levels: [], qty: 1, used: 0, order: 2 })]);
  assert.equal(env.Store.markWashed('z').ok, false);
  env.Store.markWashed('u');
  assert.equal(item(env, 'u').qty, 12); assert.equal(item(env, 'u').used, 0);
  logIs(lastLog(env), 'Underwear: 2 washed, 12 clean now', 'wash', 2);
});
test('setRefillable', () => {
  const env = withItems([mk()]);
  assert.deepEqual(plain(env.Store.setRefillable('thing', false)), { ok: true });
  assert.equal(S(env).log.length, 0);
  env.Store.setRefillable('thing', true);
  assert.equal(item(env).refillable, true); logIs(lastLog(env), 'Thing refillable on', 'edit', null);
});
test('editItem joins parts, ignores unchanged fields, no-op writes nothing', () => {
  const env = withItems([mk({ unit: 'tubes', note: '' })]);
  assert.deepEqual(plain(env.Store.editItem('thing', { name: 'Thing', unit: 'tubes' })), { ok: true });
  assert.equal(S(env).log.length, 0);
  env.Store.editItem('thing', { name: 'Gel', category: 'Skincare', unit: '', lowAt: 40, note: 'hi' });
  const it = item(env);
  assert.equal(it.name, 'Gel'); assert.equal(it.category, 'Skincare'); assert.equal(it.unit, ''); assert.equal(it.lowAt, 40); assert.equal(it.note, 'hi');
  logIs(lastLog(env), 'Renamed Thing → Gel; Gel moved to Skincare; Gel unit set to none; Gel low mark 25 → 40; Gel note edited', 'edit', null);
  assert.equal(lastLog(env).itemName, 'Gel');
  assert.equal(env.Store.editItem('thing', { lowAt: -1 }).ok, false);
});
test('addItem levels / count / null count, slug clash, order', () => {
  const env = withItems([mk({ order: 7 })]);
  const a = env.Store.addItem({ name: '  Thing  ', kind: 'levels', category: 'Food', unit: '', count: 3 });
  assert.deepEqual(plain(a), { ok: true, id: 'thing-2' });
  let it = item(env, 'thing-2');
  assert.deepEqual(it.levels, [100, 100, 100]); assert.equal(it.qty, null); assert.equal(it.lowAt, 25); assert.equal(it.order, 8);
  assert.equal(it.refillable, false); assert.equal(it.used, 0); assert.equal(it.note, '');
  logIs(lastLog(env), 'Added Thing', 'add', 3);
  const b = env.Store.addItem({ name: 'Thing', kind: 'count', category: 'Supplies', unit: 'pcs', count: null });
  assert.equal(b.id, 'thing-3');
  it = item(env, 'thing-3');
  assert.equal(it.qty, null); assert.deepEqual(it.levels, []); assert.equal(it.lowAt, 0);
  logIs(lastLog(env), 'Added Thing', 'add', null);
  const c = env.Store.addItem({ name: 'Q', kind: 'count', category: 'Supplies', unit: '', count: 12 });
  assert.equal(item(env, c.id).qty, 12);
  assert.equal(env.Store.addItem({ name: '   ', kind: 'levels' }).ok, false);
});
test('deleteItem removes the item, its notes, and logs it', () => {
  const env = withItems([mk(), mk({ id: 'other', name: 'Other', order: 2 })]);
  env.Store.addNote('thing', 'a'); env.Store.addNote('thing', 'b'); env.Store.addNote('other', 'c');
  assert.equal(env.Store.deleteItem('thing').ok, true);
  assert.equal(item(env), undefined);
  assert.equal(S(env).notes.length, 1); assert.equal(S(env).notes[0].itemId, 'other');
  logIs(lastLog(env), 'Deleted Thing', 'delete', null);
  assert.equal(env.Store.deleteItem('thing').ok, false);
});
test('setTitle', () => {
  const env = withItems([mk()]);
  assert.equal(env.Store.setTitle('   ').ok, false);
  assert.equal(env.Store.setTitle('x'.repeat(41)).ok, false);
  assert.equal(env.Store.setTitle('  My pile ').ok, true);
  assert.equal(S(env).title, 'My pile'); assert.equal(env.saved().title, 'My pile');
});

/* ---------- undo ---------- */
test('undo restores the previous item, removes the log row, saves, and works once', () => {
  const env = withItems([mk({ levels: [100, 40] })]);
  const r = env.Store.useOne('thing');
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 40]); assert.equal(item(env).used, 0);
  assert.equal(S(env).log.length, 0);
  assert.deepEqual(env.saved().items[0].levels, [100, 40]); assert.equal(env.saved().log.length, 0);
  assert.equal(r.undo().ok, false);
});
test('undo refuses after a later change; works for addOne', () => {
  const env = withItems([mk({ levels: [100, 40, 70] })]);
  const a = env.Store.useOne('thing');
  env.Store.useOne('thing');
  assert.equal(a.undo().ok, false);
  assert.equal(S(env).log.length, 2);
  const env2 = withItems([mk()]);
  const b = env2.Store.addOne('thing');
  assert.equal(b.undo().ok, true);
  assert.deepEqual(item(env2).levels, [100]); assert.equal(S(env2).log.length, 0);
});

/* ---------- useSome ---------- */
test('useSome takes 10% off one pack: log text, kind, amount null, used unchanged', () => {
  const env = withItems([mk({ levels: [100, 60] })]);
  const r = env.Store.useSome('thing', 1);
  assert.equal(r.ok, true); assert.equal(r.finished, false); assert.equal(r.from, 60); assert.equal(r.to, 50);
  assert.deepEqual(item(env).levels, [100, 50]); assert.equal(item(env).used, 0);
  logIs(lastLog(env), 'Thing #2 used 10% · 60% → 50%', 'used', null);
});
test('useSome on a single pack has no #k and honours a custom step', () => {
  const env = withItems([mk({ levels: [80] })]);
  env.Store.useSome('thing', 0, 25);
  assert.deepEqual(item(env).levels, [55]);
  logIs(lastLog(env), 'Thing used 25% · 80% → 55%', 'used', null);
});
test('useSome 10% -> 0% on a non-refillable pack finishes it', () => {
  const env = withItems([mk({ levels: [100, 10] })]);
  const r = env.Store.useSome('thing', 1);
  assert.equal(r.finished, true);
  assert.deepEqual(item(env).levels, [100]); assert.equal(item(env).used, 1);
  logIs(lastLog(env), 'Thing #2 finished (was 10%)', 'used', 1);
});
test('useSome 10% -> 0% on a refillable pack keeps the empty pack', () => {
  const env = withItems([mk({ levels: [10], refillable: true })]);
  const r = env.Store.useSome('thing', 0);
  assert.equal(r.finished, false);
  assert.deepEqual(item(env).levels, [0]); assert.equal(item(env).used, 0);
});
test('useSome rejects an empty pack, a bad index and count items, writing nothing', () => {
  const env = withItems([mk({ levels: [0, 50] }), mk({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 2, order: 2 })]);
  assert.equal(env.Store.useSome('thing', 0).ok, false);
  assert.equal(env.Store.useSome('thing', 5).ok, false);
  assert.equal(env.Store.useSome('thing', 1.5).ok, false);
  assert.equal(env.Store.useSome('thing', 1, -3).ok, false);
  assert.equal(env.Store.useSome('c', 0).ok, false);
  assert.equal(S(env).log.length, 0);
});
test('useSome undo restores the pack and drops the log row', () => {
  const env = withItems([mk({ levels: [100, 60] })]);
  const r = env.Store.useSome('thing', 1);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 60]); assert.equal(S(env).log.length, 0);
  const f = withItems([mk({ levels: [10] })]);
  const r2 = f.Store.useSome('thing', 0);
  assert.equal(r2.undo().ok, true);
  assert.deepEqual(item(f).levels, [10]); assert.equal(item(f).used, 0);
});

/* ---------- removeStock ---------- */
test('removeStock levels: removes chosen packs, keeps used, logs kind remove', () => {
  const env = withItems([mk({ name: 'Sebamed', levels: [100, 40, 100, 70], used: 3, unit: 'bottles' })]);
  const r = env.Store.removeStock('thing', { indexes: [0, 2] });
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  assert.deepEqual(item(env).levels, [40, 70]); assert.equal(item(env).used, 3);
  logIs(lastLog(env), 'Sebamed: removed 2 bottles (took home)', 'remove', 2);
});
test('removeStock count: reason, singular unit, used unchanged', () => {
  const env = withItems([mk({ kind: 'count', levels: [], qty: 5, used: 1, unit: 'packs' })]);
  assert.equal(env.Store.removeStock('thing', { qty: 1, reason: 'expired' }).ok, true);
  assert.equal(item(env).qty, 4); assert.equal(item(env).used, 1);
  logIs(lastLog(env), 'Thing: removed 1 pack (expired)', 'remove', 1);
});
test('removeStock rejects bad input and writes nothing', () => {
  const env = withItems([mk({ levels: [100, 50] }), mk({ id: 'c', name: 'C', kind: 'count', levels: [], qty: 2, order: 2 }),
    mk({ id: 'z', name: 'Z', kind: 'count', levels: [], qty: null, order: 3 })]);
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
  assert.equal(S(env).log.length, 0);
});
test('removeStock undo restores the item and drops the log row', () => {
  const env = withItems([mk({ levels: [100, 40, 70] })]);
  const r = env.Store.removeStock('thing', { indexes: [1], reason: 'gave away' });
  assert.deepEqual(item(env).levels, [100, 70]);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(item(env).levels, [100, 40, 70]); assert.equal(S(env).log.length, 0);
});

/* ---------- fixtures + selectors ---------- */
function real() {
  const env = boot(FIX('state'));
  const st = env.Store.getState();
  return { env, st, byName: (n) => st.items.find((i) => i.name === n), sel: env.Store.sel };
}
const norm = (s) => s.toLowerCase().replace(/[\s()]/g, '');
function dayEntries(h, label) { const d = h.find((x) => x.label === label); assert.ok(d, 'day ' + label + ' present'); return d.entries; }
function has(entries, name, units) {
  const e = entries.find((x) => norm(x.name) === norm(name));
  assert.ok(e, 'entry ' + name + ' in ' + entries.map((x) => x.name + ' ' + x.units).join(', '));
  if (units !== undefined) assert.equal(e.units, units, name);
  return e;
}
test('fixtures load from the saved state', () => {
  const { st } = real();
  assert.equal(st.ready, true); assert.equal(st.items.length, FIX('state').items.length); assert.equal(st.log.length, FIX('state').log.length);
  const m = st.items.find((i) => i.id === 'choco-milk');
  assert.equal(m.lowAt, 5); assert.equal(m.order, 6); assert.equal(m.updatedAt, '2026-11-13T01:56:06.556Z'); assert.equal(m.refillable, false);
  assert.equal(st.log[0].itemId, 'pocket-tissue'); assert.equal(st.log[0].kind, null);
});
test('unitWord / amountText / iconKey / status on fixture items', () => {
  const { byName, sel } = real();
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
});
test('history(restock) on fixtures by Singapore day', () => {
  const { st, sel } = real();
  const h = sel.history(st, 'restock', 30, NOW);
  const nov10 = dayEntries(h, 'Tue 10 Nov');
  has(nov10, 'Lakeside Wet Wipes', 3); has(nov10, 'Choco Milk', 12); has(nov10, 'Duct Tape', 6);
  assert.equal(has(nov10, 'Duct Tape').isNew, true); assert.equal(has(nov10, 'Field Cap').isNew, true);
  assert.equal(has(nov10, 'Choco Milk').unitText, 'Bottles');
  const nov14 = dayEntries(h, 'Sat 14 Nov');
  has(nov14, 'Pocket Tissue', 2); has(nov14, 'Minty Toothpaste', 1);
  assert.equal(h[0].key > h[h.length - 1].key, true, 'newest day first');
  assert.equal(h.some((d) => d.key < '2026-10-16'), false, 'rows older than 30 days are left out');
});
test('history(used) on fixtures', () => {
  const { st, sel } = real();
  const h = sel.history(st, 'used', 30, NOW);
  has(dayEntries(h, 'Fri 13 Nov'), 'Choco Milk', 3);
  const nov14 = dayEntries(h, 'Sat 14 Nov');
  has(nov14, 'Grey Socks', 3); has(nov14, 'Lakeside Wet Wipes', 2); has(nov14, 'Pocket Tissue', 1);
  const nov12 = dayEntries(h, 'Thu 12 Nov');
  has(nov12, 'Choco Milk', 1); has(nov12, 'Minty Toothpaste', 1); has(nov12, 'Cooling Gel', 1);
});
test('today, categories, frequent, search, recentFor, dayKey/dayLabel, classify', () => {
  const { st, sel } = real();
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
  assert.deepEqual(plain(sel.search(st, 'wipes').map((i) => i.name)), ['Lakeside Wet Wipes']);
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
});
test('classify pct and remove; today/history ignore remove', () => {
  const env = withItems([mk()], { log: [{ id: '1', itemId: 'thing', itemName: 'Thing', text: 'Thing: removed 2 (took home)', kind: 'remove', amount: 2, at: '2026-11-15T01:00:00.000Z' }] });
  const sel = env.Store.sel, st = env.Store.getState(), now = new Date('2026-11-15T10:00:00Z');
  assert.deepEqual(plain(sel.classify({ kind: 'remove', amount: 2, text: 'Sebamed: removed 2 bottles (took home)' })), { type: 'remove', units: 2, onHandDelta: null, pct: null });
  assert.deepEqual(plain(sel.classify({ kind: 'used', amount: null, text: 'A used 10% · 90% → 80%' })), { type: 'used', units: 0, onHandDelta: null, pct: 10 });
  assert.deepEqual(plain(sel.classify({ kind: null, text: 'A finished (was 30%)' })), { type: 'used', units: 1, onHandDelta: null, pct: 30 });
  assert.equal(sel.today(st, now).used.length, 0); assert.equal(sel.today(st, now).restocked.length, 0);
  assert.equal(sel.history(st, 'used', 30, now).length, 0); assert.equal(sel.history(st, 'restock', 30, now).length, 0);
  assert.equal(sel.recentFor(st, 'thing').length, 1);
});
test('today and history sum pct per item per day and build unitText', () => {
  const at = (h, m) => new Date(Date.UTC(2026, 10, 15, h, m)).toISOString();
  const L = (id, it, text, kind, amount, t) => ({ id, itemId: it, itemName: it, text, kind, amount, at: t });
  const env = withItems([mk({ id: 'A', name: 'A', unit: 'packs', levels: [60], order: 1 }), mk({ id: 'B', name: 'B', levels: [50], order: 2 }),
    mk({ id: 'C', name: 'C', kind: 'count', levels: [], qty: 2, unit: 'pcs', order: 3 })], { log: [
    L('1', 'A', 'A used 10% · 100% → 90%', 'used', null, at(1, 0)), L('2', 'A', 'A used 10% · 90% → 80%', 'used', null, at(2, 0)),
    L('3', 'A', 'A finished (was 30%)', 'used', 1, at(3, 0)), L('4', 'B', 'B used 10% · 60% → 50%', 'used', null, at(4, 0)),
    L('5', 'B', 'B used 10% · 70% → 60%', 'used', null, at(5, 0)), L('6', 'B', 'B used 10% · 80% → 70%', 'used', null, at(6, 0)),
    L('7', 'C', 'C used 1 · on hand 3 → 2 pcs', 'used', 1, at(7, 0)), L('8', 'B', 'B used 10% · 90% → 80%', null, null, at(0, 30))] });
  const st = env.Store.getState(), sel = env.Store.sel, now = new Date(Date.UTC(2026, 10, 15, 10, 0));
  const t = sel.today(st, now);
  assert.deepEqual(plain(t.used.map((u) => [u.name, u.units, u.pct])), [['A', 1, 50], ['C', 1, 0], ['B', 0, 40]]);
  const h = sel.history(st, 'used', 30, now);
  assert.equal(h.length, 1);
  const by = Object.fromEntries(h[0].entries.map((e) => [e.name, e]));
  assert.equal(by.A.unitText, '−1 pack · 50%');
  assert.equal(by.B.unitText, '−40%'); assert.equal(by.B.pct, 40);
  assert.equal(by.C.unitText, 'pcs'); assert.equal(by.C.pct, 0);
});

/* ---------- notes ---------- */
const notesOf = (env, id = 'thing') => S(env).notes.filter((n) => n.itemId === id);
test('addNote validates, trims, writes one note and no log row', () => {
  const env = withItems([mk()]);
  assert.deepEqual(plain(env.Store.addNote('thing', '   ')), { ok: false, message: 'Write something first' });
  assert.equal(env.Store.addNote('thing', 'x'.repeat(501)).ok, false);
  assert.equal(env.Store.addNote('nope', 'hi').ok, false);
  assert.equal(notesOf(env).length, 0);
  const r = env.Store.addNote('thing', '  buy the big one  ');
  assert.equal(r.ok, true); assert.equal(typeof r.undo, 'function');
  assert.equal(notesOf(env)[0].text, 'buy the big one'); assert.equal(notesOf(env)[0].itemId, 'thing');
  assert.equal(S(env).log.length, 0);
  assert.equal(env.saved().notes.length, 1);
  assert.equal(env.Store.addNote('thing', 'x'.repeat(500)).ok, true);
});
test('addNote undo removes the note', () => {
  const env = withItems([mk()]);
  const r = env.Store.addNote('thing', 'temp');
  assert.equal(r.undo().ok, true);
  assert.equal(notesOf(env).length, 0); assert.equal(env.saved().notes.length, 0);
  assert.equal(r.undo().ok, false);
});
test('deleteNote and undo brings it back with the same time', () => {
  const env = withItems([mk()]);
  env.Store.addNote('thing', 'keep me');
  const n = notesOf(env)[0];
  const r = env.Store.deleteNote(n.id);
  assert.equal(r.ok, true); assert.equal(notesOf(env).length, 0);
  assert.equal(r.undo().ok, true);
  assert.deepEqual(notesOf(env), [n]);
  assert.equal(env.Store.deleteNote('zzz').ok, false);
});
test('editNote keeps the time, validates, and no-ops on same text', () => {
  const env = withItems([mk()]);
  env.Store.addNote('thing', 'first');
  const n = notesOf(env)[0];
  assert.equal(env.Store.editNote(n.id, '  ').ok, false);
  assert.deepEqual(plain(env.Store.editNote(n.id, 'first')), { ok: true });
  assert.equal(env.Store.editNote(n.id, 'second').ok, true);
  assert.equal(notesOf(env)[0].text, 'second'); assert.equal(notesOf(env)[0].at, n.at);
});
test('noteCount includes the older single note; notesFor is newest first', async () => {
  const env = withItems([mk({ note: 'old one' })]);
  const sel = env.Store.sel;
  assert.equal(sel.noteCount(env.Store.getState(), 'thing'), 1);
  env.Store.addNote('thing', 'one'); await settle(3); env.Store.addNote('thing', 'two');
  const st = env.Store.getState();
  assert.equal(sel.noteCount(st, 'thing'), 3);
  assert.deepEqual(plain(sel.notesFor(st, 'thing').map((n) => n.text)), ['two', 'one']);
  assert.equal(sel.noteCount(st, 'missing'), 0);
});
test('search matches note texts (and the older note)', () => {
  const env = withItems([mk({ name: 'Alpha' }), mk({ id: 'b', name: 'Beta', order: 2, note: 'smells like pineapple' })]);
  env.Store.addNote('thing', 'ask mum for the lavender kind');
  const sel = env.Store.sel, st = env.Store.getState();
  assert.deepEqual(plain(sel.search(st, 'lavender').map((i) => i.id)), ['thing']);
  assert.deepEqual(plain(sel.search(st, 'pineapple').map((i) => i.id)), ['b']);
  assert.equal(sel.search(st, 'zzz').length, 0);
});

/* ---------- book out + home list ---------- */
const BO = '2026-11-27T11:30:00+08:00', BI = '2026-11-29T20:30:00+08:00';
const ms = (iso) => Date.parse(iso);
test('trip is null without a book out; setBookout/setBookin validate and save', () => {
  const env = withItems([mk()]);
  assert.equal(env.Store.sel.trip(env.Store.getState(), NOW), null);
  assert.equal(env.Store.setBookout('garbage').ok, false);
  assert.equal(env.Store.setBookout(BO).ok, true);
  assert.equal(env.Store.setBookin(BI).ok, true);
  assert.equal(env.saved().bookoutAt, '2026-11-27T03:30:00.000Z'); assert.equal(env.saved().bookinAt, '2026-11-29T12:30:00.000Z');
  assert.equal(S(env).log.length, 0);
  assert.equal(env.Store.setBookin('2026-11-26T00:00:00Z').ok, false);
  env.Store.setTitle('New title');
  assert.equal(S(env).bookoutAt, '2026-11-27T03:30:00.000Z');
});
test('trip phases, msLeft, key and label', () => {
  const env = withItems([mk()]);
  env.Store.setBookout(BO); env.Store.setBookin(BI);
  const st = env.Store.getState(), sel = env.Store.sel;
  let t = sel.trip(st, new Date(ms(BO) - 5 * 3600000 - 60000));
  assert.equal(t.phase, 'upcoming'); assert.equal(t.msLeft, 5 * 3600000 + 60000); assert.equal(t.key, '2026-11-27'); assert.equal(t.label, 'Fri 27 Nov · 11:30');
  t = sel.trip(st, new Date(ms(BO)));
  assert.equal(t.phase, 'out'); assert.equal(t.msLeft, ms(BI) - ms(BO));
  assert.equal(sel.trip(st, new Date(ms(BI) - 1)).phase, 'out');
  t = sel.trip(st, new Date(ms(BI)));
  assert.equal(t.phase, 'back'); assert.equal(t.msLeft, 0);
  env.Store.setBookin(null);
  t = sel.trip(env.Store.getState(), new Date(ms(BO) + 99 * 3600000));
  assert.equal(t.phase, 'out'); assert.equal(t.msLeft, null);
});
const homeEnv = () => {
  const env = withItems([
    mk({ id: 'soap', name: 'Soap', levels: [10], order: 1 }), mk({ id: 'ok', name: 'Fine', levels: [90], order: 2 }),
    mk({ id: 'tee', name: 'Tee', category: 'Clothing', kind: 'count', levels: [], qty: 5, lowAt: 0, used: 3, order: 3 }),
    mk({ id: 'sock', name: 'Socks', category: 'Clothing', kind: 'count', levels: [], qty: null, lowAt: 0, used: 0, order: 4 })]);
  env.Store.setBookout(BO);
  return env;
};
test('homeList: auto buy and bring back rows, hints, none without a trip', () => {
  const env = homeEnv(), sel = env.Store.sel;
  const hl = sel.homeList(env.Store.getState(), NOW);
  assert.equal(hl.key, '2026-11-27');
  assert.deepEqual(plain(hl.buy.map((r) => [r.id, r.text, r.hint, r.done])), [['auto-sock-2026-11-27', 'Socks', 'Not counted', false], ['auto-soap-2026-11-27', 'Soap', '10%', false]]);
  assert.deepEqual(plain(hl.bringBack.map((r) => [r.text, r.hint])), [['Tee', '3 to wash']]);
  assert.equal(hl.total, 3); assert.equal(hl.doneCount, 0); assert.deepEqual(plain(hl.own), []);
  env.Store.endTrip();
  const none = sel.homeList(env.Store.getState(), NOW);
  assert.equal(none.total, 0); assert.equal(none.key, null);
});
test('toggleHome / addHome / deleteHome', () => {
  const env = homeEnv(), sel = env.Store.sel;
  assert.equal(env.Store.toggleHome('auto-soap-2026-11-27', 'soap').ok, true);
  const row = env.saved().homeList[0];
  assert.deepEqual([row.id, row.tripKey, row.itemId, row.text, row.done], ['auto-soap-2026-11-27', '2026-11-27', 'soap', 'Soap', true]);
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
});
test('home list rows belong to their trip: a new book-out date starts fresh', () => {
  const env = homeEnv(), sel = env.Store.sel;
  env.Store.toggleHome('auto-soap-2026-11-27'); env.Store.addHome('old thing');
  env.Store.setBookout('2026-12-04T11:30:00+08:00');
  const hl = sel.homeList(env.Store.getState(), NOW);
  assert.equal(hl.key, '2026-12-04'); assert.equal(hl.buy[0].done, false); assert.equal(hl.own.length, 0);
});
test('addHome without a trip fails; validates text', () => {
  const env = withItems([mk()]);
  assert.deepEqual(plain(env.Store.addHome('x')), { ok: false, message: 'Set your book-out date first' });
  env.Store.setBookout(BO);
  assert.equal(env.Store.addHome('   ').ok, false);
  assert.equal(env.Store.addHome('x'.repeat(201)).ok, false);
});
test('endTrip clears both dates but keeps the rows', () => {
  const env = homeEnv();
  env.Store.setBookin(BI); env.Store.addHome('keep');
  assert.equal(env.Store.endTrip().ok, true);
  assert.equal(S(env).bookoutAt, null); assert.equal(S(env).bookinAt, null);
  assert.equal(S(env).homeList.length, 1);
  assert.equal(env.saved().bookoutAt, null);
});

/* ---------- profile ---------- */
test('setProfile merges, validates and saves', () => {
  const env = makeEnv(); env.Store.init();
  assert.equal(env.Store.setProfile({ enlistDate: '2026-12-15', onboarded: true }).ok, true);
  assert.deepEqual(S(env).profile, { enlistDate: '2026-12-15', reminderOn: true, reminderTime: '22:00', onboarded: true, mode: null, tutorialDone: false, enlistNudgeDismissed: false });
  assert.equal(env.Store.setProfile({ reminderOn: false, reminderTime: '21:30' }).ok, true);
  assert.deepEqual(S(env).profile, { enlistDate: '2026-12-15', reminderOn: false, reminderTime: '21:30', onboarded: true, mode: null, tutorialDone: false, enlistNudgeDismissed: false });
  assert.equal(env.Store.setProfile({ mode: 'inbmt', tutorialDone: true }).ok, true);
  assert.equal(S(env).profile.mode, 'inbmt'); assert.equal(S(env).profile.tutorialDone, true);
  assert.equal(env.Store.setProfile({ mode: 'weird' }).ok, false); assert.equal(S(env).profile.mode, 'inbmt');
  env.Store.setProfile({ mode: null }); assert.equal(S(env).profile.mode, null);
  assert.equal(env.Store.setProfile({ enlistDate: '15/12/2026' }).ok, false);
  assert.equal(env.Store.setProfile({ enlistDate: '2026-02-31' }).ok, false);
  assert.equal(env.Store.setProfile({ reminderTime: '25:00' }).ok, false);
  assert.equal(S(env).profile.enlistDate, '2026-12-15');
  env.Store.setProfile({ enlistDate: null });
  assert.equal(S(env).profile.enlistDate, null);
  assert.equal(env.saved().profile.reminderTime, '21:30');
});

/* ---------- packing ---------- */
const PACK = (env) => env.Store.sel.packing(env.Store.getState());
const packItem = (env, id) => { for (const g of PACK(env).groups) { const i = g.items.find((x) => x.id === id); if (i) return i; } return undefined; };
test('setPackStatus sets, toggles back to todo, and stores only non-default entries', () => {
  const env = makeEnv(); env.Store.init();
  assert.equal(env.Store.setPackStatus('nric', 'packed').ok, true);
  assert.equal(packItem(env, 'nric').status, 'packed');
  assert.deepEqual(plain(S(env).packing), [{ id: 'nric', status: 'packed', moved: false, custom: null }]);
  assert.equal(PACK(env).counts.packed, 1);
  env.Store.setPackStatus('nric', 'packed');
  assert.equal(packItem(env, 'nric').status, 'todo'); assert.deepEqual(S(env).packing, []);
  env.Store.setPackStatus('nric', 'buy'); env.Store.setPackStatus('cash', 'skip');   // skip is gone: it hides the item
  assert.equal(packItem(env, 'cash'), undefined);
  assert.deepEqual(plain(PACK(env).counts), { total: PACK(env).counts.total, packed: 0, buy: 1, todo: PACK(env).counts.total - 1 });
  assert.equal(PACK(env).counts.total, env.win.PACKLIST.items.length - 1);
  env.Store.setPackStatus('nric', 'packed');   // switching straight from buy to packed
  assert.equal(packItem(env, 'nric').status, 'packed');
  assert.equal(env.saved().packing.length, 2);
  assert.equal(env.Store.setPackStatus('nric', 'hidden').ok, false);
  assert.equal(env.Store.setPackStatus('nope', 'packed').ok, false);
});
test('addPackItem adds a custom item; hidePackItem hides a seed item and deletes a custom one', () => {
  const env = makeEnv(); env.Store.init();
  const base = PACK(env).counts.total;
  assert.equal(env.Store.addPackItem({ name: '   ', group: 'must' }).ok, false);
  assert.equal(env.Store.addPackItem({ name: 'x', group: 'leave' }).ok, false, 'leave is not a group any more');
  const r = env.Store.addPackItem({ name: '  Lucky charm ', qty: '2 pcs', group: 'nice', category: 'Supplies', kind: 'count', unit: 'piece' });
  assert.equal(r.ok, true); assert.ok(r.id);
  const it = packItem(env, r.id);
  assert.equal(it.name, 'Lucky charm'); assert.equal(it.group, 'nice'); assert.equal(it.status, 'todo'); assert.equal(it.hasStock, true);
  assert.deepEqual(plain(it.custom), { name: 'Lucky charm', qty: '2 pcs', tip: '', group: 'nice', stock: { category: 'Supplies', kind: 'count', qty: 2, unit: 'piece' } });
  assert.equal(PACK(env).counts.total, base + 1);
  assert.equal(env.saved().packing.length, 1);
  assert.equal(env.Store.hidePackItem(r.id).ok, true);
  assert.equal(packItem(env, r.id), undefined); assert.deepEqual(S(env).packing, []);
  assert.equal(PACK(env).counts.total, base);
  assert.equal(env.Store.hidePackItem('goggles').ok, true);
  assert.equal(packItem(env, 'goggles'), undefined);
  assert.equal(S(env).packing[0].status, 'hidden');
  assert.equal(PACK(env).counts.total, base - 1);
  assert.equal(env.Store.setPackStatus('goggles', 'packed').ok, false);
  assert.equal(env.Store.hidePackItem('nope').ok, false);
  env.Store.resetPacking();
  assert.equal(PACK(env).counts.total, base); assert.ok(packItem(env, 'goggles'));
});
test('addPackItem without a category makes a non-stock item', () => {
  const env = makeEnv(); env.Store.init();
  const r = env.Store.addPackItem({ name: 'Rain jacket', group: 'recommend' });
  assert.equal(packItem(env, r.id).hasStock, false);
  env.Store.setPackStatus(r.id, 'packed');
  assert.equal(PACK(env).toMove, 0);
});
test('resetPacking clears every entry back to seed defaults', () => {
  const env = makeEnv(); env.Store.init();
  env.Store.setPackStatus('nric', 'packed'); env.Store.hidePackItem('cash'); env.Store.addPackItem({ name: 'Mine', group: 'must' });
  assert.equal(env.Store.resetPacking().ok, true);
  assert.deepEqual(S(env).packing, []);
  assert.equal(PACK(env).counts.packed, 0); assert.ok(packItem(env, 'cash'));
  assert.deepEqual(env.saved().packing, []);
});
test('movePackedToStock creates new items, restocks same-name items, marks moved and logs restocks', () => {
  const env = withItems([
    mk({ id: 'wet-wipes', name: 'WET WIPES', category: 'Toiletries', kind: 'levels', levels: [40], order: 1 }),
    mk({ id: 'pen', name: 'pens', category: 'Supplies', kind: 'count', levels: [], qty: 1, unit: 'pen', order: 2 })]);
  const P = env.Store.setPackStatus;
  ['wet-wipes', 'pens', 'underwear', 'body-wash', 'nric'].forEach((id) => P(id, 'packed'));
  env.Store.setPackStatus('detergent', 'buy');   // not packed: stays out
  assert.equal(PACK(env).toMove, 4);
  const r = env.Store.movePackedToStock();
  assert.equal(r.ok, true); assert.equal(r.message, 'Moved 4 items into your stock');
  const st = S(env);
  // existing levels item: +2 containers of 100 (wet wipes seed qty 2)
  assert.deepEqual(item(env, 'wet-wipes').levels, [40, 100, 100]);
  // existing count item: +3 pens
  assert.equal(item(env, 'pen').qty, 4);
  // new items: underwear (count 10) and body wash (levels 1)
  const u = st.items.find((i) => i.name === 'Underwear'), b = st.items.find((i) => i.name === 'Body wash or soap');
  assert.equal(u.kind, 'count'); assert.equal(u.qty, 10); assert.equal(u.category, 'Clothing'); assert.equal(u.unit, 'pair');
  assert.equal(b.kind, 'levels'); assert.deepEqual(b.levels, [100]); assert.equal(b.category, 'Toiletries');
  assert.equal(st.items.length, 4);
  // moved flags set; nric (stock null) is untouched
  const byId = Object.fromEntries(st.packing.map((e) => [e.id, e]));
  ['wet-wipes', 'pens', 'underwear', 'body-wash'].forEach((id) => assert.equal(byId[id].moved, true, id));
  assert.equal(byId.nric.moved, false);
  assert.equal(PACK(env).toMove, 0);
  assert.equal(packItem(env, 'underwear').moved, true);
  // History reads them as restocks
  const h = env.Store.sel.history(env.Store.getState(), 'restock', 30, new Date());
  const names = h[0].entries.map((e) => e.name).sort();
  assert.deepEqual(plain(names), ['Body wash or soap', 'Underwear', 'pens', 'WET WIPES'].sort());
  assert.equal(h[0].entries.find((e) => e.name === 'pens').units, 3);
  assert.equal(h[0].entries.find((e) => e.name === 'WET WIPES').units, 2);
  // second call moves nothing
  const n = st.log.length;
  const r2 = env.Store.movePackedToStock();
  assert.equal(r2.ok, true); assert.equal(r2.moved, 0); assert.equal(S(env).log.length, n); assert.equal(S(env).items.length, 4);
  assert.equal(item(env, 'pen').qty, 4);
});
test('movePackedToStock skips stock:null items, and a toggled-off then packed-again item is not moved twice', () => {
  const env = makeEnv(); env.Store.init();
  ['nric', 'goggles', 'hangers'].forEach((id) => env.Store.setPackStatus(id, 'packed'));
  assert.equal(PACK(env).toMove, 0);
  const r = env.Store.movePackedToStock();
  assert.equal(r.moved, 0); assert.deepEqual(S(env).items, []);
  assert.ok(S(env).packing.every((e) => e.moved === false));
  env.Store.setPackStatus('panadol', 'packed'); env.Store.movePackedToStock();
  assert.equal(S(env).items.length, 1);
  env.Store.setPackStatus('panadol', 'packed'); env.Store.setPackStatus('panadol', 'packed');   // todo then packed again
  assert.equal(env.Store.movePackedToStock().moved, 0);
  assert.equal(item(env, 'panadol').qty, 1);
});
test('movePackedToStock handles custom items', () => {
  const env = makeEnv(); env.Store.init();
  const r = env.Store.addPackItem({ name: 'Foot powder', qty: '2', group: 'nice', category: 'Skincare', kind: 'levels', unit: 'bottle' });
  env.Store.setPackStatus(r.id, 'packed');
  env.Store.movePackedToStock();
  const it = S(env).items[0];
  assert.equal(it.name, 'Foot powder'); assert.deepEqual(it.levels, [100, 100]); assert.equal(it.unit, 'bottle');
  assert.equal(S(env).packing[0].moved, true);
});

/* ---------- v1.1: mode, migration, skip, starter stock ---------- */
test('migration: an old saved profile (onboarded, no mode) becomes prepack with the tutorial done', () => {
  const env = boot({ items: [], profile: { enlistDate: '2026-12-15', reminderOn: true, reminderTime: '22:00', onboarded: true } });
  assert.equal(S(env).profile.mode, 'prepack'); assert.equal(S(env).profile.tutorialDone, true); assert.equal(S(env).profile.onboarded, true);
  const kept = boot({ items: [], profile: { onboarded: true, mode: 'inbmt' } });
  assert.equal(S(kept).profile.mode, 'inbmt'); assert.equal(S(kept).profile.tutorialDone, false);
});
test('fresh install: mode null, tutorial not done; not-yet-onboarded old profile stays null', () => {
  const env = makeEnv(); env.Store.init();
  assert.equal(S(env).profile.mode, null); assert.equal(S(env).profile.tutorialDone, false);
  const old = boot({ items: [], profile: { onboarded: false } });
  assert.equal(S(old).profile.mode, null); assert.equal(S(old).profile.tutorialDone, false);
});
test("a saved 'skip' entry loads as hidden and is excluded from counts", () => {
  const env = boot({ items: [], packing: [{ id: 'cash', status: 'skip', moved: false, custom: null }, { id: 'nric', status: 'packed', moved: false, custom: null }] });
  assert.equal(S(env).packing.find((e) => e.id === 'cash').status, 'hidden');
  assert.equal(packItem(env, 'cash'), undefined);
  assert.deepEqual(plain(PACK(env).counts), { total: env.win.PACKLIST.items.length - 1, packed: 1, buy: 0, todo: env.win.PACKLIST.items.length - 2 });
});
test('PACKLIST has no leave group, and issued is one short line', () => {
  const env = makeEnv();
  assert.ok(!env.win.PACKLIST.groups.some((g) => g.key === 'leave'));
  assert.ok(!env.win.PACKLIST.items.some((i) => i.group === 'leave'));
  assert.equal(env.win.PACKLIST.issued.text, 'SAF will issue you a Polar smart watch, so there is no need to bring one. Toothpaste, uniforms, boots and field gear are provided too. Do not buy them.');
  env.win.PACKLIST.items.forEach((i) => assert.ok(i.tip.length <= 90, i.id));
});
test('PACKLIST update: removed items are gone, new quantities and stock, old saved entries are ignored', () => {
  const env = boot({ items: [], packing: [{ id: 'watch', status: 'packed', moved: false, custom: null }, { id: 'toothpaste', status: 'packed', moved: false, custom: null }] });
  assert.equal(S(env).loadError, null); assert.equal(S(env).ready, true);
  const list = plain(env.win.PACKLIST.items), by = (id) => list.find((i) => i.id === id);
  ['watch', 'toothpaste', 'lip-balm', 'plastic-bags'].forEach((id) => assert.equal(by(id), undefined, id));
  assert.equal(by('detergent').name, 'Detergent');
  assert.equal(by('toilet-paper').qty, '6-7 rolls'); assert.equal(by('toilet-paper').stock.qty, 7);
  [['ziplock-small', 10], ['ziplock-big', 20]].forEach(([id, n]) => {
    const st = by(id).stock;
    assert.deepEqual([st.category, st.kind, st.qty, st.unit], ['Supplies', 'count', n, 'bag'], id);
  });
  assert.equal(by('multi-port-charger').stock, null); assert.equal(by('multi-port-charger').qty, '1');
  assert.equal(by('portable-fan').stock, null); assert.equal(by('portable-fan').qty, 'At least 1');
  const total = list.length;
  assert.deepEqual(plain(PACK(env).counts), { total, packed: 0, buy: 0, todo: total });
  assert.equal(PACK(env).toMove, 0);
  ['watch', 'toothpaste'].forEach((id) => {
    assert.equal(packItem(env, id), undefined, id);
    assert.equal(env.Store.setPackStatus(id, 'packed').ok, false, id);
  });
  assert.equal(env.Store.movePackedToStock().moved, 0); assert.deepEqual(S(env).items, []);
});
test('addStarterStock creates new items (count and levels) and logs restocks', () => {
  const env = makeEnv(); env.Store.init();
  const r = env.Store.addStarterStock([{ id: 'underwear', qty: 8 }, { id: 'wet-wipes', qty: 2 }]);
  assert.equal(r.ok, true); assert.equal(r.message, 'Added 2 items to your stock');
  const u = S(env).items.find((i) => i.name === 'Underwear'), t = S(env).items.find((i) => i.name === 'Wet wipes');
  assert.equal(u.kind, 'count'); assert.equal(u.qty, 8); assert.equal(u.category, 'Clothing'); assert.equal(u.unit, 'pair');
  assert.equal(t.kind, 'levels'); assert.deepEqual(t.levels, [100, 100]); assert.equal(t.unit, 'pack');
  assert.equal(S(env).log.filter((l) => l.kind === 'add').length, 2, 'new items log as add, like movePackedToStock');
  assert.equal(env.saved().items.length, 2);
  assert.equal(env.Store.addStarterStock([{ id: 'panadol', qty: 1 }]).message, 'Added 1 item to your stock');
});
test('addStarterStock merges into an existing same-name item', () => {
  const env = withItems([
    mk({ id: 'wet-wipes', name: 'WET WIPES', levels: [40], order: 1 }),
    mk({ id: 'pen', name: 'pens', category: 'Supplies', kind: 'count', levels: [], qty: 1, unit: 'pen', order: 2 })]);
  env.Store.addStarterStock([{ id: 'wet-wipes', qty: 3 }, { id: 'pens', qty: 4 }]);
  assert.deepEqual(item(env, 'wet-wipes').levels, [40, 100, 100, 100]);
  assert.equal(item(env, 'pen').qty, 5);
  assert.equal(S(env).items.length, 2);
});
test('addStarterStock ignores qty 0, unknown ids and non-stock items; handles custom rows', () => {
  const env = makeEnv(); env.Store.init();
  const r = env.Store.addStarterStock([{ id: 'underwear', qty: 0 }, { id: 'nope', qty: 2 }, { id: 'nric', qty: 1 }, { id: 'pens', qty: -1 }]);
  assert.equal(r.ok, true); assert.equal(r.message, 'Nothing to add'); assert.deepEqual(S(env).items, []);
  assert.equal(env.Store.addStarterStock(undefined).ok, true);
  const c = env.Store.addStarterStock([{ name: ' Foot powder ', category: 'Skincare', kind: 'levels', unit: 'bottle', qty: 2 }, { name: 'Socks', category: 'Clothing', kind: 'count', unit: 'pair', qty: 5 }, { name: '  ', qty: 3 }]);
  assert.equal(c.message, 'Added 2 items to your stock');
  const f = S(env).items.find((i) => i.name === 'Foot powder'), k = S(env).items.find((i) => i.name === 'Socks');
  assert.deepEqual(f.levels, [100, 100]); assert.equal(f.unit, 'bottle'); assert.equal(f.category, 'Skincare');
  assert.equal(k.qty, 5); assert.equal(k.kind, 'count');
  assert.equal(S(env).items.length, 2);
});
test('sel.starterList groups stock items by category and reports have', () => {
  const env = withItems([
    mk({ id: 'wet-wipes', name: 'wet wipes', levels: [40, 100], order: 1 }),
    mk({ id: 'u', name: 'Underwear', category: 'Clothing', kind: 'count', levels: [], qty: 6, order: 2 })]);
  const list = plain(env.Store.sel.starterList(env.Store.getState()));
  const stockItems = env.win.PACKLIST.items.filter((i) => i.stock);
  assert.equal(list.reduce((n, g) => n + g.items.length, 0), stockItems.length);
  list.forEach((g) => g.items.forEach((i) => assert.equal(stockItems.find((x) => x.id === i.id).stock.category, g.category)));
  assert.ok(!list.some((g) => g.items.some((i) => i.id === 'nric')));
  const all = list.flatMap((g) => g.items);
  assert.deepEqual(all.find((i) => i.id === 'wet-wipes'), { id: 'wet-wipes', name: 'Wet wipes', unit: 'pack', kind: 'levels', have: 2 });
  assert.equal(all.find((i) => i.id === 'underwear').have, 6);
  assert.equal(all.find((i) => i.id === 'panadol').have, 0);
  assert.deepEqual(list.map((g) => g.category), ['Toiletries', 'Skincare', 'Remedies', 'Clothing', 'Supplies']);
});

/* ---------- backup ---------- */
test('exportBackup -> importBackup round trip restores everything', () => {
  const a = withItems([mk({ levels: [100, 50] }), mk({ id: 'k', name: 'K', kind: 'count', levels: [], qty: 2, order: 2 })]);
  a.Store.useOne('thing'); a.Store.addNote('thing', 'remember'); a.Store.setTitle('My kit'); a.Store.setBookout(BO); a.Store.addHome('buy snacks');
  a.Store.setProfile({ enlistDate: '2026-12-15', reminderTime: '21:00', onboarded: true, mode: 'inbmt', tutorialDone: true });
  a.Store.setPackStatus('nric', 'packed'); a.Store.setPackStatus('cash', 'buy'); a.Store.addPackItem({ name: 'Mine', group: 'must' });
  const text = a.Store.exportBackup();
  const meta = JSON.parse(text);
  assert.equal(meta.app, 'bmt-packing-tracker'); assert.equal(meta.version, 1); assert.ok(Date.parse(meta.exportedAt));
  const b = makeEnv(); b.Store.init();
  const r = b.Store.importBackup(text);
  assert.equal(r.ok, true);
  const x = S(a), y = S(b);
  ['items', 'log', 'notes', 'homeList', 'bookoutAt', 'bookinAt', 'title', 'profile', 'packing'].forEach((k) => assert.deepEqual(y[k], x[k], k));
  assert.deepEqual(b.saved().packing, x.packing);
  const again = makeEnv({ storage: { [KEY]: b.ls.get(KEY) } }); again.Store.init();
  assert.deepEqual(S(again).profile, x.profile);
  assert.equal(y.profile.mode, 'inbmt'); assert.equal(y.profile.tutorialDone, true);
});
test('importBackup replaces existing data and rejects junk without changing anything', () => {
  const env = withItems([mk()]);
  env.Store.setPackStatus('nric', 'packed');
  const before = JSON.stringify(S(env));
  const junk = ['', 'not json', '[]', 'null', '42', '{}', JSON.stringify({ app: 'other', version: 1, items: [] }),
    JSON.stringify({ app: 'bmt-packing-tracker', version: 2, items: [] }), JSON.stringify({ app: 'bmt-packing-tracker', version: 1 }),
    JSON.stringify({ app: 'bmt-packing-tracker', version: 1, items: 'x' })];
  junk.forEach((j) => {
    const r = env.Store.importBackup(j);
    assert.equal(r.ok, false, j); assert.ok(r.message);
  });
  assert.equal(env.Store.importBackup(undefined).ok, false);
  assert.equal(JSON.stringify(S(env)), before);
  const ok = env.Store.importBackup(JSON.stringify({ app: 'bmt-packing-tracker', version: 1, items: [], profile: { enlistDate: 'bad', reminderTime: 'x' }, packing: [{ id: 5 }, { id: 'nric', status: 'packed' }] }));
  assert.equal(ok.ok, true);
  assert.deepEqual(S(env).items, []);
  assert.deepEqual(S(env).profile, { enlistDate: null, reminderOn: true, reminderTime: '22:00', onboarded: false, mode: null, tutorialDone: false, enlistNudgeDismissed: false });
  assert.deepEqual(plain(S(env).packing), [{ id: 'nric', status: 'packed', moved: false, custom: null }]);
  assert.equal(S(env).title, 'BMT Packing Buddy');
});
test('resetAll returns to a first launch', () => {
  const env = withItems([mk()]);
  env.Store.setProfile({ onboarded: true }); env.Store.setPackStatus('nric', 'packed');
  env.Store.resetAll();
  const st = S(env);
  assert.deepEqual(st.items, []); assert.deepEqual(st.packing, []); assert.equal(st.profile.onboarded, false); assert.equal(st.title, 'BMT Packing Buddy');
});

/* ---------- week ---------- */
test('sel.week before, at and after the enlistment date (Singapore days)', () => {
  const env = makeEnv(); env.Store.init();
  const W = (now) => plain(env.Store.sel.week(env.Store.getState(), now));
  assert.deepEqual(W(NOW), { started: false, week: 0, day: 0, daysToGo: null });
  env.Store.setProfile({ enlistDate: '2026-12-15' });
  const sgt = (d, t = '12:00') => new Date(d + 'T' + t + ':00+08:00');
  assert.deepEqual(W(sgt('2026-12-14', '23:59')), { started: false, week: 0, day: 0, daysToGo: 1 });
  assert.deepEqual(W(sgt('2026-12-08')), { started: false, week: 0, day: 0, daysToGo: 7 });
  assert.deepEqual(W(sgt('2026-12-15', '00:00')), { started: true, week: 1, day: 1, daysToGo: null });
  assert.deepEqual(W(sgt('2026-12-21', '23:59')), { started: true, week: 1, day: 7, daysToGo: null });
  assert.deepEqual(W(sgt('2026-12-22', '00:00')), { started: true, week: 2, day: 1, daysToGo: null });
  assert.deepEqual(W(sgt('2027-02-16')), { started: true, week: 10, day: 1, daysToGo: null });
  // UTC evening is already the next Singapore day
  assert.deepEqual(W(new Date('2026-12-14T16:30:00Z')), { started: true, week: 1, day: 1, daysToGo: null });
  assert.equal(env.Store.sel.week(env.Store.getState(), sgt('2026-12-16').getTime()).day, 2, 'accepts ms');
});

/* ---------- nightly ---------- */
test('sel.nightly: low items, used today and clothes to wash', () => {
  const env = withItems([
    mk({ id: 'tp', name: 'Toothpaste', levels: [10], order: 1 }), mk({ id: 'det', name: 'Detergent', levels: [20], order: 2 }),
    mk({ id: 'soap', name: 'Soap', levels: [90, 100], order: 3 }),
    mk({ id: 'tee', name: 'Tee', category: 'Clothing', kind: 'count', levels: [], qty: 5, lowAt: 0, used: 2, order: 4 }),
    mk({ id: 'sock', name: 'Socks', category: 'Clothing', kind: 'count', levels: [], qty: 5, lowAt: 0, used: 1, order: 5 }),
    mk({ id: 'cap', name: 'Cap', category: 'Clothing', kind: 'count', levels: [], qty: 1, lowAt: 0, used: 1, order: 6 }),
    mk({ id: 'bag', name: 'Bag', category: 'Supplies', kind: 'count', levels: [], qty: 5, lowAt: 0, used: 4, order: 7 })]);
  env.Store.useSome('soap', 0); env.Store.useOne('soap');
  const n = env.Store.sel.nightly(env.Store.getState(), Date.now());
  assert.equal(n.title, 'Stock check before lights out');
  assert.deepEqual(plain(n.low), ['Toothpaste', 'Detergent']);
  assert.equal(n.toWash, 3, 'clothing count items with used > 0 only');
  assert.equal(n.usedToday.length, 1); assert.equal(n.usedToday[0].name, 'Soap');
  assert.equal(typeof n.usedToday[0].text, 'string'); assert.ok(n.usedToday[0].text.length > 0);
  assert.equal(n.body, 'Low: Toothpaste, Detergent. Used today: 1 item. 3 clothes to wash.');
  assert.ok(n.body.length < 120);
});
test('sel.nightly: nothing low reads "All stocked up"', () => {
  const none = makeEnv(); none.Store.init();
  const a = none.Store.sel.nightly(none.Store.getState(), Date.now());
  assert.deepEqual(plain(a), { title: 'Stock check before lights out', body: 'All stocked up. Nothing running low.', low: [], usedToday: [], toWash: 0 });
  const env = withItems([mk({ levels: [100] })]);
  assert.equal(env.Store.sel.nightly(env.Store.getState(), Date.now()).body, 'All stocked up. Nothing running low.');
  // a "need" item (count never set) is low too, same as sel.status
  const e2 = withItems([mk({ kind: 'count', levels: [], qty: null })]);
  assert.deepEqual(plain(e2.Store.sel.nightly(e2.Store.getState(), Date.now()).low), ['Thing']);
});
test('sel.nightly with a future night says nothing is logged yet and uses that day for usedToday', () => {
  const env = withItems([mk({ levels: [10] })]);
  env.Store.useOne('thing');   // logged now
  const tomorrow = Date.now() + 86400000;
  const n = env.Store.sel.nightly(env.Store.getState(), tomorrow);
  assert.deepEqual(plain(n.usedToday), []);
  assert.equal(n.body, 'Low: Thing. Used today: nothing logged yet.');
  const today = env.Store.sel.nightly(env.Store.getState(), Date.now());
  assert.equal(today.usedToday.length, 1);
  assert.equal(today.body, 'Low: Thing. Used today: 1 item.');
  assert.equal(env.Store.sel.nightly(env.Store.getState(), new Date(tomorrow)).body, n.body, 'accepts a Date');
});
