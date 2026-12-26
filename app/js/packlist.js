/* BMT Packing Tracker - the suggested packing list (seed data, read-only).
   Unofficial: gathered from tips past recruits shared on Reddit and NS guides. The enlistment letter always wins.
   stock: what "Move packed items into my stock" creates (null = not tracked as stock).
     category: one of Store CATS; kind: 'count' (whole things) or 'levels' (bottles/tubes/packs tracked in %);
     qty: how many to create; unit: singular word shown in the app. */
(function () {
  'use strict';

  var GROUPS = [
    { key: 'must', label: 'Must bring', hint: 'Check these against your enlistment letter.' },
    { key: 'recommend', label: 'Recruits recommend', hint: 'Things past recruits say they were glad to have.' },
    { key: 'nice', label: 'Nice to have', hint: 'Useful, but skip them if your bag is full.' }
  ];

  function S(category, kind, qty, unit) { return { category: category, kind: kind, qty: qty, unit: unit || '' }; }

  var ITEMS = [
    // Must bring
    { id: 'nric', group: 'must', name: 'NRIC', qty: '1', tip: 'You need it on enlistment day. Keep it on you, not at the bottom of the bag.', stock: null },
    { id: 'enlistment-letter', group: 'must', name: 'Enlistment letter', qty: '1', tip: 'Your reporting details and the official packing list are in it.', stock: null },
    { id: 'cash', group: 'must', name: 'Small amount of cash', qty: '1', tip: 'For small buys before your first allowance comes in.', stock: null },
    { id: 'goggles', group: 'must', name: 'Swimming goggles', qty: '1', tip: 'On the official list for swimming lessons and tests.', stock: null },
    { id: 'toothbrush', group: 'must', name: 'Toothbrush', qty: '2', tip: 'Bring a spare.', stock: S('Toiletries', 'count', 2, 'brush') },
    { id: 'body-wash', group: 'must', name: 'Body wash or soap', qty: '1 bottle', tip: 'A bottle with a cap that clicks shut, so it does not leak.', stock: S('Toiletries', 'levels', 1, 'bottle') },
    { id: 'shampoo', group: 'must', name: 'Shampoo', qty: '1 small bottle', tip: 'With the short haircut, one small bottle lasts a long time.', stock: S('Toiletries', 'levels', 1, 'bottle') },
    { id: 'face-wash', group: 'must', name: 'Face wash', qty: '1 tube', tip: 'Sweat and sunblock every day add up.', stock: S('Skincare', 'levels', 1, 'tube') },
    { id: 'deodorant', group: 'must', name: 'Deodorant', qty: '1', tip: 'Roll-on or stick. Your bunk mates will thank you.', stock: S('Toiletries', 'levels', 1, 'bottle') },
    { id: 'nail-clipper', group: 'must', name: 'Nail clipper', qty: '1', tip: 'Nails get checked. Keep them short.', stock: null },

    // Recruits recommend
    { id: 'underwear', group: 'recommend', name: 'Underwear', qty: '7-12 pairs', tip: 'The most repeated tip in Reddit packing threads. Laundry days are not every day.', stock: S('Clothing', 'count', 10, 'pair') },
    { id: 'hangers', group: 'recommend', name: 'Hangers and clips', qty: '6-10', tip: 'For drying clothes after washing. Clips stop them blowing away.', stock: null },
    { id: 'power-banks', group: 'recommend', name: 'Power banks', qty: '2', tip: 'Charging points are scarce in Tekong. Two get you through confinement.', stock: null },
    { id: 'multi-port-charger', group: 'recommend', name: 'Multi-port charger', qty: '1', tip: 'Chargers are limited, so bring one you can share with your bunk mates.', stock: null },
    { id: 'portable-fan', group: 'recommend', name: 'Portable fan', qty: 'At least 1', tip: 'It can get hot in bed. Get one that clips onto the bunk bed railing.', stock: null },
    { id: 'detergent', group: 'recommend', name: 'Detergent', qty: '1 pack', tip: 'Powder or liquid both work. Seal it in a ziplock bag so it does not leak.', stock: S('Supplies', 'levels', 1, 'pack') },
    { id: 'toilet-paper', group: 'recommend', name: 'Toilet paper', qty: '6-7 rolls', tip: 'Bring enough for your whole stay. Too bulky to carry in later with only an Assault Bag.', stock: S('Toiletries', 'count', 7, 'roll') },
    { id: 'prickly-heat', group: 'recommend', name: 'Prickly heat powder', qty: '1 bottle', tip: 'Helps with heat rash and itchy skin in the Tekong heat.', stock: S('Skincare', 'levels', 1, 'bottle') },
    { id: 'cooling-wipes', group: 'recommend', name: 'Cooling wipes', qty: '2 packs', tip: 'Cools you down fast after outfield or a run.', stock: S('Skincare', 'levels', 2, 'pack') },
    { id: 'air-freshener', group: 'recommend', name: 'Air freshener or fabric spray', qty: '1 can', tip: 'Bunks and boots get smelly fast.', stock: S('Supplies', 'levels', 1, 'can') },
    { id: 'slippers', group: 'recommend', name: 'Cheap slippers', qty: '1 pair', tip: 'For the shower and the bunk. Cheap ones, because they may go missing.', stock: null },
    { id: 'panadol', group: 'recommend', name: 'Panadol', qty: '1 pack', tip: 'For headaches in the first weeks. See the medical centre for anything more.', stock: S('Remedies', 'count', 1, 'pack') },
    { id: 'pens', group: 'recommend', name: 'Pens', qty: '3', tip: 'You fill in a lot of forms. Do not be the one always borrowing.', stock: S('Supplies', 'count', 3, 'pen') },
    { id: 'earphones', group: 'recommend', name: 'Earphones', qty: '1', tip: 'For calls and music in your own time.', stock: null },
    { id: 'ziplock-small', group: 'recommend', name: 'Small ziplock bags', qty: 'At least 10', tip: 'For going outfield and organising small things in your locker.', stock: S('Supplies', 'count', 10, 'bag') },
    { id: 'ziplock-big', group: 'recommend', name: 'Big ziplock bags', qty: 'At least 20', tip: 'Easier bag checks, a tidier locker, and they keep your things dry outfield.', stock: S('Supplies', 'count', 20, 'bag') },

    // Nice to have
    { id: 'wet-wipes', group: 'nice', name: 'Wet wipes', qty: '2 packs', tip: 'Quick clean-up when there is no time to shower.', stock: S('Toiletries', 'levels', 2, 'pack') },
    { id: 'plasters', group: 'nice', name: 'Plasters and blister pads', qty: '10', tip: 'New boots plus route marches mean blisters.', stock: S('Remedies', 'count', 10, 'piece') },
    { id: 'muscle-rub', group: 'nice', name: 'Muscle rub or pain relief patches', qty: '1', tip: 'For sore legs and shoulders after training.', stock: S('Remedies', 'levels', 1, 'tube') },
    { id: 'sunblock', group: 'nice', name: 'Sunblock', qty: '1 bottle', tip: 'Long hours outdoors.', stock: S('Skincare', 'levels', 1, 'bottle') },
    { id: 'small-towel', group: 'nice', name: 'Small towel', qty: '1', tip: 'For sweat during training. Dries faster than a big one.', stock: S('Clothing', 'count', 1, 'towel') },
    { id: 'religious-item', group: 'nice', name: 'Religious item', qty: '1', tip: 'If it brings you comfort, bring it.', stock: null }
  ];

  var ISSUED = { text: 'SAF will issue you a Polar smart watch, so there is no need to bring one. Toothpaste, uniforms, boots and field gear are provided too. Do not buy them.' };

  var DISCLAIMER = 'This is an unofficial list made from tips past recruits shared online. Always follow the packing list in your enlistment letter.';

  window.PACKLIST = { groups: GROUPS, items: ITEMS, issued: ISSUED, disclaimer: DISCLAIMER };
})();
