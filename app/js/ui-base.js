/* BMT Packing Buddy - UI base: DOM helpers, routing, scene art, toasts, sheets, tab bar. */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var UI = window.UI = { state: null, drafts: {}, navCount: 0, expanded: {}, sheet: null, prefs: { reduce: false } };

  /* ---------- DOM helper (textContent only; never innerHTML with data) ---------- */
  UI.h = function (tag, props, kids) {
    var el = document.createElement(tag);
    if (props) for (var k in props) {
      var v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    UI.append(el, kids);
    return el;
  };
  UI.append = function (el, kids) {
    if (kids == null) return el;
    if (!Array.isArray(kids)) kids = [kids];
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) UI.append(el, c);
      else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
    return el;
  };
  UI.svg = function (tag, attrs) {
    var el = document.createElementNS(SVGNS, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  };
  UI.icon = function (name, size, color) { return window.Icons.el(name, size, color); };
  UI.itemIcon = function (item, size) { return window.Icons.forItem(item, size || 24, '#F4F3FA'); };
  UI.badge = function (inner, small) { return UI.h('span', { class: 'badge' + (small ? ' sm' : '') }, inner); };

  /* ---------- prefs ---------- */
  UI.loadPrefs = function () {
    try { var p = JSON.parse(localStorage.getItem('tsp.ui.v2') || '{}'); UI.prefs.reduce = !!p.reduce; } catch (e) {}
    UI.applyPrefs();
  };
  UI.savePrefs = function () { try { localStorage.setItem('tsp.ui.v2', JSON.stringify(UI.prefs)); } catch (e) {} };
  UI.applyPrefs = function () { document.documentElement.classList.toggle('solid', !!UI.prefs.reduce); };

  /* ---------- routing ---------- */
  UI.parse = function () {
    var raw = (location.hash || '#/').replace(/^#/, '');
    var q = raw.indexOf('?'), path = q < 0 ? raw : raw.slice(0, q), params = {};
    if (q >= 0) raw.slice(q + 1).split('&').forEach(function (kv) {
      var i = kv.indexOf('='); if (i > 0) { try { params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); } catch (e) {} }
    });
    var seg = path.split('/').filter(Boolean), name;
    for (var i = 0; i < seg.length; i++) { try { seg[i] = decodeURIComponent(seg[i]); } catch (e) {} }
    if (!seg.length) return { name: 'home', params: params };
    name = seg[0];
    if (name === 'cat' && seg[1]) return { name: 'cat', arg: seg[1], params: params };
    if (name === 'item' && seg[1]) return { name: 'item', arg: seg[1], params: params };
    if (name === 'history' || name === 'search' || name === 'settings' || name === 'bookout' || name === 'pack' || name === 'stockup') return { name: name, params: params };
    return { name: 'home', params: params };
  };
  // 'prepack' (getting ready to enlist) or 'inbmt' (already in BMT). Old profiles with no mode count as prepack.
  UI.mode = function (st) { var p = (st || UI.state || {}).profile; return p && p.mode === 'inbmt' ? 'inbmt' : 'prepack'; };
  UI.go = function (hash) { location.hash = hash; };
  UI.back = function () { if (UI.navCount > 0) history.back(); else location.hash = '#/'; };
  window.addEventListener('hashchange', function () { UI.navCount++; });

  /* ---------- formatting ---------- */
  UI.rel = function (iso) {
    var t = new Date(iso).getTime(), n = Date.now(), m = Math.round((n - t) / 60000);
    if (isNaN(t)) return '';
    if (m < 1) return 'Just now';
    if (m < 60) return m + ' min ago';
    var S = window.Store.sel;
    var k = S.dayKey(new Date(t)), nk = S.dayKey(new Date(n));
    var h = Math.round(m / 60);
    if (k === nk) return h + ' h ago';
    var y = S.dayKey(new Date(n - 86400000));
    var hm = new Date(t + 8 * 3600000), hh = hm.getUTCHours(), mm = hm.getUTCMinutes();
    var clock = (hh % 12 || 12) + ':' + (mm < 10 ? '0' : '') + mm + (hh < 12 ? ' am' : ' pm');
    if (k === y) return 'Yesterday ' + clock;
    return S.dayLabel(k);
  };
  UI.clockTime = function (ms) {
    var d = new Date(ms + 8 * 3600000), hh = d.getUTCHours(), mm = d.getUTCMinutes();
    return (hh % 12 || 12) + ':' + (mm < 10 ? '0' : '') + mm + (hh < 12 ? ' am' : ' pm');
  };
  // Notes: "Just now", "5 min ago", "2h ago", then "Mon 23 Nov".
  UI.noteTime = function (iso) {
    var t = Date.parse(iso), m = Math.round((Date.now() - t) / 60000);
    if (isNaN(t)) return '';
    if (m < 1) return 'Just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.floor(m / 60) + 'h ago';
    return window.Store.sel.dayLabel(window.Store.sel.dayKey(t));
  };
  // "2d 5h", "3h 10m", "25 min"
  UI.countdown = function (ms) {
    var m = Math.max(1, Math.ceil(ms / 60000));
    if (m >= 1440) return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h';
    if (m >= 60) return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
    return m + ' min';
  };
  // Small note icon + count (only when there is something to show).
  UI.noteBadge = function (n, cls) {
    if (!n) return null;
    return UI.h('span', { class: 'noteb' + (cls ? ' ' + cls : ''), role: 'img', 'aria-label': n + ' ' + UI.plural(n, 'note') }, [UI.icon('note', 16), UI.h('span', { text: String(n) })]);
  };
  UI.plural = function (n, one, many) { return n === 1 ? one : (many || one + 's'); };

  /* ---------- bottle gauge ---------- */
  // variant: 'mini' (24x43), 'row' (40x72), 'tall' (64x150)
  UI.bottle = function (pct, variant) {
    var p = Math.max(0, Math.min(100, pct)) / 100, s;
    if (variant === 'tall') {
      s = UI.svg('svg', { width: 64, height: 150, viewBox: '0 0 64 150', 'aria-hidden': 'true' });
      s.appendChild(UI.svg('rect', { x: 22, y: 0, width: 20, height: 10, rx: 4, fill: '#D8D7EE' }));
      s.appendChild(UI.svg('rect', { x: 2, y: 10, width: 60, height: 138, rx: 12, fill: '#1B2135', stroke: '#D8D7EE', 'stroke-width': 2 }));
      if (p > 0) s.appendChild(UI.svg('rect', { x: 4.5, y: 146 - 134 * p, width: 55, height: 134 * p, rx: 10, fill: '#A8A6C9' }));
      return s;
    }
    var w = variant === 'mini' ? 24 : 40, hgt = variant === 'mini' ? 43 : 72, sw = variant === 'mini' ? 4 : 2.4;
    s = UI.svg('svg', { width: w, height: hgt, viewBox: '0 0 56 100', 'aria-hidden': 'true' });
    s.appendChild(UI.svg('rect', { x: 19, y: 0, width: 18, height: 9, rx: 3, fill: '#D8D7EE' }));
    s.appendChild(UI.svg('rect', { x: 2, y: 8, width: 52, height: 90, rx: 10, fill: '#1B2135', stroke: '#D8D7EE', 'stroke-width': sw }));
    if (p > 0) s.appendChild(UI.svg('rect', { x: 5, y: 96 - 86 * p, width: 46, height: 86 * p, rx: 8, fill: '#A8A6C9' }));
    return s;
  };

  /* ---------- lake scene ---------- */
  var DEFS = '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7D8DC5"/><stop offset="0.5" stop-color="#676C98"/><stop offset="1" stop-color="#585F86"/></linearGradient>' +
    '<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2E3358" stop-opacity="0.6"/><stop offset="0.75" stop-color="#2E3358" stop-opacity="0.35"/><stop offset="1" stop-color="#2E3358" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#30395C"/><stop offset="1" stop-color="#222A3F"/></linearGradient></defs>';
  var SKY = '<rect x="0" y="0" width="390" height="150" fill="url(#sky)"/><rect x="0" y="0" width="390" height="150" fill="url(#shade)"/>';
  var CLOUDS = '<rect x="250" y="76" width="96" height="14" rx="7" fill="#8F91C0" fill-opacity="0.5"/><rect x="268" y="66" width="52" height="14" rx="7" fill="#8F91C0" fill-opacity="0.5"/><rect x="296" y="112" width="64" height="10" rx="5" fill="#8F91C0" fill-opacity="0.5"/>';
  var SUN = '<circle cx="130" cy="134" r="30" fill="#D09D96" fill-opacity="0.3"/><circle cx="130" cy="134" r="13" fill="#F0B9A8"/>';
  var SHORE = '<rect x="0" y="147" width="390" height="3" fill="#3A3550"/><g fill="#3A3550"><circle cx="14" cy="144" r="6"/><circle cx="30" cy="142" r="8"/><circle cx="50" cy="144" r="6"/><circle cx="70" cy="145" r="5"/><circle cx="88" cy="144" r="5"/><circle cx="196" cy="145" r="5"/><circle cx="214" cy="142" r="8"/><circle cx="234" cy="144" r="6"/><circle cx="256" cy="143" r="7"/><circle cx="276" cy="145" r="5"/><circle cx="300" cy="144" r="6"/><circle cx="322" cy="142" r="8"/><circle cx="346" cy="144" r="6"/><circle cx="368" cy="143" r="7"/><circle cx="386" cy="145" r="5"/></g>';
  var FULL = DEFS + SKY + '<rect x="24" y="108" width="70" height="10" rx="5" fill="#8F91C0" fill-opacity="0.5"/><rect x="40" y="100" width="38" height="10" rx="5" fill="#8F91C0" fill-opacity="0.5"/>' + CLOUDS + SUN + SHORE +
    '<rect x="0" y="150" width="390" height="150" fill="url(#water)"/><g fill="#F0B9A8" fill-opacity="0.55"><rect x="115" y="156" width="30" height="3" rx="1.5"/><rect x="118" y="164" width="24" height="3" rx="1.5"/><rect x="121" y="172" width="18" height="3" rx="1.5"/><rect x="124" y="181" width="12" height="3" rx="1.5"/><rect x="126" y="191" width="8" height="3" rx="1.5"/></g>' +
    '<g fill="#1C2236"><rect x="14" y="156" width="84" height="4" rx="2"/><rect x="24" y="163" width="60" height="4" rx="2"/><rect x="34" y="170" width="38" height="4" rx="2"/><rect x="196" y="156" width="50" height="4" rx="2"/><rect x="204" y="163" width="34" height="4" rx="2"/></g>' +
    '<g fill="#F3C9A0"><rect x="258" y="174" width="8" height="2.5" rx="1.2" fill-opacity="0.5"/><rect x="282" y="174" width="8" height="2.5" rx="1.2" fill-opacity="0.5"/><rect x="306" y="174" width="8" height="2.5" rx="1.2" fill-opacity="0.5"/><rect x="330" y="174" width="8" height="2.5" rx="1.2" fill-opacity="0.5"/><rect x="354" y="174" width="8" height="2.5" rx="1.2" fill-opacity="0.5"/></g>' +
    '<g stroke="#2A2640" stroke-linecap="round"><line x1="240" y1="158" x2="390" y2="158" stroke-width="3"/><line x1="262" y1="158" x2="262" y2="170" stroke-width="2.5"/><line x1="286" y1="158" x2="286" y2="170" stroke-width="2.5"/><line x1="310" y1="158" x2="310" y2="170" stroke-width="2.5"/><line x1="334" y1="158" x2="334" y2="170" stroke-width="2.5"/><line x1="358" y1="158" x2="358" y2="170" stroke-width="2.5"/></g>' +
    '<g fill="#F3C9A0"><circle cx="262" cy="153.5" r="2.5"/><circle cx="286" cy="153.5" r="2.5"/><circle cx="310" cy="153.5" r="2.5"/><circle cx="334" cy="153.5" r="2.5"/><circle cx="358" cy="153.5" r="2.5"/></g>';
  var STRIP = DEFS + SKY + CLOUDS + SUN + SHORE + '<rect x="0" y="150" width="390" height="20" fill="url(#water)"/><g fill="#F0B9A8" fill-opacity="0.55"><rect x="115" y="155" width="30" height="3" rx="1.5"/><rect x="118" y="162" width="24" height="3" rx="1.5"/></g><g fill="#1C2236"><rect x="14" y="155" width="84" height="4" rx="2"/><rect x="24" y="162" width="60" height="4" rx="2"/><rect x="196" y="155" width="50" height="4" rx="2"/></g>';

  /* Wide variant of the scene for tablets: same art, sky/water/shore/dock stretched sideways (x -345..735) so
     nothing is scaled up or pixelated. CSS shows it at >= 700px and hides the phone svg. Own gradient ids. */
  function wide(src) {
    return src.replace(/url\(#(sky|shade|water)\)/g, 'url(#$1W)').replace(/id="(sky|shade|water)"/g, 'id="$1W"')
      .replace(/x="0"( y="\d+") width="390"/g, 'x="-345"$1 width="1080"').replace('x2="390" y2="158"', 'x2="735" y2="158"');
  }
  var WCLOUDS = '<rect x="-300" y="84" width="84" height="12" rx="6" fill="#8F91C0" fill-opacity="0.45"/><rect x="-282" y="75" width="44" height="12" rx="6" fill="#8F91C0" fill-opacity="0.45"/>' +
    '<rect x="-150" y="118" width="60" height="10" rx="5" fill="#8F91C0" fill-opacity="0.4"/><rect x="-60" y="62" width="70" height="12" rx="6" fill="#8F91C0" fill-opacity="0.35"/>' +
    '<rect x="420" y="70" width="90" height="13" rx="6.5" fill="#8F91C0" fill-opacity="0.45"/><rect x="438" y="61" width="48" height="13" rx="6.5" fill="#8F91C0" fill-opacity="0.45"/>' +
    '<rect x="560" y="104" width="70" height="11" rx="5.5" fill="#8F91C0" fill-opacity="0.4"/><rect x="660" y="78" width="60" height="11" rx="5.5" fill="#8F91C0" fill-opacity="0.35"/>';
  var WSHORE = '<g fill="#3A3550"><circle cx="-8" cy="144" r="6"/><circle cx="-26" cy="143" r="7"/><circle cx="-44" cy="145" r="5"/><circle cx="-70" cy="143" r="8"/><circle cx="-92" cy="144" r="6"/><circle cx="-150" cy="145" r="5"/><circle cx="-170" cy="142" r="8"/><circle cx="-192" cy="144" r="6"/><circle cx="-214" cy="143" r="7"/><circle cx="-236" cy="145" r="5"/><circle cx="-262" cy="144" r="6"/><circle cx="-284" cy="142" r="8"/><circle cx="-308" cy="144" r="6"/><circle cx="-330" cy="143" r="7"/>' +
    '<circle cx="404" cy="144" r="6"/><circle cx="424" cy="142" r="8"/><circle cx="446" cy="144" r="6"/><circle cx="470" cy="145" r="5"/><circle cx="520" cy="144" r="5"/><circle cx="540" cy="142" r="8"/><circle cx="562" cy="144" r="6"/><circle cx="584" cy="143" r="7"/><circle cx="606" cy="145" r="5"/><circle cx="630" cy="144" r="6"/><circle cx="652" cy="142" r="8"/><circle cx="676" cy="144" r="6"/><circle cx="698" cy="143" r="7"/><circle cx="720" cy="145" r="5"/></g>';
  var WWATER = '<g fill="#1C2236"><rect x="-90" y="156" width="70" height="4" rx="2"/><rect x="-76" y="163" width="46" height="4" rx="2"/><rect x="-250" y="156" width="96" height="4" rx="2"/><rect x="-236" y="163" width="64" height="4" rx="2"/><rect x="-320" y="170" width="40" height="4" rx="2"/></g>';
  var WDOCK = '<g stroke="#2A2640" stroke-linecap="round"><line x1="382" y1="158" x2="382" y2="170" stroke-width="2.5"/><line x1="406" y1="158" x2="406" y2="170" stroke-width="2.5"/><line x1="430" y1="158" x2="430" y2="170" stroke-width="2.5"/><line x1="454" y1="158" x2="454" y2="170" stroke-width="2.5"/><line x1="478" y1="158" x2="478" y2="170" stroke-width="2.5"/><line x1="502" y1="158" x2="502" y2="170" stroke-width="2.5"/><line x1="526" y1="158" x2="526" y2="170" stroke-width="2.5"/><line x1="550" y1="158" x2="550" y2="170" stroke-width="2.5"/><line x1="574" y1="158" x2="574" y2="170" stroke-width="2.5"/><line x1="598" y1="158" x2="598" y2="170" stroke-width="2.5"/><line x1="622" y1="158" x2="622" y2="170" stroke-width="2.5"/><line x1="646" y1="158" x2="646" y2="170" stroke-width="2.5"/><line x1="670" y1="158" x2="670" y2="170" stroke-width="2.5"/><line x1="694" y1="158" x2="694" y2="170" stroke-width="2.5"/><line x1="718" y1="158" x2="718" y2="170" stroke-width="2.5"/></g>' +
    '<g fill="#F3C9A0"><circle cx="382" cy="153.5" r="2.5"/><circle cx="406" cy="153.5" r="2.5"/><circle cx="430" cy="153.5" r="2.5"/><circle cx="454" cy="153.5" r="2.5"/><circle cx="478" cy="153.5" r="2.5"/><circle cx="502" cy="153.5" r="2.5"/><circle cx="526" cy="153.5" r="2.5"/><circle cx="550" cy="153.5" r="2.5"/><circle cx="574" cy="153.5" r="2.5"/><circle cx="598" cy="153.5" r="2.5"/><circle cx="622" cy="153.5" r="2.5"/><circle cx="646" cy="153.5" r="2.5"/><circle cx="670" cy="153.5" r="2.5"/><circle cx="694" cy="153.5" r="2.5"/><circle cx="718" cy="153.5" r="2.5"/></g>';
  UI.lake = function (full, kids) {
    var box = UI.h('div', { class: 'lake' + (full ? '' : ' short') });
    var holder = document.createElement('div');
    holder.className = 'clip';
    var vh = full ? 260 : 170;
    holder.innerHTML = '<svg class="scene s-phone" viewBox="0 0 390 ' + vh + '" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">' + (full ? FULL : STRIP) + '</svg>' +
      '<svg class="scene s-wide" viewBox="-345 0 1080 ' + vh + '" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">' +
      wide(full ? FULL : STRIP).replace('</defs>', '</defs>') + WCLOUDS + WSHORE + (full ? WWATER + WDOCK : '') + '</svg>';
    box.appendChild(holder);
    UI.append(box, kids);
    return box;
  };
  UI.headline = function (text, hasLabel) {
    return UI.h('div', { class: 'head' + (hasLabel ? ' has-label' : '') }, [
      UI.h('h1', { class: 'headline' + (text.length > 14 ? ' long' : ''), text: text }), UI.h('div', { class: 'bar' })]);
  };
  UI.backBtn = function () {
    return UI.h('button', { type: 'button', class: 'round-btn glass back', 'aria-label': 'Back', onclick: UI.back }, UI.icon('back', 24));
  };
  /* ---------- toasts ---------- */
  var toastTimer = null;
  UI.toast = function (msg, undo) {
    var box = document.getElementById('toasts');
    if (!box) return;
    box.textContent = '';
    clearTimeout(toastTimer);
    var t = UI.h('div', { class: 'toast', role: 'status' }, [UI.h('span', { class: 'msg', text: msg })]);
    if (undo) t.appendChild(UI.h('button', { type: 'button', text: 'Undo', onclick: function () {
      var r; try { r = undo(); } catch (e) { r = { ok: false }; }
      box.textContent = '';
      if (!r || r.ok === false) UI.toast('Could not undo');
      else UI.toast('Undone');
    } }));
    box.appendChild(t);
    toastTimer = setTimeout(function () { box.textContent = ''; }, undo ? 5000 : 3200);
  };
  // Run a Store result: toast failures, toast success with Undo.
  UI.done = function (res, okMsg) {
    if (!res || res.ok === false) { UI.toast((res && res.message) || 'Something went wrong'); return false; }
    if (okMsg) UI.toast(okMsg, res.undo);
    return true;
  };

  /* ---------- sheets ---------- */
  UI.closeSheet = function () {
    var layer = document.getElementById('layer');
    if (!UI.sheet) return;
    if (UI.picker) UI.closePicker(true);
    var opener = UI.sheet.opener, onClose = UI.sheet.onClose;
    UI.sheet = null;
    layer.textContent = '';
    document.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('picking');
    if (onClose) onClose();
    if (opener && document.contains(opener)) { try { opener.focus(); } catch (e) {} }
  };
  function onKey(e) {
    if (!UI.sheet && !UI.picker) return;
    if (e.key === 'Escape') { e.preventDefault(); if (UI.picker) UI.closePicker(); else UI.closeSheet(); return; }
    if (e.key === 'Tab') {
      var sh = document.querySelector(UI.picker ? '#layer .sheet.picker' : '#layer .sheet');
      var f = sh ? sh.querySelectorAll('button,input,select,textarea,a[href]') : [];
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  UI.onKey = onKey;
  // build(sheetEl) fills the sheet; returns {sheet, scroll}
  UI.openSheet = function (title, build, opts) {
    opts = opts || {};
    if (UI.sheet) UI.closeSheet();
    var layer = document.getElementById('layer');
    var opener = document.activeElement;
    var scrim = UI.h('div', { class: 'scrim', onclick: UI.closeSheet });
    var scroll = UI.h('div', { class: 'scroll' });
    var sheet = UI.h('div', { class: 'sheet glass', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
      UI.h('div', { class: 'grab' }),
      UI.h('div', { class: 'sh-head' }, [UI.h('h2', { text: title }),
        opts.noDone ? null : UI.h('button', { type: 'button', class: 'btn ghost', text: opts.doneText || 'Done', onclick: UI.closeSheet })]),
      scroll]);
    layer.appendChild(scrim); layer.appendChild(sheet);
    UI.sheet = { name: opts.name || title, opener: opener, onClose: opts.onClose, scroll: scroll };
    build(scroll, sheet);
    document.addEventListener('keydown', onKey, true);
    var f = opts.focus ? sheet.querySelector(opts.focus) : sheet.querySelector('input,button.primary,button');
    if (f) { try { f.focus({ preventScroll: true }); } catch (e) {} }
    return UI.sheet;
  };

  /* ---------- shared widgets ---------- */
  UI.field = function (key, props, initial) {
    var f = UI.h(props.tag || 'input', props);
    f.className = 'field' + (props.class ? ' ' + props.class : '');
    f.setAttribute('data-k', key);
    var v = Object.prototype.hasOwnProperty.call(UI.drafts, key) ? UI.drafts[key] : initial;
    if (v != null) f.value = v;
    f.addEventListener('input', function () { UI.drafts[key] = f.value; });
    return f;
  };
  UI.sw = function (label, on, onchange) {
    return UI.h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label,
      onclick: function () { onchange(!on); } }, UI.h('span', { class: 'trk' }, UI.h('span', { class: 'knob' })));
  };
  UI.minusBtn = function (item, big) {
    return UI.h('button', { type: 'button', class: 'minus' + (big ? ' big' : ''), 'aria-label': (item.kind === 'levels' ? 'Use 10% of ' : 'Use one ') + item.name,
      onclick: function (e) { e.stopPropagation(); UI.use(item); } }, UI.icon('minusPlain', 22, '#1B2135'));
  };
  // Levels items open the pack picker; count items use one straight away.
  UI.use = function (item) {
    if (item.kind === 'levels') { UI.openPicker(item.id); return; }
    UI.done(window.Store.useOne(item.id), 'Used one · ' + item.name);
  };
  UI.statusTag = function (item) {
    var s = window.Store.sel.status(item);
    if (s === 'low') return UI.h('span', { class: 'tag', text: 'Low' });
    if (s === 'need') return UI.h('span', { class: 'tag need', text: 'Count needed' });
    return null;
  };

  // Small confirm sheet: title, plain text, a danger/primary button and Cancel.
  UI.confirm = function (title, text, yesLabel, onYes, danger) {
    UI.openSheet(title, function (box) {
      UI.append(box, [UI.h('p', { class: 'helper', text: text }),
        UI.h('div', { class: 'btns' }, [
          UI.h('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'primary'), text: yesLabel, onclick: function () { UI.closeSheet(); onYes(); } }),
          UI.h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: UI.closeSheet })])]);
    }, { noDone: true, name: 'confirm', focus: '.btn.ghost' });
  };

  /* ---------- tab bar ---------- */
  UI.tabbar = function (route) {
    var cur = route.name === 'cat' || route.name === 'bookout' ? 'home' : route.name, inbmt = UI.mode() === 'inbmt';
    function tab(id, label, ic, hash) {
      return UI.h('a', { href: hash, class: 'tab', 'aria-current': cur === id ? 'page' : null }, [UI.icon(ic, 22), UI.h('span', { text: label }), UI.h('span', { class: 'dot' })]);
    }
    return UI.h('nav', { class: 'tabbar glass', 'aria-label': 'Main' }, [
      tab('home', 'Home', 'home', '#/'), inbmt ? tab('stockup', 'Add', 'plus', '#/stockup') : tab('pack', 'Pack', 'pack', '#/pack'),
      UI.h('div', { class: 'tabgap' }),
      tab('search', 'Search', 'search', '#/search'), tab('history', 'History', 'history', '#/history'),
      UI.h('button', { type: 'button', class: 'logbtn', 'aria-label': 'Log used', onclick: function () { if (UI.openLog) UI.openLog(); } }, UI.icon('minus', 28, '#2A1A1F'))]);
  };
})();
