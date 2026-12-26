/* BMT Packing Buddy - screens. Each screen fn(state, route) returns an element (or null = go home). */
(function () {
  'use strict';
  var UI = window.UI, h = UI.h;
  var CATS = ['Toiletries', 'Skincare', 'Remedies', 'Clothing', 'Food', 'Supplies'];
  UI.CATS = CATS;
  function S() { return window.Store.sel; }
  function find(st, id) { for (var i = 0; i < st.items.length; i++) if (st.items[i].id === id) return st.items[i]; return null; }
  function rerender() { if (UI.render) UI.render(); }
  function sorted(items) {
    return items.slice().sort(function (a, b) {
      var x = S().headroom(a), y = S().headroom(b);
      if (x !== y) return x < y ? -1 : 1;
      return (a.order - b.order) || a.name.localeCompare(b.name);
    });
  }
  function actionButtons(item, withDetails) {
    var one = S().unitWord(item, 1);
    return h('div', { class: 'acts' }, [
      h('button', { type: 'button', class: 'btn primary', onclick: function () { UI.use(item); } }, [UI.icon('minus', 22, '#2A1A1F'), item.kind === 'levels' ? 'Use 10%' : 'Used one']),
      h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Add one ' + (one || '') + ' to ' + item.name, onclick: function () { UI.done(window.Store.addOne(item.id), 'Added one · ' + item.name); } }, '+ Add one'),
      withDetails ? h('a', { class: 'btn text', href: '#/item/' + encodeURIComponent(item.id), text: 'Details' }) : null]);
  }
  function bottleRow(item, tall) {
    var next = S().nextIndex(item);
    return h('div', { class: 'bottles' }, item.levels.map(function (pct, i) {
      return h('button', { type: 'button', class: 'bottle-btn' + (i === next ? ' next' : ''), 'aria-label': item.name + ' ' + (item.levels.length > 1 ? '#' + (i + 1) + ' ' : '') + pct + '%, change level',
        onclick: function () { UI.levelSheet(item.id, i); } }, [
        i === next ? h('span', { class: 'nexttag', text: 'Next' }) : null,
        UI.bottle(pct, tall ? 'tall' : 'row'), h('span', { class: 'pc', text: pct + '%' })]);
    }));
  }

  /* ================= Home ================= */
  UI.screens = {};
  UI.screens.home = function (st) {
    var sel = S(), t = sel.today(st), root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(true, [
      weekText(st) ? h('span', { class: 'chip-top glass left2', text: weekText(st) }) : null,
      h('button', { type: 'button', class: 'round-btn glass gear', 'aria-label': 'Settings', onclick: function () { UI.go('#/settings'); } }, UI.icon('gear', 24)),
      h('span', { class: 'date', text: t.label || sel.dayLabel(sel.dayKey(new Date())) }),
      UI.headline('Used today')]));
    var body = h('div', { class: 'body home-body' + (st.items.length ? ' has-kit' : '') });
    var tiles = h('div', { class: 'used-row' }), nudge = enlistNudge(st);
    if (nudge) body.appendChild(nudge);
    if (!st.items.length) {
      body.appendChild(emptyStockCard(st));
    } else if (!t.used.length) {
      body.appendChild(h('div', { class: 'used-empty warm' }, [h('b', { text: 'Nothing used yet today' }), h('span', { text: 'Tap the − button to log what you use.' })]));
    } else {
      t.used.slice(0, 2).forEach(function (u) {
        var item = find(st, u.itemId);
        var lv = item && item.kind === 'levels', pctOnly = lv && !u.units && u.pct > 0;
        var word = pctOnly ? 'used' : item ? (lv ? (sel.unitWord(item, u.units) + ' finished').trim() : 'used') : 'used';
        var tile = h(item ? 'a' : 'div', { class: 'used-tile warm', href: item ? '#/item/' + encodeURIComponent(item.id) : null }, [
          h('div', { class: 'top' }, [UI.badge(item ? UI.itemIcon(item, 24) : UI.icon('box', 24, '#F4F3FA')), h('span', { class: 'nm', text: u.name })]),
          h('div', { class: 'mid' }, [h('span', { class: 'num', text: pctOnly ? u.pct + '%' : String(u.units) }), h('span', { class: 'unit', text: word }),
            lv && u.units > 0 && u.pct > 0 ? h('span', { class: 'pctline', text: u.pct + '% used' }) : null]),
          h('span', { class: 'left', text: u.leftText || '' })]);
        tiles.appendChild(tile);
      });
      body.appendChild(tiles);
      if (t.used.length > 2) body.appendChild(h('a', { class: 'more-pill flat', href: '#/history?tab=used', text: '+' + (t.used.length - 2) + ' more today' }));
    }
    if (t.restocked.length) {
      var total = t.restocked.reduce(function (a, r) { return a + (r.units || 0); }, 0);
      var chips = h('div', { class: 'chips' });
      t.restocked.slice(0, 2).forEach(function (r) { chips.appendChild(h('span', { class: 'chip flat', text: r.name + (r.units ? ' +' + r.units : '') + (r.isNew ? ' (new)' : '') })); });
      if (t.restocked.length > 2) chips.appendChild(h('span', { class: 'chip flat', text: '+' + (t.restocked.length - 2) + ' more' }));
      body.appendChild(h('div', { class: 'brought', style: 'display:flex;flex-direction:column;gap:6px' }, [h('span', { class: 'sec-label', text: 'Brought in' + (total ? ' · ' + total : '') }), chips]));
    }
    if (t.low.length) {
      var first = t.low[0];
      body.appendChild(h('a', { class: 'low-pill', href: '#/search?filter=low' }, [UI.icon('alert', 22, '#fff'), h('b', { text: 'Low' }),
        h('span', { class: 't', text: '· ' + first.name + ' · ' + sel.amountText(first) + (t.low.length > 1 ? ' +' + (t.low.length - 1) + ' more' : '') }), UI.icon('chevron', 22, '#fff')]));
    }
    body.appendChild(bookoutCard(st));
    if (st.items.length) body.appendChild(h('span', { class: 'sec-label kit-label', style: 'margin-top:2px', text: 'Your kit · ' + st.items.length + ' ' + UI.plural(st.items.length, 'item') }));
    var kit = h('div', { class: 'kit' });
    if (!st.items.length) kit = null;
    if (kit) sel.categories(st).forEach(function (c) {
      kit.appendChild(h('a', { class: 'cat-tile glass', href: '#/cat/' + encodeURIComponent(c.name) }, [
        UI.badge(UI.icon(c.name, 22, '#F4F3FA'), true),
        c.lowCount ? h('span', { class: 'tag lowtag', text: c.lowCount + ' low' }) : null,
        h('span', { style: 'display:flex;flex-direction:column' }, [h('span', { class: 'nm', text: c.name }), h('span', { class: 'ct', text: c.count + ' ' + UI.plural(c.count, 'item') })])]));
    });
    if (kit) body.appendChild(kit);
    root.appendChild(body);
    return root;
  };


  /* ================= Book out (home card, sheet) ================= */
  function sgt(ms) { var d = new Date(ms + 8 * 3600000).toISOString(); return { date: d.slice(0, 10), time: d.slice(11, 16) }; }
  function fromSgt(date, time) { var t = Date.parse(date + 'T' + (time || '00:00') + ':00+08:00'); return isFinite(t) ? t : NaN; }
  // Coming Friday 11:30 (SGT) if today is before Friday, else the Friday after; book-in is the Sunday after that, 20:30.
  function tripDefaults() {
    var now = Date.now(), k = S().dayKey(now), p = k.split('-'), dow = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
    var add = dow < 5 ? 5 - dow : 12 - dow, fri = sgt(Date.UTC(+p[0], +p[1] - 1, +p[2]) + add * 86400000 - 8 * 3600000 + 12 * 3600000).date;
    var sun = sgt(fromSgt(fri, '12:00') + 2 * 86400000).date;
    return { outDate: fri, outTime: '11:30', inDate: sun, inTime: '20:30' };
  }
  UI.openTripSheet = function () {
    var st = window.Store.getState(), d = tripDefaults();
    if (st.bookoutAt) { var o = sgt(Date.parse(st.bookoutAt)); d.outDate = o.date; d.outTime = o.time; }
    if (st.bookoutAt && st.bookinAt) { var b = sgt(Date.parse(st.bookinAt)); d.inDate = b.date; d.inTime = b.time; }
    else if (st.bookoutAt) { d.inDate = ''; d.inTime = ''; }
    UI.openSheet(st.bookoutAt ? 'Edit book out' : 'Book out', function (box) {
      function dt(id, type, val, label) { return h('input', { type: type, class: 'field', id: id, value: val, 'aria-label': label }); }
      var od = dt('t-od', 'date', d.outDate, 'Book out date'), ot = dt('t-ot', 'time', d.outTime, 'Book out time');
      var id_ = dt('t-id', 'date', d.inDate, 'Book in date'), it = dt('t-it', 'time', d.inTime, 'Book in time');
      var err = h('p', { class: 'helper', role: 'alert', style: 'color:#FFB4BA;min-height:0' });
      function pair(a, b) { return h('div', { class: 'dt-pair' }, [a, b]); }
      UI.append(box, [
        h('span', { class: 'lbl-s', text: 'Book out' }), pair(od, ot),
        h('span', { class: 'lbl-s', text: 'Book in (optional)' }), pair(id_, it),
        h('button', { type: 'button', class: 'btn text', style: 'align-self:flex-start', text: 'No book-in date', onclick: function () { id_.value = ''; it.value = ''; } }),
        err,
        h('button', { type: 'button', class: 'btn primary', text: 'Save', onclick: function () {
          var out = fromSgt(od.value, ot.value), inn = null;
          if (!od.value || isNaN(out)) { err.textContent = 'Pick a book-out date and time.'; return; }
          if (id_.value) {
            inn = fromSgt(id_.value, it.value || '20:30');
            if (isNaN(inn)) { err.textContent = 'That book-in date is not valid.'; return; }
            if (inn <= out) { err.textContent = 'Book in must be after book out.'; return; }
          }
          var r1 = window.Store.setBookout(new Date(out).toISOString());
          var r2 = r1 && r1.ok !== false ? window.Store.setBookin(inn === null ? null : new Date(inn).toISOString()) : r1;
          if (!r2 || r2.ok === false) { err.textContent = (r2 && r2.message) || 'Could not save.'; return; }
          UI.closeSheet(); UI.toast('Book out saved');
        } })]);
    }, { name: 'trip', focus: '#t-od', doneText: 'Cancel' });
  };
  function bookoutCard(st) {
    var sel = S(), t = sel.trip(st, Date.now()), c;
    if (!t) {
      return h('div', { class: 'bo-card glass' }, [UI.badge(UI.icon('home', 22, '#F4F3FA'), true),
        h('div', { class: 'bo-main' }, [h('span', { class: 'bo-k', text: 'Next book out' }), h('span', { class: 'bo-sub', text: 'No date set yet' })]),
        h('button', { type: 'button', class: 'btn ghost', text: 'Set date', onclick: UI.openTripSheet })]);
    }
    if (t.phase === 'back') {
      return h('div', { class: 'bo-card glass back' }, [UI.badge(UI.icon('home', 22, '#F4F3FA'), true),
        h('div', { class: 'bo-main' }, [h('span', { class: 'bo-big', style: 'font-size:22px', text: 'Welcome back' }), h('span', { class: 'bo-sub', text: 'Booked in ' + t.bookinLabel })]),
        h('div', { class: 'bo-btns' }, [
          h('button', { type: 'button', class: 'btn ghost', text: 'Clear', onclick: function () { UI.done(window.Store.endTrip(), 'Trip cleared'); } }),
          h('button', { type: 'button', class: 'btn primary', style: 'min-height:48px', text: 'Set next', onclick: UI.openTripSheet })])]);
    }
    if (t.phase === 'out') {
      return h('a', { class: 'bo-card glass', href: '#/bookout' }, [UI.badge(UI.icon('home', 22, '#F4F3FA'), true),
        h('div', { class: 'bo-main' }, [h('span', { class: 'bo-k', text: 'Booked out' }),
          h('span', { class: 'bo-big', style: 'font-size:24px', text: t.msLeft === null ? 'Enjoy your time' : 'Back in ' + UI.countdown(t.msLeft) }),
          h('span', { class: 'bo-sub', text: t.bookinLabel ? 'Book in ' + t.bookinLabel : 'Out since ' + t.label })]),
        UI.icon('chevron', 22)]);
    }
    var hl = sel.homeList(st, Date.now());
    c = h('a', { class: 'bo-card glass up', href: '#/bookout' }, [
      h('div', { class: 'bo-main' }, [h('span', { class: 'bo-k', text: 'Book out in' }), h('span', { class: 'bo-big', text: UI.countdown(t.msLeft) }),
        h('span', { class: 'bo-sub', text: t.label }),
        h('span', { class: 'bo-prog' }, [h('span', { class: 'bo-line', role: 'img', 'aria-label': hl.doneCount + ' of ' + hl.total + ' done' }, h('span', { style: 'width:' + (hl.total ? Math.round(100 * hl.doneCount / hl.total) : 0) + '%' })),
          h('span', { class: 'bo-sub', text: 'Home list · ' + hl.doneCount + '/' + hl.total + ' done' })])]),
      UI.icon('chevron', 22)]);
    return c;
  }

  /* ================= Category ================= */
  UI.screens.cat = function (st, route) {
    var cat = route.arg;
    if (CATS.indexOf(cat) < 0) return null;
    var items = sorted(st.items.filter(function (i) { return i.category === cat; }));
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.backBtn(),
      h('span', { class: 'label', text: items.length + ' ' + UI.plural(items.length, 'item') }),
      UI.headline(cat),
      h('button', { type: 'button', class: 'round-btn glass addtop', 'aria-label': 'Add item to ' + cat, onclick: function () { UI.openAdd({ category: cat }); } }, UI.icon('plus', 24))]));
    var body = h('div', { class: 'body pull' });
    if (!items.length) body.appendChild(emptyStockCard());
    var openId = UI.expanded[cat] === undefined ? (items[0] && items[0].id) : UI.expanded[cat];
    var grid = h('div', { class: 'grid' });
    items.forEach(function (item) {
      var sel = S(), isOpen = item.id === openId;
      if (isOpen) {
        var card = h('div', { class: 'tilewrap open' }, h('div', { class: 'card glass' }, [
          h('button', { type: 'button', class: 'hd', 'aria-expanded': 'true', 'aria-label': item.name + ', collapse', style: 'background:none;border:0;padding:0;text-align:left;color:inherit;min-height:44px',
            onclick: function () { UI.expanded[cat] = null; rerender(); } }, [UI.badge(UI.itemIcon(item, 24)),
            h('span', { class: 'grow' }, [h('span', { class: 't1', text: item.name }), h('span', { class: 't2', text: sel.amountText(item) })]),
            UI.noteBadge(sel.noteCount(st, item.id)), UI.statusTag(item)]),
          item.kind === 'levels' ? (item.levels.length ? bottleRow(item, false) : h('p', { class: 'helper', text: 'No ' + item.name + ' left' }))
            : h('div', { class: 'big-count' }, [h('span', { class: 'n', text: item.qty == null ? '–' : String(item.qty) }), h('span', { class: 'u', text: item.qty == null ? 'Not counted' : sel.unitWord(item, item.qty) + ' on hand' })]),
          actionButtons(item, true)]));
        grid.appendChild(card);
      } else {
        var tile = h('button', { type: 'button', class: 'tile glass', 'aria-label': item.name + ', ' + sel.amountText(item) + ', expand', onclick: function () { UI.expanded[cat] = item.id; rerender(); } });
        var tag = UI.statusTag(item);
        UI.append(tile, [h('span', { class: 'nm' + (tag ? ' pad' : ''), text: item.name }), tag ? h('span', { class: 'tagpos' }, tag) : null]);
        if (item.kind === 'levels') {
          var g = h('div', { class: 'gauges' });
          item.levels.slice(0, 6).forEach(function (p) { g.appendChild(UI.bottle(p, 'mini')); });
          if (item.levels.length > 6) g.appendChild(h('span', { class: 'amt', text: '+' + (item.levels.length - 6) }));
          tile.appendChild(g);
        } else tile.appendChild(h('div', { class: 'bignum', text: item.qty == null ? '–' : String(item.qty) }));
        tile.appendChild(h('div', { class: 'bot' }, h('span', { class: 'amt', text: sel.amountText(item) })));
        var nb = UI.noteBadge(sel.noteCount(st, item.id), 'tilepos');
        if (nb) tile.appendChild(nb);
        grid.appendChild(h('div', { class: 'tilewrap' }, [tile, UI.minusBtn(item)]));
      }
    });
    body.appendChild(grid);
    root.appendChild(body);
    return root;
  };

  /* ================= Item ================= */
  function stepper(label, valueText, onMinus, onPlus) {
    return h('div', { class: 'stepper' }, [
      h('button', { type: 'button', class: 'step-btn', 'aria-label': 'Decrease ' + label, onclick: onMinus }, UI.icon('minusPlain', 22)),
      h('span', { class: 'val', 'aria-live': 'polite', text: valueText }),
      h('button', { type: 'button', class: 'step-btn', 'aria-label': 'Increase ' + label, onclick: onPlus }, UI.icon('plus', 22))]);
  }
  function commitField(item, key, field, patchKey) {
    var dk = 'item:' + item.id + ':' + key;
    function commit() {
      var v = field.value, cur = item[patchKey] == null ? '' : String(item[patchKey]);
      delete UI.drafts[dk];
      if (v === cur) return;
      var patch = {}; patch[patchKey] = v;
      if (patchKey === 'name' && !v.trim()) { field.value = cur; return; }
      var r = window.Store.editItem(item.id, patch);
      if (!r || r.ok === false) { UI.toast((r && r.message) || 'Could not save'); field.value = cur; }
    }
    field.addEventListener('blur', commit);
    if (field.tagName !== 'TEXTAREA') field.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); field.blur(); } });
  }

  /* ---- notes card ---- */
  function notesCard(st, item) {
    var sel = S(), card = h('div', { class: 'notes-card glass' }), key = 'note:new:' + item.id;
    card.appendChild(h('h2', { text: 'Notes' }));
    var nf = UI.field(key, { type: 'text', maxlength: '500', placeholder: 'Add a note…', 'aria-label': 'Add a note', autocomplete: 'off', enterkeyhint: 'done' }, '');
    function save() {
      var r = window.Store.addNote(item.id, nf.value);
      if (UI.done(r, 'Note added')) { delete UI.drafts[key]; nf.value = ''; }
    }
    nf.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    card.appendChild(h('div', { class: 'note-add' }, [nf, h('button', { type: 'button', class: 'btn primary', text: 'Add', onclick: save })]));
    var rows = [];
    if (item.note) rows.push({ id: 'older', text: item.note, label: 'Older note' });
    sel.notesFor(st, item.id).forEach(function (n) { rows.push({ id: n.id, text: n.text, tm: UI.noteTime(n.at) }); });
    if (!rows.length) card.appendChild(h('p', { class: 'helper', style: 'padding:0', text: 'Nothing yet. Jot down sizes, brands or what to buy.' }));
    rows.forEach(function (r) {
      var me = item.id + '/' + r.id;
      if (UI.noteEdit === me) {
        var ek = 'note:edit:' + me, ef = UI.field(ek, { type: 'text', maxlength: '500', 'aria-label': 'Edit note', autocomplete: 'off' }, r.text);
        function close() { UI.noteEdit = null; delete UI.drafts[ek]; rerender(); }
        function commit() {
          var res = r.id === 'older' ? window.Store.editItem(item.id, { note: ef.value }) : window.Store.editNote(r.id, ef.value);
          if (!res || res.ok === false) { UI.toast((res && res.message) || 'Could not save'); return; }
          close();
        }
        ef.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
        card.appendChild(h('div', { class: 'note-row editing' }, [r.label ? h('span', { class: 'note-pin', text: r.label }) : null, ef,
          h('div', { class: 'note-btns' }, [h('button', { type: 'button', class: 'btn primary', style: 'min-height:44px', text: 'Save', onclick: commit }),
            h('button', { type: 'button', class: 'btn ghost', style: 'min-height:44px', text: 'Cancel', onclick: close })])]));
        return;
      }
      card.appendChild(h('div', { class: 'note-row' }, [
        h('button', { type: 'button', class: 'note-main', 'aria-label': (r.label ? r.label + ': ' : 'Note: ') + r.text + '. Tap to edit', onclick: function () {
          UI.noteEdit = me; rerender();
          var f = document.querySelector('[data-k="note:edit:' + me + '"]'); if (f) { try { f.focus(); } catch (e) {} }
        } }, [r.label ? h('span', { class: 'note-pin', text: r.label }) : null, h('span', { class: 'tx', text: r.text }), r.tm ? h('span', { class: 'tm', text: r.tm }) : null]),
        r.id === 'older' ? null : h('button', { type: 'button', class: 'note-del', 'aria-label': 'Delete note', onclick: function () {
          UI.done(window.Store.deleteNote(r.id), 'Note deleted'); } }, UI.icon('trash', 20))]));
    });
    return card;
  }
  UI.screens.item = function (st, route) {
    var sel = S(), item = find(st, route.arg);
    if (!item) return null;
    var root = h('div', { class: 'screen' }), isL = item.kind === 'levels', n = item.levels.length;
    var lbl = item.category + ' · ' + (isL ? n + ' ' + sel.unitWord(item, n).trim() : (item.qty == null ? 'not counted' : item.qty + ' ' + sel.unitWord(item, item.qty)));
    root.appendChild(UI.lake(false, [UI.backBtn(), h('span', { class: 'label', text: item.category }),
      h('span', { class: 'chip-top glass', text: sel.amountText(item) }), UI.headline(item.name, true)]));
    var body = h('div', { class: 'body pull' });
    if (isL) {
      body.appendChild(h('div', { class: 'item-bottles glass' }, n ? bottleRow(item, true) : h('p', { class: 'helper', text: 'No ' + item.name + ' left. Add one below.' })));
    } else {
      body.appendChild(h('div', { class: 'item-count glass' }, [h('div', { class: 'big-count' }, [h('span', { class: 'n', text: item.qty == null ? '–' : String(item.qty) }),
        h('span', { class: 'u', text: item.qty == null ? 'Not counted yet' : sel.unitWord(item, item.qty) + ' on hand' })]),
        item.used > 0 ? h('p', { class: 'helper', style: 'padding:6px 0 0', text: item.used + ' ' + (item.category === 'Clothing' ? 'worn' : 'used') }) : null]));
    }
    var one = sel.unitWord(item, 1);
    body.appendChild(h('button', { type: 'button', class: 'btn primary big', onclick: function () { UI.use(item); } }, [UI.icon('minus', 24, '#2A1A1F'), isL ? 'Use 10%' : 'Used one' + (one ? ' ' + one : '')]));
    body.appendChild(h('p', { class: 'helper', text: isL ? (n ? 'Pick a pack, take 10% off it' : 'Nothing left to use') : 'Takes one off what is on hand and counts it as used' }));
    body.appendChild(h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', onclick: function () { UI.done(window.Store.addOne(item.id), 'Added one · ' + item.name); } }, '+ Add one' + (one ? ' ' + one : '')));
    body.appendChild(h('p', { class: 'helper', text: isL ? 'Adds a full one (100%)' : 'Adds one to what is on hand' }));
    body.appendChild(h('button', { type: 'button', class: 'btn text', style: 'align-self:flex-start', text: 'Remove (not used)', onclick: function () { UI.openRemove(item.id); } }));
    if (!isL && item.category === 'Clothing' && item.used > 0) {
      body.appendChild(h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', onclick: function () { UI.done(window.Store.markWashed(item.id), 'Marked ' + item.used + ' washed · ' + item.name); } }, 'Mark washed (' + item.used + ')'));
    }
    if (!isL && item.qty == null) {
      var cf = UI.field('item:' + item.id + ':count', { type: 'number', inputmode: 'numeric', min: '0', placeholder: 'How many on hand?', 'aria-label': 'Set count' }, '');
      body.appendChild(h('div', { style: 'display:flex;gap:8px' }, [cf, h('button', { type: 'button', class: 'btn primary', style: 'min-height:48px;flex:none', text: 'Set count', onclick: function () {
        var v = parseInt(cf.value, 10); if (isNaN(v) || v < 0) { UI.toast('Enter a number, 0 or more'); return; }
        delete UI.drafts['item:' + item.id + ':count']; UI.done(window.Store.setCount(item.id, v), 'Count set · ' + item.name); } })]));
    }
    body.appendChild(notesCard(st, item));
    // settings card
    var card = h('div', { class: 'set-card glass' });
    if (isL) {
      card.appendChild(h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Refillable' }),
        h('span', { class: 'sub', text: item.refillable ? 'On: empty bottles stay until refilled' : 'Off: a bottle at 0% is finished and removed' })]),
        UI.sw('Refillable', item.refillable, function (v) { UI.done(window.Store.setRefillable(item.id, v)); })]));
    }
    var step = isL ? 5 : 1, low = item.lowAt;
    card.appendChild(h('div', { class: 'set-row' }, [h('span', { class: 'lbl', text: 'Low mark' }),
      stepper('low mark', low + (isL ? '%' : ''), function () { UI.done(window.Store.editItem(item.id, { lowAt: Math.max(0, low - step) })); },
        function () { UI.done(window.Store.editItem(item.id, { lowAt: low + step })); })]));
    var defUnit = sel.unitWord({ name: item.name, category: item.category, kind: item.kind, unit: '' }, 2);
    var uf = UI.field('item:' + item.id + ':unit', { type: 'text', maxlength: '20', placeholder: defUnit || 'e.g. packs', id: 'f-unit', 'aria-labelledby': 'l-unit' }, item.unit);
    commitField(item, 'unit', uf, 'unit');
    card.appendChild(h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', id: 'l-unit', for: 'f-unit', text: 'Unit' }), uf]));
    var nf = UI.field('item:' + item.id + ':name', { type: 'text', maxlength: '40', id: 'f-name' }, item.name);
    commitField(item, 'name', nf, 'name');
    card.appendChild(h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 'f-name', text: 'Name' }), nf]));
    var cs = h('select', { class: 'field', id: 'f-cat', onchange: function (e) { var r = window.Store.editItem(item.id, { category: e.target.value }); if (!r || r.ok === false) UI.toast((r && r.message) || 'Could not save'); } },
      CATS.map(function (c) { var o = h('option', { value: c, text: c }); if (c === item.category) o.selected = true; return o; }));
    card.appendChild(h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 'f-cat', text: 'Category' }), cs]));
    body.appendChild(card);
    // fix a number
    var det = h('details', { class: 'disc glass' }, [h('summary', null, [h('span', { text: 'Fix a number' }), UI.icon('chevron', 22)])]);
    if (UI.discOpen) det.open = true;
    det.addEventListener('toggle', function () { UI.discOpen = det.open; });
    var inner = h('div', { class: 'inner' });
    function fixRow(label, val, fn) {
      inner.appendChild(h('div', { class: 'set-row' }, [h('span', { class: 'lbl', text: label }),
        stepper(label, String(val), function () { UI.done(fn(-1)); }, function () { UI.done(fn(1)); })]));
    }
    if (isL) fixRow('Finished so far', item.used, function (d) { return window.Store.adjustUsed(item.id, d); });
    else {
      fixRow('On hand', item.qty == null ? 0 : item.qty, function (d) { return window.Store.adjustQty(item.id, d); });
      fixRow(item.category === 'Clothing' ? 'Worn' : 'Used', item.used, function (d) { return window.Store.adjustUsed(item.id, d); });
    }
    det.appendChild(inner);
    body.appendChild(det);
    // recent
    var rec = sel.recentFor(st, item.id, 5), list = h('div', { class: 'list glass' });
    if (!rec.length) list.appendChild(h('div', { class: 'empty', text: 'No activity yet.' }));
    rec.forEach(function (e) { list.appendChild(h('div', { class: 'li' }, [h('span', { text: e.text }), h('span', { class: 'tm', text: UI.rel(e.at) })])); });
    body.appendChild(h('span', { class: 'sec-label', text: 'Recent' }));
    body.appendChild(list);
    // delete
    if (UI.confirmDel === item.id) {
      body.appendChild(h('div', { class: 'notice glass' }, [h('b', { text: 'Delete ' + item.name + '?' }), h('span', { class: 'helper', style: 'padding:0', text: 'This removes it from your kit. It cannot be undone.' }),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn danger', text: 'Yes, delete', onclick: function () {
            var cat = item.category; UI.confirmDel = null; var r = window.Store.deleteItem(item.id);
            if (UI.done(r)) { UI.toast('Deleted · ' + item.name); UI.go('#/cat/' + encodeURIComponent(cat)); } } }),
          h('button', { type: 'button', class: 'btn ghost', text: 'Keep it', onclick: function () { UI.confirmDel = null; rerender(); } })])]));
    } else body.appendChild(h('button', { type: 'button', class: 'btn danger', style: 'align-self:flex-start', text: 'Delete item', onclick: function () { UI.confirmDel = item.id; rerender(); } }));
    root.appendChild(body);
    return root;
  };


  /* ================= Book out screen ================= */
  function checkRow(r) {
    var btn = h('button', { type: 'button', class: 'check-row flat' + (r.done ? ' done' : ''), role: 'checkbox', 'aria-checked': r.done ? 'true' : 'false',
      onclick: function () { UI.done(window.Store.toggleHome(r.id, r.itemId)); } }, [
      h('span', { class: 'cbox' }, r.done ? UI.icon('check', 18, '#2A1A1F') : null),
      h('span', { class: 'ct' }, h('span', { class: 'tx', text: r.text })),
      r.hint ? h('span', { class: 'hint', text: r.hint }) : null]);
    if (r.auto) return btn;
    return h('div', { class: 'check-wrap' }, [btn, h('button', { type: 'button', class: 'note-del', 'aria-label': 'Delete ' + r.text, onclick: function () {
      UI.done(window.Store.deleteHome(r.id), 'Removed'); } }, UI.icon('trash', 20))]);
  }
  UI.screens.bookout = function (st) {
    var sel = S(), t = sel.trip(st, Date.now()), root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.backBtn(), UI.headline('Book out')]));
    var body = h('div', { class: 'body pull' });
    if (!t) {
      body.appendChild(h('div', { class: 'card glass' }, [h('b', { text: 'No book out set' }), h('span', { class: 'helper', style: 'padding:0', text: 'Set a date to get a countdown and a list of what to sort at home.' }),
        h('button', { type: 'button', class: 'btn primary', text: 'Set date', onclick: UI.openTripSheet })]));
      root.appendChild(body);
      return root;
    }
    var phaseTxt = t.phase === 'upcoming' ? 'In ' + UI.countdown(t.msLeft) : t.phase === 'out' ? (t.msLeft === null ? 'Booked out' : 'Booked out · back in ' + UI.countdown(t.msLeft)) : 'Welcome back';
    body.appendChild(h('div', { class: 'card glass trip-card' }, [
      h('span', { class: 'bo-big', style: 'font-size:30px', text: phaseTxt }),
      h('div', { class: 'syncline' }, [h('span', { text: 'Book out' }), h('span', { text: t.label })]),
      h('div', { class: 'syncline' }, [h('span', { text: 'Book in' }), h('span', { text: t.bookinLabel || 'Not set' })]),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:4px' }, [
        h('button', { type: 'button', class: 'btn ghost', text: 'Edit', onclick: UI.openTripSheet }),
        h('button', { type: 'button', class: 'btn danger', text: 'End trip', onclick: function () { UI.done(window.Store.endTrip(), 'Trip ended'); } })])]));
    var hl = sel.homeList(st, Date.now());
    function section(title, rows, extra) {
      body.appendChild(h('span', { class: 'sec-label', text: title }));
      body.appendChild(h('div', { class: 'rows', role: 'group', 'aria-label': title }, rows.map(checkRow)));
      if (extra) body.appendChild(extra);
    }
    if (!hl.total) body.appendChild(h('p', { class: 'empty-note', text: 'Nothing low. Enjoy your book out.' }));
    if (hl.buy.length) section('Buy at home', hl.buy);
    if (hl.bringBack.length) section('Bring back', hl.bringBack);
    body.appendChild(h('span', { class: 'sec-label', text: 'My list' }));
    if (hl.own.length) body.appendChild(h('div', { class: 'rows', role: 'group', 'aria-label': 'My list' }, hl.own.map(checkRow)));
    var key = 'home:new', hf = UI.field(key, { type: 'text', maxlength: '200', placeholder: 'Add to your list…', 'aria-label': 'Add to your list', autocomplete: 'off', enterkeyhint: 'done' }, '');
    function add() { var r = window.Store.addHome(hf.value); if (UI.done(r)) { delete UI.drafts[key]; hf.value = ''; } }
    hf.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    body.appendChild(h('div', { class: 'note-add' }, [hf, h('button', { type: 'button', class: 'btn primary', text: 'Add', onclick: add })]));
    root.appendChild(body);
    return root;
  };

  /* ================= History ================= */
  UI.screens.history = function (st, route) {
    var sel = S(), tab = route.params.tab === 'used' ? 'used' : 'restock';
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.headline('History')]));
    var body = h('div', { class: 'body pull' });
    function seg(id, label) {
      return h('button', { type: 'button', 'aria-pressed': tab === id ? 'true' : 'false', text: label, onclick: function () {
        history.replaceState(null, '', '#/history?tab=' + id); rerender(); } });
    }
    body.appendChild(h('div', { class: 'seg glass', role: 'group', 'aria-label': 'History type' }, [seg('restock', 'Brought in'), seg('used', 'Used')]));
    var days = sel.history(st, tab, 30);
    if (!days.length) body.appendChild(h('p', { class: 'empty-note', text: 'Nothing recorded in the last 30 days.' }));
    days.forEach(function (d) {
      var card = h('section', { class: 'day glass' }, [h('h2', { text: d.label })]);
      d.entries.forEach(function (e) {
        var item = find(st, e.itemId);
        var inner = [UI.badge(item ? UI.itemIcon(item, 22) : UI.icon('box', 22, '#F4F3FA'), true),
          h('span', { class: 'grow', style: 'flex:1;min-width:0;overflow-wrap:anywhere;font-weight:700', text: e.name }),
          e.isNew ? h('span', { class: 'tag new', text: 'New' }) : null,
          h('span', { class: 'units' + (tab === 'restock' ? ' in' : ''), text: (tab === 'used' && e.pct > 0 && item && item.kind === 'levels') ? e.unitText : (!e.units && e.isNew) ? '' : (tab === 'restock' ? '+' : '−') + (e.units || 0) + (e.unitText ? ' ' + e.unitText : '') })];
        card.appendChild(h(item ? 'a' : 'div', { class: 'hrow', href: item ? '#/item/' + encodeURIComponent(item.id) : null }, inner));
      });
      body.appendChild(card);
    });
    root.appendChild(body);
    return root;
  };

  /* ================= Search ================= */
  UI.screens.search = function (st, route) {
    var sel = S(), filter = route.params.filter || 'all';
    if (filter !== 'all' && filter !== 'low' && CATS.indexOf(filter) < 0) filter = 'all';
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.headline('Search')]));
    var body = h('div', { class: 'body pull' });
    var qf = UI.field('search:q', { type: 'search', placeholder: 'Search your kit', 'aria-label': 'Search items', enterkeyhint: 'search', autocomplete: 'off' }, '');
    qf.addEventListener('input', function () { rerender(); });
    body.appendChild(h('div', { class: 'search-field' }, [UI.icon('search', 22), qf]));
    var lowN = st.items.filter(function (i) { return sel.status(i) !== 'ok'; }).length, filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter' });
    function chip(id, label, n) {
      filters.appendChild(h('button', { type: 'button', class: 'fchip', 'aria-pressed': filter === id ? 'true' : 'false', onclick: function () {
        history.replaceState(null, '', '#/search?filter=' + encodeURIComponent(id)); rerender(); } }, [label, h('span', { style: 'opacity:.8', text: String(n) })]));
    }
    chip('all', 'All', st.items.length); chip('low', 'Low', lowN);
    sel.categories(st).forEach(function (c) { chip(c.name, c.name, c.count); });
    body.appendChild(filters);
    var q = UI.drafts['search:q'] || '', res = sel.search(st, q, filter), rows = h('div', { class: 'rows' });
    if (!res.length) rows.appendChild(h('p', { class: 'empty-note', text: q ? 'No match for "' + q + '".' : 'Nothing to show here.' }));
    res.forEach(function (item) {
      rows.appendChild(h('div', { class: 'row flat' }, [
        h('a', { class: 'rowlink', href: '#/item/' + encodeURIComponent(item.id) }, [UI.badge(UI.itemIcon(item, 22), true),
          h('span', { class: 'grow' }, [h('span', { class: 't1', text: item.name }), h('span', { class: 't2', text: item.category + ' · ' + sel.amountText(item) })]),
          UI.noteBadge(sel.noteCount(st, item.id))]),
        UI.statusTag(item), UI.minusBtn(item)]));
    });
    body.appendChild(rows);
    body.appendChild(h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', text: '+ Add item', onclick: function () { UI.openAdd({}); } }));
    root.appendChild(body);
    return root;
  };

  /* ================= shared bits ================= */
  var VERSION = 'v1.2.0';
  function today() { try { return S().dayKey(Date.now()); } catch (e) { return new Date().toISOString().slice(0, 10); } }
  function notifyOk(fn) { return !!(window.Notify && typeof window.Notify[fn] === 'function'); }
  function notifyCall(fn, arg) {
    if (!notifyOk(fn)) return Promise.resolve('unavailable');
    try { return Promise.resolve(window.Notify[fn](arg)).catch(function () { return 'unavailable'; }); } catch (e) { return Promise.resolve('unavailable'); }
  }
  function permText(r) {
    if (r === 'granted') return 'Reminders are allowed.';
    if (r === 'denied') return 'Reminders are blocked. You can turn them on in your phone settings.';
    return 'Reminders work in the Android app. In a browser, they stay off.';
  }
  function emptyStockCard(st) {
    var inb = UI.mode(st) === 'inbmt';
    return h('div', { class: 'card glass empty-card' }, [UI.badge(UI.icon(inb ? 'plus' : 'pack', 24, '#F4F3FA')),
      h('b', { text: 'Your stock is empty' }),
      h('span', { class: 'helper', style: 'padding:0', text: inb ? 'Tell the app what you have, then tap \u2212 when you use something.' : 'Pack your bag first, then move packed items into your stock.' }),
      inb ? h('a', { class: 'btn primary', href: '#/stockup', text: 'Add what you have' }) : h('a', { class: 'btn primary', href: '#/pack', text: 'Go to Pack' })]);
  }
  function enlistNudge(st) {
    var pr = st.profile || {};
    if (UI.mode(st) !== 'prepack' || pr.enlistNudgeDismissed) return null;
    var w = S().week(st); if (!w || !w.started) return null;
    return h('div', { class: 'nudge card glass' }, [
      h('div', { class: 'nudge-top' }, [
        h('div', { class: 'grow' }, [h('b', { text: 'Enlisted? Switch to stock mode' }), h('span', { class: 'helper', style: 'padding:0', text: 'Your packing list steps aside and you can add what you have.' })]),
        h('button', { type: 'button', class: 'nudge-x', 'aria-label': 'Dismiss', onclick: function () { window.Store.setProfile({ enlistNudgeDismissed: true }); } }, UI.icon('close', 20))]),
      h('button', { type: 'button', class: 'btn primary', text: 'Switch to stock mode', onclick: function () {
        var r = window.Store.setProfile({ mode: 'inbmt' });
        if (r && r.ok === false) { UI.toast(r.message || 'Could not save'); return; }
        UI.toast('Stock mode on'); if (!st.items.length) UI.go('#/stockup'); } })]);
  }
  function weekText(st) {
    if (!st.profile || !st.profile.enlistDate) return '';
    var w = S().week(st);
    if (!w) return '';
    if (w.started) return 'Week ' + w.week + ' of BMT';
    if (w.daysToGo == null) return '';
    if (w.daysToGo <= 0) return 'Enlistment day';
    return w.daysToGo + ' ' + UI.plural(w.daysToGo, 'day') + ' to enlistment';
  }
  function labelled(text, id, el) { return h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [h('label', { class: 'lbl', for: id, style: 'font-weight:700', text: text }), el]); }
  function timeField(key, id, val, onChange) {
    var f = UI.field(key, { type: 'time', id: id, 'aria-label': 'Reminder time' }, val);
    f.addEventListener('change', function () { delete UI.drafts[key]; onChange(f.value); });
    return f;
  }

  /* ================= Welcome (2 steps) ================= */
  UI.wel = { step: 1, mode: null, on: true, perm: null, busy: false };
  function focusHeading() {
    var hd = document.querySelector('#view h1.headline');
    if (hd) { hd.setAttribute('tabindex', '-1'); try { hd.focus({ preventScroll: true }); } catch (e) {} }
  }
  function modeCard(mode, ic, title, sub) {
    return h('button', { type: 'button', class: 'mode-card glass', onclick: function () { UI.wel.mode = mode; UI.wel.step = 2; rerender(); focusHeading(); } }, [
      h('span', { class: 'badge lg' }, UI.icon(ic, 30, '#F4F3FA')),
      h('span', { class: 'mc-txt' }, [h('span', { class: 'mc-t', text: title }), h('span', { class: 'mc-s', text: sub })]),
      UI.icon('chevron', 22)]);
  }
  UI.screens.welcome = function (st) {
    var w = UI.wel, P = window.PACKLIST || {}, root = h('div', { class: 'screen' });
    if (w.step === 1 || !w.mode) {
      root.appendChild(UI.lake(false, [UI.headline('BMT Packing Buddy')]));
      var b1 = h('div', { class: 'body pull' });
      b1.appendChild(h('p', { class: 'wel-slogan', text: 'BMT? I\u2019m always ready.' }));
      b1.appendChild(h('p', { class: 'wel-q', text: 'Where are you now?' }));
      b1.appendChild(h('div', { class: 'mode-cards' }, [
        modeCard('prepack', 'flag', 'Getting ready to enlist', 'Build your packing list'),
        modeCard('inbmt', 'tent', 'Already in BMT', 'Track what you have now')]));
      b1.appendChild(h('p', { class: 'foot wel-disc', text: P.disclaimer || '' }));
      root.appendChild(b1);
      return root;
    }
    root.appendChild(UI.lake(false, [
      h('button', { type: 'button', class: 'round-btn glass back', 'aria-label': 'Back to the first step', onclick: function () { w.step = 1; rerender(); focusHeading(); } }, UI.icon('back', 24)),
      UI.headline('Nearly there')]));
    var body = h('div', { class: 'body pull' });
    var df = UI.field('wel:date', { type: 'date', id: 'w-date', 'aria-label': 'Enlistment date' }, '');
    var tf = UI.field('wel:time', { type: 'time', id: 'w-time', 'aria-label': 'Reminder time' }, '22:00');
    var perm = h('div', { class: 'set-row col' }, [
      h('button', { type: 'button', class: 'btn ghost', disabled: w.busy, onclick: function () {
        w.busy = true; rerender();
        notifyCall('requestPermission').then(function (r) { w.busy = false; w.perm = r || 'unavailable'; rerender(); }); } }, [UI.icon('bell', 20), 'Allow notifications']),
      w.perm ? h('span', { class: 'sub', role: 'status', text: permText(w.perm) }) : null]);
    body.appendChild(h('div', { class: 'set-card glass' }, [
      h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 'w-date', text: 'Enlistment date (optional)' }), df]),
      h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Nightly stock check' }), h('span', { class: 'sub', text: 'A reminder before lights out' })]),
        UI.sw('Nightly stock check', w.on, function (v) { w.on = v; rerender(); })]),
      w.on ? h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 'w-time', text: 'Reminder time' }), tf]) : null,
      w.on ? perm : null]));
    body.appendChild(h('button', { type: 'button', class: 'btn primary big', text: 'Start', onclick: function () {
      var d = (UI.drafts['wel:date'] || '').trim(), t = (UI.drafts['wel:time'] || '22:00') || '22:00', mode = w.mode || 'prepack';
      var r = window.Store.setProfile({ mode: mode, enlistDate: d || null, reminderOn: !!w.on, reminderTime: t, onboarded: true });
      if (r && r.ok === false) { UI.toast(r.message || 'Could not save'); return; }
      delete UI.drafts['wel:date']; delete UI.drafts['wel:time'];
      UI.wel.step = 1; UI.wel.mode = null;
      if (notifyOk('reschedule')) { try { window.Notify.reschedule(); } catch (e) {} }
      UI.go(mode === 'inbmt' ? '#/stockup' : '#/pack'); rerender();
      if (!UI.tut) UI.openTutorial(mode);
    } }));
    root.appendChild(body);
    return root;
  };

  /* ================= Tutorial overlay ================= */
  function clockWord(hhmm) {
    var m = /^(\d\d):(\d\d)$/.exec(hhmm || ''); if (!m) return '10pm';
    var hr = parseInt(m[1], 10), mi = m[2], ap = hr < 12 ? 'am' : 'pm';
    return (hr % 12 || 12) + (mi === '00' ? '' : ':' + mi) + ap;
  }
  function tutCards(mode, pr) {
    var t = clockWord(pr && pr.reminderOn !== false ? pr.reminderTime : null);
    var use = { ic: 'minus', t: 'Tap − to log what you use', p: 'The big round button at the bottom logs one use in a second.' };
    var chk = { ic: 'moon', t: t + ' stock check', p: 'A reminder before lights out shows what is running low.' };
    if (mode === 'inbmt') return [
      { ic: 'plus', t: 'Add what you have', p: 'Tap Add, then set how many of each thing you brought in.' }, use,
      { ic: 'moon', t: t + ' stock check before lights out', p: 'A short reminder shows what is running low and what to wash.' }];
    return [
      { ic: 'check', t: 'Tick items as you pack', p: 'Tap a row when it is in your bag. Tap the cart if you still need to buy it.' },
      { ic: 'download', t: 'Move packed items into stock', p: 'One tap turns what you packed into your stock list.' }, use, chk];
  }
  UI.openTutorial = function (mode) {
    if (UI.tut) return;
    mode = mode || UI.mode();
    var cards = tutCards(mode, UI.state && UI.state.profile), i = 0, opener = document.activeElement;
    var appEl = document.getElementById('app'), host = h('div', { class: 'tut', id: 'tut' });
    var card = h('div', { class: 'tut-card glass', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tut-h' });
    host.appendChild(UI.lake(false));
    host.appendChild(card);
    function finish() {
      document.removeEventListener('keydown', onKey, true);
      host.remove(); UI.tut = null;
      if (appEl) { appEl.removeAttribute('inert'); appEl.removeAttribute('aria-hidden'); }
      try { window.Store.setProfile({ tutorialDone: true }); } catch (e) {}
      if (opener && document.contains(opener) && opener.focus) { try { opener.focus(); } catch (e) {} }
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); finish(); return; }
      if (e.key !== 'Tab') return;
      var f = card.querySelectorAll('button'); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (!card.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    function paint() {
      var c = cards[i], last = i === cards.length - 1, dots = h('div', { class: 'tut-dots', 'aria-hidden': 'true' });
      cards.forEach(function (x, k) { dots.appendChild(h('span', { class: 'tut-dot' + (k === i ? ' on' : '') })); });
      var head = h('h2', { class: 'tut-h', id: 'tut-h', tabindex: '-1', text: c.t });
      card.textContent = '';
      UI.append(card, [
        h('span', { class: 'tut-ic', 'aria-hidden': 'true' }, UI.icon(c.ic, 48, '#F0B9A8')),
        h('p', { class: 'tut-step', text: 'Step ' + (i + 1) + ' of ' + cards.length }), head,
        h('p', { class: 'tut-p', text: c.p }), dots,
        h('div', { class: 'tut-btns' }, [
          h('button', { type: 'button', class: 'btn primary big', text: last ? 'Let’s go' : 'Next', onclick: function () { if (last) finish(); else { i++; paint(); } } }),
          last ? null : h('button', { type: 'button', class: 'btn text', text: 'Skip', onclick: finish })])]);
      try { head.focus({ preventScroll: true }); } catch (e) {}
    }
    UI.tut = { host: host };
    if (appEl) { appEl.setAttribute('inert', ''); appEl.setAttribute('aria-hidden', 'true'); }
    document.body.appendChild(host);
    document.addEventListener('keydown', onKey, true);
    paint();
  };

  /* ================= Pack ================= */
  UI.packFilter = 'todo';
  var FILTERS = [['todo', 'To pack'], ['buy', 'To buy'], ['packed', 'Packed']];
  function statusWord(it) { return it.status === 'packed' ? 'Packed' : it.status === 'buy' ? 'Need to buy' : 'Not packed yet'; }
  UI.openPackInfo = function (it) {
    UI.openSheet(it.name, function (box) {
      UI.append(box, [
        it.tip ? h('p', { class: 'pr-tip', text: it.tip }) : null,
        h('div', { class: 'set-card flat' }, [
          h('div', { class: 'set-row' }, [h('span', { class: 'lbl', text: 'Suggested' }), h('span', { class: 'val', style: 'text-align:right', text: it.qty ? (/^\d+$/.test(it.qty) ? it.qty : it.qty) : '1' })]),
          h('div', { class: 'set-row' }, [h('span', { class: 'lbl', text: 'Status' }), h('span', { class: 'val', style: 'text-align:right', text: statusWord(it) })])]),
        h('button', { type: 'button', class: 'btn danger', text: 'Remove from my list', onclick: function () {
          UI.closeSheet(); UI.done(window.Store.hidePackItem(it.id), 'Removed · ' + it.name); } })]);
    }, { name: 'packinfo', focus: '.btn.ghost' });
  };
  function packRow(it) {
    var packed = it.status === 'packed', buy = it.status === 'buy';
    var sub = [it.qty ? (/^\d+$/.test(it.qty) ? 'Bring ' + it.qty : it.qty) : null, it.custom ? 'Mine' : null, it.moved ? 'In your stock' : null].filter(Boolean).join(' · ');
    var main = h('button', { type: 'button', class: 'pr-main', role: 'checkbox', 'aria-checked': packed ? 'true' : 'false',
      oncontextmenu: function (e) { e.preventDefault(); UI.openPackInfo(it); },
      onclick: function () { UI.done(window.Store.setPackStatus(it.id, 'packed')); } }, [
      h('span', { class: 'pr-check' }, packed ? UI.icon('check', 20, '#2A1A1F') : null),
      h('span', { class: 'pr-txt' }, [h('span', { class: 'pr-nm', text: it.name }), sub ? h('span', { class: 'pr-sub', text: sub }) : null])]);
    var cart = h('button', { type: 'button', class: 'pr-cart', 'aria-pressed': buy ? 'true' : 'false', 'aria-label': 'Need to buy ' + it.name,
      onclick: function () { UI.done(window.Store.setPackStatus(it.id, 'buy')); } }, UI.icon('cart', 22));
    var info = h('button', { type: 'button', class: 'pr-info', 'aria-label': 'About ' + it.name, onclick: function () { UI.openPackInfo(it); } }, UI.icon('info', 22));
    return h('div', { class: 'pr flat' + (packed ? ' is-packed' : '') + (buy ? ' is-buy' : '') }, [main, cart, info]);
  }
  UI.openAddPack = function () {
    var P = window.PACKLIST || { groups: [] }, m = { track: false, kind: 'count', group: 'recommend', category: CATS[0] };
    UI.openSheet('Add my own item', function (box) {
      var nm = h('input', { type: 'text', class: 'field', id: 'p-name', maxlength: '40', placeholder: 'e.g. Reading book', autocomplete: 'off' });
      var qty = h('input', { type: 'text', class: 'field', id: 'p-qty', maxlength: '20', placeholder: 'e.g. 2', autocomplete: 'off' });
      var grp = h('select', { class: 'field', id: 'p-grp', onchange: function (e) { m.group = e.target.value; } },
        P.groups.filter(function (g) { return g.key !== 'leave'; }).map(function (g) { var o = h('option', { value: g.key, text: g.label }); if (g.key === m.group) o.selected = true; return o; }));
      var err = h('p', { class: 'helper', role: 'alert', style: 'color:#FFB4BA;min-height:0' });
      var dyn = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
      function paint() {
        dyn.textContent = '';
        dyn.appendChild(h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Track it as stock' }), h('span', { class: 'sub', text: 'Lets you log when you use it' })]),
          UI.sw('Track it as stock', m.track, function (v) { m.track = v; paint(); })]));
        if (!m.track) return;
        var cat = h('select', { class: 'field', id: 'p-cat', onchange: function (e) { m.category = e.target.value; } }, CATS.map(function (c) { var o = h('option', { value: c, text: c }); if (c === m.category) o.selected = true; return o; }));
        var seg = h('div', { class: 'seg flat', role: 'group', 'aria-label': 'How to track it' });
        [['count', 'Count'], ['levels', 'Percent (%)']].forEach(function (k) {
          seg.appendChild(h('button', { type: 'button', 'aria-pressed': m.kind === k[0] ? 'true' : 'false', text: k[1], onclick: function () { m.kind = k[0]; paint(); } }));
        });
        UI.append(dyn, [labelled('Category', 'p-cat', cat), seg,
          h('p', { class: 'helper', style: 'padding:0', text: m.kind === 'levels' ? 'For bottles, tubes and packs. You tap to use 10% at a time.' : 'For things you count, like pairs or pieces.' })]);
      }
      paint();
      UI.append(box, [labelled('Name', 'p-name', nm), labelled('How many', 'p-qty', qty), labelled('Group', 'p-grp', grp), dyn, err,
        h('button', { type: 'button', class: 'btn primary', text: 'Add to my list', onclick: function () {
          var name = nm.value.trim(); if (!name) { err.textContent = 'Give it a name first.'; nm.focus(); return; }
          var q = qty.value.trim(), n = parseInt(q, 10);
          var spec = { name: name, qty: q || '1', group: m.group, category: m.track ? m.category : null, kind: m.track ? m.kind : null, unit: '', count: m.track ? (isNaN(n) || n < 1 ? 1 : n) : null };
          var r = window.Store.addPackItem(spec);
          if (!r || r.ok === false) { err.textContent = (r && r.message) || 'Could not add that.'; return; }
          UI.closeSheet(); UI.toast('Added · ' + name); } })]);
    }, { name: 'addpack', focus: '#p-name', doneText: 'Cancel' });
  };
  UI.openPackMore = function () {
    UI.openSheet('More', function (box) {
      UI.append(box, [h('p', { class: 'helper', text: 'Puts every item back to not packed and removes the items you added. Your stock is not changed.' }),
        h('button', { type: 'button', class: 'btn danger', text: 'Reset list', onclick: function () {
          UI.closeSheet();
          UI.confirm('Reset list?', 'This puts every item back to not packed and removes the items you added. Your stock is not changed.', 'Reset list', function () {
            UI.done(window.Store.resetPacking(), 'List reset'); }, true); } })]);
    }, { name: 'packmore', focus: '.btn.danger' });
  };
  UI.screens.pack = function (st) {
    if (UI.mode(st) === 'inbmt') return null;
    var P = S().packing(st), c = P.counts, I = (window.PACKLIST || {}), f = UI.packFilter;
    if (f !== 'todo' && f !== 'buy' && f !== 'packed') f = UI.packFilter = 'todo';
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.headline('Pack')]));
    var body = h('div', { class: 'body pull' });
    var pct = c.total ? Math.round(100 * c.packed / c.total) : 0;
    body.appendChild(h('div', { class: 'card glass pack-prog' }, [
      h('div', { class: 'pp-top' }, [h('span', { class: 'bo-big', style: 'font-size:36px', text: String(c.packed) }), h('span', { class: 'bo-sub', style: 'font-size:16px', text: 'of ' + c.total + ' packed' })]),
      h('span', { class: 'bo-line', role: 'img', 'aria-label': c.packed + ' of ' + c.total + ' packed' }, h('span', { style: 'width:' + pct + '%' }))]));
    var counts = { todo: Math.max(0, c.total - c.packed), buy: c.buy, packed: c.packed };
    body.appendChild(h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter list' }, FILTERS.map(function (x) {
      return h('button', { type: 'button', class: 'fchip', 'aria-pressed': f === x[0] ? 'true' : 'false', onclick: function () { UI.packFilter = x[0]; rerender(); } },
        [x[1], h('span', { style: 'opacity:.8', text: String(counts[x[0]]) })]);
    })));
    var shown = 0;
    P.groups.forEach(function (g) {
      if (g.key === 'leave') return;
      var items = g.items.filter(function (it) { return f === 'todo' ? it.status !== 'packed' : it.status === f; });
      if (!items.length) return;
      shown += items.length;
      body.appendChild(h('span', { class: 'sec-label pr-group', text: g.label }));
      body.appendChild(h('div', { class: 'rows' }, items.map(packRow)));
    });
    if (!shown) body.appendChild(h('p', { class: 'empty-note', text: f === 'buy' ? 'Nothing to buy. Tap the cart on an item to add it here.' : f === 'packed' ? 'Nothing packed yet. Tap a row when it is in your bag.' : 'Everything is packed.' }));
    body.appendChild(h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', onclick: UI.openAddPack }, [UI.icon('plus', 20), 'Add my own item']));
    if (I.issued && I.issued.text) body.appendChild(h('p', { class: 'foot pr-issued', text: I.issued.text }));
    body.appendChild(h('button', { type: 'button', class: 'btn text pr-more', text: 'More', onclick: UI.openPackMore }));
    if (P.toMove > 0) {
      body.appendChild(h('div', { class: 'move-bar' }, h('button', { type: 'button', class: 'btn primary big', onclick: function () {
        var r = window.Store.movePackedToStock(); UI.done(r, (r && r.message) || 'Moved into your stock'); } },
        [UI.icon('download', 22, '#2A1A1F'), 'Move ' + P.toMove + ' packed ' + UI.plural(P.toMove, 'item') + ' into my stock'])));
    }
    root.appendChild(body);
    return root;
  };

  /* ================= Stock up ================= */
  UI.stock = {};
  function starterGroups(st) {
    var sel = S();
    if (typeof sel.starterList === 'function') return sel.starterList(st) || [];
    var by = {}, order = [];   // fallback until the store ships starterList
    ((window.PACKLIST || {}).items || []).forEach(function (it) {
      if (!it.stock) return;
      var c = it.stock.category; if (!by[c]) { by[c] = []; order.push(c); }
      by[c].push({ id: it.id, name: it.name, unit: it.stock.unit, kind: it.stock.kind, have: 0 });
    });
    return order.map(function (c) { return { category: c, items: by[c] }; });
  }
  UI.screens.stockup = function (st) {
    var root = h('div', { class: 'screen' }), groups = starterGroups(st), cat = {}, bar, barBtn;
    groups.forEach(function (g) { g.items.forEach(function (it) { cat[it.id] = g.category; }); });
    function total() { var n = 0; for (var k in UI.stock) if (UI.stock[k] > 0 && cat[k]) n++; return n; }
    function paintBar() {
      var n = total(); barBtn.disabled = n === 0;
      barBtn.lastChild.textContent = n ? 'Add ' + n + ' ' + UI.plural(n, 'item') + ' to my stock' : 'Pick what you have';
    }
    root.appendChild(UI.lake(false, [UI.backBtn(), UI.headline('What do you have now?')]));
    var body = h('div', { class: 'body pull' });
    body.appendChild(h('p', { class: 'helper su-help', text: 'Tap + for each thing you have. Skip anything you do not have.' }));
    groups.forEach(function (g) {
      if (!g.items || !g.items.length) return;
      body.appendChild(h('span', { class: 'sec-label pr-group', text: g.category }));
      body.appendChild(h('div', { class: 'rows' }, g.items.map(function (it) {
        var q = UI.stock[it.id] || 0, val = h('span', { class: 'su-n', role: 'status', 'aria-label': it.name + ' count', text: String(q) });
        var minus = h('button', { type: 'button', class: 'su-btn', 'aria-label': 'One less ' + it.name, disabled: q <= 0, onclick: function () { set(q - 1); } }, UI.icon('minusPlain', 22));
        var plus = h('button', { type: 'button', class: 'su-btn plus', 'aria-label': 'One more ' + it.name, onclick: function () { set(q + 1); } }, UI.icon('plus', 22));
        var row = h('div', { class: 'su-row flat' + (q > 0 ? ' on' : '') }, [
          UI.badge(UI.itemIcon({ name: it.name, kind: it.kind, category: g.category }, 22), true),
          h('span', { class: 'grow' }, [h('span', { class: 't1', text: it.name }),
            (it.unit || it.have > 0) ? h('span', { class: 't2', text: [it.unit || null, it.have > 0 ? 'You have ' + it.have : null].filter(Boolean).join(' · ') }) : null]),
          h('span', { class: 'su-step' }, [minus, val, plus])]);
        function set(v) {
          q = Math.max(0, Math.min(99, v)); UI.stock[it.id] = q; val.textContent = String(q);
          minus.disabled = q <= 0; row.classList.toggle('on', q > 0); paintBar();
        }
        return row;
      })));
    });
    body.appendChild(h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', onclick: function () { UI.openAdd({}); } }, [UI.icon('plus', 20), 'Add something else']));
    barBtn = h('button', { type: 'button', class: 'btn primary big', onclick: function () {
      var list = [];
      groups.forEach(function (g) { g.items.forEach(function (it) { var n = UI.stock[it.id] || 0; if (n > 0) list.push({ id: it.id, qty: n }); }); });
      if (!list.length) return;
      if (typeof window.Store.addStarterStock !== 'function') { UI.toast('Stock adding is not ready yet'); return; }
      var r = window.Store.addStarterStock(list);
      if (UI.done(r, (r && r.message) || 'Added to your stock')) { UI.stock = {}; UI.go('#/'); }
    } }, [UI.icon('download', 22, '#2A1A1F'), h('span', { text: 'Pick what you have' })]);
    bar = h('div', { class: 'move-bar' }, barBtn);
    body.appendChild(bar);
    paintBar();
    root.appendChild(body);
    return root;
  };

  /* ================= Settings ================= */
  function saveFile(name, text) {
    var blob = new Blob([text], { type: 'application/json' }), url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name, style: 'display:none' });
    document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1000);
  }
  function backupName() { return 'bmt-pack-backup-' + today() + '.json'; }
  UI.moreOpen = false;
  UI.screens.settings = function (st) {
    var pr = st.profile || {}, mode = UI.mode(st);
    var root = h('div', { class: 'screen' });
    root.appendChild(UI.lake(false, [UI.backBtn(), UI.headline('Settings')]));
    var body = h('div', { class: 'body pull' });
    function setP(patch, msg) {
      var r = window.Store.setProfile(patch);
      if (r && r.ok === false) { UI.toast(r.message || 'Could not save'); return; }
      if (notifyOk('reschedule')) { try { window.Notify.reschedule(); } catch (e) {} }
      if (msg) UI.toast(msg);
    }
    /* Reminder */
    if (UI.notifStatus === undefined && !UI.notifBusy) {
      UI.notifBusy = true;
      notifyCall('status').then(function (r) { UI.notifBusy = false; UI.notifStatus = r || 'unavailable'; if (UI.parse().name === 'settings') rerender(); });
    }
    var ns = UI.notifStatus, nsText = ns === undefined ? 'Checking…' : ns === 'granted' ? 'On' : ns === 'denied' ? 'Blocked' : 'Not in this browser';
    body.appendChild(h('span', { class: 'sec-label', text: 'Reminder' }));
    body.appendChild(h('div', { class: 'set-card glass' }, [
      h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Nightly stock check' }), h('span', { class: 'sub', text: 'A reminder before lights out' })]),
        UI.sw('Nightly stock check', !!pr.reminderOn, function (v) { setP({ reminderOn: v }); })]),
      pr.reminderOn ? h('div', { class: 'set-row' }, [h('label', { class: 'lbl', for: 's-time', text: 'Time' }),
        h('div', { style: 'width:140px' }, timeField('settings:time', 's-time', pr.reminderTime || '22:00', function (v) { if (v) setP({ reminderTime: v }, 'Reminder time saved'); }))]) : null,
      h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Notifications' }), h('span', { class: 'sub', text: nsText })]),
        ns === 'granted' ? null : h('button', { type: 'button', class: 'btn ghost', text: 'Allow', onclick: function () {
          notifyCall('requestPermission').then(function (r) { UI.notifStatus = r || 'unavailable'; UI.toast(permText(r)); rerender(); }); } })]),
      h('div', { class: 'set-row col' }, [h('button', { type: 'button', class: 'btn ghost', onclick: function () {
        if (!notifyOk('test')) { UI.toast(permText('unavailable')); return; }
        notifyCall('test').then(function (r) { if (r === 'unavailable') UI.toast(permText('unavailable')); else UI.toast('Test reminder coming in 5 seconds'); }); } }, [UI.icon('bell', 20), 'Send a test reminder'])])]));
    /* BMT */
    var ef = UI.field('settings:enlist', { type: 'date', id: 's-enlist', 'aria-label': 'Enlistment date' }, pr.enlistDate || '');
    ef.addEventListener('change', function () { delete UI.drafts['settings:enlist']; setP({ enlistDate: ef.value || null }, 'Saved'); });
    var trip = S().trip(st, Date.now());
    body.appendChild(h('span', { class: 'sec-label', text: 'BMT' }));
    body.appendChild(h('div', { class: 'set-card glass' }, [
      h('div', { class: 'set-row col' }, [h('span', { class: 'lbl', id: 's-mode-l', text: 'Where are you now?' }),
        h('div', { class: 'seg flat', role: 'group', 'aria-labelledby': 's-mode-l' }, [['prepack', 'Getting ready'], ['inbmt', 'Already in BMT']].map(function (m) {
          return h('button', { type: 'button', 'aria-pressed': mode === m[0] ? 'true' : 'false', text: m[1], onclick: function () {
            if (mode !== m[0]) setP({ mode: m[0] }, m[0] === 'inbmt' ? 'Stock mode on' : 'Packing mode on'); } });
        })),
        h('span', { class: 'sub', text: mode === 'inbmt' ? 'The Add tab replaces Pack.' : 'Switch to Already in BMT once you enlist.' })]),
      h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 's-enlist', text: 'Enlistment date' }), ef,
        h('span', { class: 'sub', text: weekText(st) || 'Optional. Shows your BMT week on Home.' })]),
      h('a', { class: 'set-row set-link', href: '#/stockup' }, [h('span', { class: 'grow' }, [h('span', { class: 'lbl', text: 'Add what you have' }), h('span', { class: 'sub', text: 'Quick-add common items to your stock' })]), UI.icon('chevron', 22)]),
      h('a', { class: 'set-row set-link', href: '#/bookout' }, [h('span', { class: 'grow' }, [h('span', { class: 'lbl', text: 'Book out' }), h('span', { class: 'sub', text: trip ? trip.label : 'Countdown and home list' })]), UI.icon('chevron', 22)])]));
    /* Your data */
    var fileIn = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none', 'aria-label': 'Choose a backup file', onchange: function () {
      var file = fileIn.files && fileIn.files[0]; if (!file) return;
      var rd = new FileReader();
      rd.onload = function () {
        fileIn.value = '';
        UI.confirm('Restore this backup?', 'This replaces everything in the app with the backup: your list, your stock and your settings.', 'Restore', function () {
          var r = window.Store.importBackup(String(rd.result || ''));
          if (UI.done(r, 'Backup restored')) { if (notifyOk('reschedule')) { try { window.Notify.reschedule(); } catch (e) {} } }
        });
      };
      rd.onerror = function () { UI.toast('Could not read that file'); };
      rd.readAsText(file);
    } });
    var backBtns = [
      h('button', { type: 'button', class: 'btn ghost', onclick: function () {
        var txt = window.Store.exportBackup(); saveFile(backupName(), txt); UI.toast('Backup saved to your downloads'); } }, [UI.icon('download', 20), 'Backup']),
      h('button', { type: 'button', class: 'btn ghost', onclick: function () { fileIn.click(); } }, [UI.icon('upload', 20), 'Restore'])];
    body.appendChild(h('span', { class: 'sec-label', text: 'Your data' }));
    body.appendChild(h('div', { class: 'card glass' }, [h('span', { class: 'helper', style: 'padding:0', text: 'Your data stays on this phone. Save a backup file to keep a copy.' }),
      h('div', { class: 'btn-row' }, backBtns), fileIn,
      h('button', { type: 'button', class: 'btn danger', text: 'Reset everything', onclick: function () {
        UI.confirm('Reset everything?', 'This deletes your list, your stock, your notes and your settings from this phone. Download a backup first if you want to keep a copy.', 'Delete everything', function () {
          var pc = Promise.resolve();
          if (notifyOk('cancelAll')) { try { pc = Promise.resolve(window.Notify.cancelAll()).catch(function () {}); } catch (e) {} }
          pc.then(function () { try { localStorage.clear(); } catch (e) {} location.hash = '#/'; location.reload(); });
        }, true); } })]));
    /* More settings (rare) */
    var tf = UI.field('settings:title', { type: 'text', maxlength: '40', id: 'f-title' }, st.title);
    function commit() {
      var v = tf.value.trim(); delete UI.drafts['settings:title'];
      if (v === st.title) { tf.value = st.title; return; }
      var r = window.Store.setTitle(v); if (!r || r.ok === false) { UI.toast((r && r.message) || 'Title must be 1 to 40 characters'); tf.value = st.title; }
    }
    tf.addEventListener('blur', commit);
    tf.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); tf.blur(); } });
    var det = h('details', { class: 'disc glass' }, [h('summary', null, [h('span', { text: 'More settings' }), UI.icon('chevron', 22)]),
      h('div', { class: 'inner' }, [
        h('div', { class: 'set-row col' }, [h('label', { class: 'lbl', for: 'f-title', text: 'Title' }), tf]),
        h('div', { class: 'set-row' }, [h('div', { style: 'display:flex;flex-direction:column;min-width:0' }, [h('span', { class: 'lbl', text: 'Reduce glass effects' }), h('span', { class: 'sub', text: 'Solid panels, easier on older phones' })]),
          UI.sw('Reduce glass effects', UI.prefs.reduce, function (v) { UI.prefs.reduce = v; UI.savePrefs(); UI.applyPrefs(); rerender(); })])])]);
    if (UI.moreOpen) det.open = true;
    det.addEventListener('toggle', function () { UI.moreOpen = det.open; });
    body.appendChild(det);
    /* About */
    body.appendChild(h('span', { class: 'sec-label', text: 'About' }));
    body.appendChild(h('div', { class: 'card glass' }, [
      h('div', { class: 'syncline' }, [h('span', { text: 'BMT Packing Buddy \u00b7 BMT? I\u2019m always ready.' }), h('span', { text: VERSION })]),
      h('span', { class: 'helper', style: 'padding:0', text: (window.PACKLIST && window.PACKLIST.disclaimer) || '' }),
      h('button', { type: 'button', class: 'btn ghost', style: 'align-self:flex-start', text: 'Show the tutorial again', onclick: function () { UI.openTutorial(mode); } })]));
    root.appendChild(body);
    return root;
  };

  /* ================= Sheets ================= */
  UI.levelSheet = function (id, index) {
    var st = window.Store.getState(), item = find(st, id);
    if (!item || item.levels[index] == null) return;
    var val = item.levels[index], many = item.levels.length > 1;
    UI.openSheet(many ? 'Bottle #' + (index + 1) : item.name, function (box) {
      var prev = h('div', { style: 'display:flex;justify-content:center' }), read = h('div', { class: 'readout' }), warn = h('p', { class: 'helper', style: 'text-align:center;min-height:20px' });
      var slider = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(val), 'aria-label': 'Level in percent' });
      function paint() {
        val = parseInt(slider.value, 10); prev.textContent = ''; prev.appendChild(UI.bottle(val, 'tall'));
        read.textContent = val + '%'; warn.textContent = (!item.refillable && val === 0) ? 'Saving at 0% finishes this one.' : '';
      }
      slider.addEventListener('input', paint);
      var cur = find(window.Store.getState(), id);
      UI.append(box, [h('p', { class: 'helper', style: 'text-align:center', text: item.name }), prev, h('div', { class: 'slider-wrap' }, [read, slider, warn]),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn primary', text: 'Save', onclick: function () {
            var r = window.Store.setLevel(id, index, val); UI.closeSheet(); UI.done(r, (val === 0 && !item.refillable ? 'Finished · ' : 'Saved · ') + item.name); } }),
          h('button', { type: 'button', class: 'btn ghost', text: 'Finished', onclick: function () {
            var r = window.Store.finishContainer(id, index); UI.closeSheet(); UI.done(r, 'Finished · ' + item.name); } }),
          h('button', { type: 'button', class: 'btn text', text: 'Cancel', onclick: UI.closeSheet })])]);
      paint();
    }, { noDone: true, focus: 'input[type=range]', name: 'level' });
  };



  /* ================= Remove (not used) sheet ================= */
  var REASONS = [['took home', 'Took home'], ['gave away', 'Gave away'], ['threw away', 'Threw away'], ['expired', 'Expired']];
  UI.openRemove = function (id, pre) {
    var item0 = find(window.Store.getState(), id);
    if (!item0) return;
    var m = { picked: {}, n: 1, reason: 'took home' };
    if (item0.kind === 'levels' && typeof pre === 'number' && item0.levels[pre] !== undefined) m.picked[pre] = true;
    UI.openSheet('Remove', function (box) {
      var dyn = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
      box.appendChild(dyn);
      function paint() {
        var item = find(window.Store.getState(), id);
        dyn.textContent = '';
        if (!item) { UI.closeSheet(); return; }
        var lv = item.kind === 'levels', count;
        dyn.appendChild(h('p', { class: 'helper', style: 'text-align:center', text: item.name + ' · ' + S().amountText(item) }));
        if (lv) {
          var keys = Object.keys(m.picked).filter(function (k) { return m.picked[k] && item.levels[+k] !== undefined; });
          count = keys.length;
          dyn.appendChild(h('p', { class: 'helper pk-sub', style: 'text-align:center', text: item.levels.length ? 'Pick what to remove' : 'Nothing left to remove' }));
          var packs = h('div', { class: 'packs', role: 'group', 'aria-label': 'Packs to remove' });
          item.levels.forEach(function (pct, i) {
            var on = !!m.picked[i];
            packs.appendChild(h('button', { type: 'button', class: 'pk', 'aria-pressed': on ? 'true' : 'false', 'aria-label': 'Pack ' + (i + 1) + ', ' + pct + '%',
              onclick: function () { m.picked[i] = !m.picked[i]; paint(); } }, [UI.bottle(pct, 'row'), h('span', { class: 'pc', text: pct + '%' }),
              h('span', { class: 'st', text: on ? 'Remove' : '' })]));
          });
          dyn.appendChild(packs);
        } else {
          var max = item.qty || 0;
          m.n = Math.max(1, Math.min(m.n, max || 1)); count = max ? m.n : 0;
          dyn.appendChild(max ? h('div', { style: 'display:flex;justify-content:center' }, stepper('amount to remove', String(m.n),
            function () { m.n = Math.max(1, m.n - 1); paint(); }, function () { m.n = Math.min(max, m.n + 1); paint(); })) : h('p', { class: 'helper', style: 'text-align:center', text: 'Nothing to remove' }));
        }
        dyn.appendChild(h('div', { class: 'filters', style: 'flex-wrap:wrap;overflow:visible', role: 'group', 'aria-label': 'Reason' }, REASONS.map(function (r) {
          return h('button', { type: 'button', class: 'fchip', 'aria-pressed': m.reason === r[0] ? 'true' : 'false', text: r[1], onclick: function () { m.reason = r[0]; paint(); } });
        })));
        dyn.appendChild(h('p', { class: 'helper', style: 'text-align:center', text: "Doesn't count as used." }));
        dyn.appendChild(h('button', { type: 'button', class: 'btn primary', disabled: count < 1, text: 'Remove ' + count, onclick: function () {
          var spec = lv ? { indexes: Object.keys(m.picked).filter(function (k) { return m.picked[k]; }).map(Number).sort(function (a, b) { return a - b; }), reason: m.reason } : { qty: m.n, reason: m.reason };
          var r = window.Store.removeStock(id, spec);
          UI.closeSheet();
          UI.done(r, 'Removed ' + count + ' · ' + item.name);
        } }));
      }
      paint();
    }, { name: 'remove', focus: '.pk,.step-btn,.fchip', doneText: 'Cancel' });
  };

  /* ================= Pack picker (levels items) ================= */
  // Stackable: lives beside UI.sheet so it can open on top of the log sheet.
  function pickDefault(item) {
    var best = -1;
    item.levels.forEach(function (p, i) { if (p > 0 && (best < 0 || p < item.levels[best])) best = i; });
    return best;
  }
  function packTag(item, i) { return item.levels.length > 1 ? ' #' + (i + 1) : ''; }
  UI.openPicker = function (id) {
    var item = find(window.Store.getState(), id);
    if (!item || item.kind !== 'levels') return;
    if (UI.picker) UI.closePicker(true);
    var layer = document.getElementById('layer');
    var scrim = h('div', { class: 'scrim picker-scrim', onclick: function () { UI.closePicker(); } });
    var scroll = h('div', { class: 'scroll' });
    var sheet = h('div', { class: 'sheet glass picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Use ' + item.name }, [
      h('div', { class: 'grab' }),
      h('div', { class: 'sh-head' }, [h('h2', { text: item.name }), h('button', { type: 'button', class: 'btn ghost', 'data-f': 'done', text: 'Done', onclick: function () { UI.closePicker(); } })]),
      scroll]);
    layer.appendChild(scrim); layer.appendChild(sheet);
    UI.picker = { id: id, sel: pickDefault(item), scrim: scrim, sheet: sheet, scroll: scroll, opener: document.activeElement, title: sheet.querySelector('h2') };
    document.body.classList.add('picking');
    document.addEventListener('keydown', UI.onKey, true);
    UI.refreshPicker(true);
  };
  UI.closePicker = function (quiet) {
    var pk = UI.picker; if (!pk) return;
    UI.picker = null;
    pk.scrim.remove(); pk.sheet.remove();
    document.body.classList.remove('picking');
    if (!UI.sheet) document.removeEventListener('keydown', UI.onKey, true);
    if (quiet) return;
    var back = pk.opener && document.contains(pk.opener) ? pk.opener : (document.querySelector('#layer .sheet input,#layer .sheet button'));
    if (back) { try { back.focus({ preventScroll: true }); } catch (e) {} }
  };
  UI.refreshPicker = function (first) {
    var pk = UI.picker; if (!pk) return;
    var item = find(window.Store.getState(), pk.id);
    if (!item) { UI.closePicker(); return; }
    var live = pk.sel != null && pk.sel >= 0 && item.levels[pk.sel] > 0;
    if (!live) pk.sel = pickDefault(item);
    var act = document.activeElement, keep = act && pk.sheet.contains(act) ? act.getAttribute('data-f') : null;
    var top = pk.scroll.scrollTop, box = pk.scroll;
    pk.title.textContent = item.name;
    box.textContent = '';
    if (!item.levels.length) {
      box.appendChild(h('p', { class: 'empty-note', text: 'No ' + item.name + ' left' }));
      var dn = pk.sheet.querySelector('[data-f=done]'); if (first && dn) dn.focus({ preventScroll: true });
      return;
    }
    box.appendChild(h('p', { class: 'helper pk-sub', text: 'Pick the pack you used from' }));
    var packs = h('div', { class: 'packs', role: 'group', 'aria-label': 'Packs' });
    item.levels.forEach(function (pct, i) {
      var on = i === pk.sel;
      packs.appendChild(h('button', { type: 'button', class: 'pk', 'data-f': 'pk' + i, 'aria-label': 'Pack ' + (i + 1) + ', ' + pct + '%', 'aria-pressed': on ? 'true' : 'false', disabled: pct === 0,
        onclick: function () { pk.sel = i; UI.refreshPicker(); } }, [
        UI.bottle(pct, 'row'), h('span', { class: 'pc', text: pct + '%' }),
        h('span', { class: 'st' + (pct === 0 ? ' empty' : ''), text: pct === 0 ? 'Empty' : on ? 'Selected' : '' })]));
    });
    box.appendChild(packs);
    var none = pk.sel < 0;
    if (none) box.appendChild(h('p', { class: 'helper', style: 'text-align:center', text: 'Every pack is empty' }));
    box.appendChild(h('div', { class: 'btns' }, [
      h('button', { type: 'button', class: 'btn primary', 'data-f': 'use', disabled: none, onclick: function () {
        var cur = find(window.Store.getState(), pk.id); if (!cur || pk.sel < 0) return;
        var i = pk.sel, nm = cur.name + packTag(cur, i), r = window.Store.useSome(pk.id, i);
        if (r && r.ok !== false && r.finished) pk.sel = null;
        UI.done(r, r && r.finished ? 'Finished · ' + nm : 'Used 10% · ' + nm + ' ' + (r && r.from) + '% → ' + (r && r.to) + '%'); } }, [UI.icon('minus', 22, '#2A1A1F'), 'Use 10%']),
      h('button', { type: 'button', class: 'btn ghost', 'data-f': 'fin', disabled: none, onclick: function () {
        var cur = find(window.Store.getState(), pk.id); if (!cur || pk.sel < 0) return;
        var nm = cur.name + packTag(cur, pk.sel), r = window.Store.finishContainer(pk.id, pk.sel);
        if (r && r.ok !== false) pk.sel = null;
        UI.done(r, 'Finished · ' + nm); } }, 'Finished (whole pack)'),
      h('button', { type: 'button', class: 'btn text', 'data-f': 'rm', text: 'Remove (not used)…', onclick: function () {
        var sel = pk.sel, rid = pk.id; UI.closePicker(true); UI.openRemove(rid, typeof sel === 'number' && sel >= 0 ? sel : undefined); } })]));
    pk.scroll.scrollTop = top;
    var tgt = keep ? pk.sheet.querySelector('[data-f="' + keep + '"]') : null;
    if (!tgt || tgt.disabled) tgt = first || keep ? pk.sheet.querySelector('[data-f=use]:not([disabled])') || pk.sheet.querySelector('[data-f=done]') : null;
    if (tgt) { try { tgt.focus({ preventScroll: true }); } catch (e) {} }
  };

  UI.openLog = function () {
    UI.openSheet('Log used', function (box) {
      var qf = h('input', { type: 'search', class: 'field', placeholder: 'Search items', 'aria-label': 'Search items to log', autocomplete: 'off' });
      qf.value = UI.logQ || '';
      var dyn = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
      qf.addEventListener('input', function () { UI.logQ = qf.value; UI.refreshLog(); });
      box.appendChild(h('div', { class: 'search-field' }, [UI.icon('search', 22), qf]));
      box.appendChild(dyn); UI.logDyn = dyn; UI.refreshLog();
    }, { name: 'log', focus: 'input', onClose: function () { UI.logDyn = null; UI.logQ = ''; } });
  };
  UI.refreshLog = function () {
    var dyn = UI.logDyn; if (!dyn) return;
    var st = window.Store.getState(), sel = S(), q = UI.logQ || '';
    var top = dyn.parentNode ? dyn.parentNode.scrollTop : 0;
    dyn.textContent = '';
    if (!q.trim()) {
      var fr = sel.frequent(st, 4);
      if (fr.length) {
        dyn.appendChild(h('span', { class: 'sec-label', text: 'Frequent' }));
        dyn.appendChild(h('div', { class: 'freq' }, fr.map(function (item) {
          return h('button', { type: 'button', 'aria-label': (item.kind === 'levels' ? 'Use 10% of ' : 'Use one ') + item.name, onclick: function () { UI.use(item); } }, [h('span', { class: 'circ' }, UI.icon(window.Store.sel.iconKey(item), 28, '#1B2135')), h('span', { class: 'fn', text: item.name })]);
        })));
      }
      dyn.appendChild(h('span', { class: 'sec-label', text: 'All items' }));
    }
    var rows = h('div', { class: 'rows' }), res = sel.search(st, q, 'all');
    if (!res.length) rows.appendChild(h('p', { class: 'empty-note', text: 'No match.' }));
    res.forEach(function (item) {
      rows.appendChild(h('div', { class: 'row flat' }, [UI.badge(UI.itemIcon(item, 22), true),
        h('span', { class: 'grow' }, [h('span', { class: 't1', text: item.name }), h('span', { class: 't2', text: sel.amountText(item) })]), UI.statusTag(item), UI.minusBtn(item)]));
    });
    dyn.appendChild(rows);
    if (dyn.parentNode) dyn.parentNode.scrollTop = top;
  };

  UI.openAdd = function (preset) {
    var m = { kind: 'levels', category: preset.category || 'Toiletries' }, err;
    UI.openSheet('Add item', function (box) {
      var nm = h('input', { type: 'text', class: 'field', id: 'a-name', maxlength: '40', placeholder: 'e.g. Face wash', autocomplete: 'off' });
      var cat = h('select', { class: 'field', id: 'a-cat', onchange: function (e) { m.category = e.target.value; } }, CATS.map(function (c) { var o = h('option', { value: c, text: c }); if (c === m.category) o.selected = true; return o; }));
      var unit = h('input', { type: 'text', class: 'field', id: 'a-unit', maxlength: '20', placeholder: 'Optional, e.g. packs' });
      var amt = h('input', { type: 'number', class: 'field', id: 'a-amt', inputmode: 'numeric', min: '0', max: '999' });
      var amtLbl = h('label', { class: 'lbl', for: 'a-amt' }), segEl = h('div', { class: 'seg flat', role: 'group', 'aria-label': 'Type' });
      err = h('p', { class: 'helper', role: 'alert', style: 'color:#FFB4BA;min-height:0' });
      function paint() {
        segEl.textContent = '';
        [['levels', 'Bottles / packs (%)'], ['count', 'Count (pieces)']].forEach(function (k) {
          segEl.appendChild(h('button', { type: 'button', 'aria-pressed': m.kind === k[0] ? 'true' : 'false', text: k[1], onclick: function () { m.kind = k[0]; amt.value = m.kind === 'levels' ? '1' : ''; paint(); } }));
        });
        amtLbl.textContent = m.kind === 'levels' ? 'How many full ones' : 'On hand (leave blank if not counted yet)';
        amt.placeholder = m.kind === 'levels' ? '1' : 'Not counted yet';
      }
      amt.value = '1'; paint();
      function lab(t, f, el) { return h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [typeof t === 'string' ? h('label', { class: 'lbl', for: f, style: 'font-weight:700', text: t }) : t, el]); }
      UI.append(box, [lab('Name', 'a-name', nm), segEl, lab('Category', 'a-cat', cat), lab('Unit', 'a-unit', unit), lab(amtLbl, 'a-amt', amt), err,
        h('button', { type: 'button', class: 'btn primary', text: 'Add', onclick: function () {
          var name = nm.value.trim(); if (!name) { err.textContent = 'Give it a name first.'; nm.focus(); return; }
          var cnt = amt.value.trim() === '' ? null : parseInt(amt.value, 10);
          if (m.kind === 'levels') cnt = cnt == null || isNaN(cnt) ? 1 : Math.max(1, Math.min(20, cnt)); else if (cnt != null && (isNaN(cnt) || cnt < 0)) cnt = null;
          var r = window.Store.addItem({ name: name, kind: m.kind, category: m.category, unit: unit.value.trim(), count: cnt });
          if (!r || r.ok === false) { err.textContent = (r && r.message) || 'Could not add that.'; return; }
          UI.closeSheet(); UI.toast('Added · ' + name); UI.go('#/item/' + encodeURIComponent(r.id)); } })]);
    }, { name: 'add', focus: '#a-name', doneText: 'Cancel' });
  };
})();
