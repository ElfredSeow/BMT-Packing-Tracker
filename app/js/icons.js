/* Inline stroke icons (24x24, stroke 1.8). Icons.el(name, size) returns an <svg> element. */
(function () {
  'use strict';
  var P = {
    // item icons (Store.sel.iconKey values)
    bottle: '<path d="M9.5 3h5v3h-5z"/><rect x="7" y="6" width="10" height="15" rx="3"/><path d="M7 12h10"/>',
    tube: '<path d="M7 4h10l-1 4H8z"/><path d="M8 8l1 11c0 1 .6 1.5 1.2 1.5h3.6c.6 0 1.2-.5 1.2-1.5L16 8"/><path d="M9.5 13h5"/>',
    roll: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v9c0 1.7 3.1 3 7 3s7-1.3 7-3V7"/><ellipse cx="12" cy="7" rx="2" ry="0.8"/>',
    wipes: '<rect x="4" y="9" width="16" height="11" rx="3"/><path d="M8 9V6.5c0-1 1-1.5 2-1.5h4c1 0 2 .5 2 1.5V9"/><path d="M9 14.5h6"/>',
    tissue: '<rect x="3" y="9" width="18" height="11" rx="3"/><path d="M8 9c0-2.5 1.5-5 4-5s4 2.5 4 5"/>',
    spray: '<path d="M9 9h6v12H9z"/><path d="M10 9V6h4v3"/><path d="M14 6h3"/><path d="M19 4.5v.01M19 7.5v.01M17.5 6v.01"/>',
    milk: '<path d="M10 3h4v3l2 3v11a1 1 0 01-1 1H9a1 1 0 01-1-1V9l2-3z"/><path d="M8 13h8"/>',
    bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
    towel: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4 9h16M8 12v4M12 12v4M16 12v4"/>',
    glove: '<path d="M8 21v-5l-3-4 1.5-1.5L9 13V5.5a1.2 1.2 0 012.4 0V11M11.4 4a1.2 1.2 0 012.4 0V11M13.8 5a1.2 1.2 0 012.4 0v6.5M16.2 8a1.2 1.2 0 012.4 0v7c0 3-2 6-5 6H8"/>',
    cap: '<path d="M4 15a8 8 0 0116 0z"/><path d="M12 7v-2"/><path d="M4 15c-1 0-1.5.8-1.5 1.5S3.5 18 6 18h12c2.5 0 3.5-.8 3.5-1.5S21 15 20 15"/>',
    balm: '<rect x="5" y="11" width="14" height="9" rx="3"/><path d="M7 11V8.5c0-.8.7-1.5 1.5-1.5h7c.8 0 1.5.7 1.5 1.5V11"/><path d="M10 15.5h4"/>',
    shirt: '<path d="M8 4L3 7l2 4 3-1v10h8V10l3 1 2-4-5-3c-.5 1.5-1.8 2.5-4 2.5S8.5 5.5 8 4z"/>',
    food: '<path d="M10 3h4v3l2 3v11a1 1 0 01-1 1H9a1 1 0 01-1-1V9l2-3z"/><path d="M8 13h8"/>',
    box: '<path d="M4 8l8-4 8 4v9l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v9"/>',
    // category icons
    Toiletries: '<path d="M9.5 3h5v3h-5z"/><rect x="7" y="6" width="10" height="15" rx="3"/><path d="M7 12h10"/>',
    Remedies: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/>',
    Clothing: '<path d="M8 4L3 7l2 4 3-1v10h8V10l3 1 2-4-5-3c-.5 1.5-1.8 2.5-4 2.5S8.5 5.5 8 4z"/>',
    Supplies: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
    Skincare: '<path d="M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z"/>',
    Food: '<path d="M10 3h4v3l2 3v11a1 1 0 01-1 1H9a1 1 0 01-1-1V9l2-3z"/><path d="M8 13h8"/>',
    // UI icons
    minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    minusPlain: '<path d="M6 12h12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    home: '<path d="M4 11l8-7 8 7v9H4z"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
    pack: '<path d="M9 5.5V5a3 3 0 016 0v.5"/><rect x="5" y="5.5" width="14" height="15.5" rx="4.5"/><rect x="8.5" y="13" width="7" height="5" rx="1.5"/><path d="M9 10h6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/>',
    download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>',
    upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 20h14"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
    bell: '<path d="M6 17v-6a6 6 0 0112 0v6l1.5 2h-15z"/><path d="M10 21.5h4"/>',
    eyeoff: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4 4l16 16"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    cart: '<path d="M3 4h2.5l2 11h10l2-8H7"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="16.5" cy="19.5" r="1.4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
    moon: '<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>',
    flag: '<path d="M6 21V4M6 5h11l-2.5 4L17 13H6"/>',
    tent: '<path d="M3 20L12 5l9 15z"/><path d="M12 5v15M9 20l3-6 3 6"/>',
    stack: '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
    hand: '<path d="M12 21c-3 0-6-2.5-6-6v-3l6 3 6-3v3c0 3.5-3 6-6 6z"/><path d="M12 4v8M9 7l3-3 3 3"/>'
  };
  function build(name, size, color) {
    var s = size || 24;
    var d = document.createElement('div');
    d.innerHTML = '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="' + (color || 'currentColor') +
      '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (P[name] || P.box) + '</svg>';
    return d.firstChild;
  }
  window.Icons = {
    names: Object.keys(P),
    has: function (n) { return !!P[n]; },
    el: build,
    forItem: function (item, size, color) { return build(window.Store.sel.iconKey(item), size, color); }
  };
})();
