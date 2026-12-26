# BMT Packing Buddy v1.1: build contract

Read CONTRACT.md first (v1.0). This file only lists what changes in v1.1. The look (Night lake + Glass, Nunito,
peach/lavender on navy) does NOT change.

## Owner feedback this release answers
1. Tablet: the app is a narrow 480px phone column in the middle of a tablet screen. Use the space.
2. Start: let people choose "Getting ready to enlist" (packing list first) or "Already in BMT" (go straight to stock taking).
3. A short in-app tutorial so new users get going fast.
4. Too much unnecessary information (e.g. the "Leave at home" list). Cut it.
5. Too many buttons; choices are confusing. Simplify.

## Decisions (final)
- "Leave at home" group is removed from the app entirely. 'leave' stays out of PACKLIST.groups and items.
- The "SAF issues these" card is reduced to one short line at the bottom of the Pack screen.
- The disclaimer appears only on the welcome screen and in Settings > About, not on the Pack screen.
- Pack rows: ONE main tap target (the whole row toggles Packed on/off, with a big check circle) plus ONE small
  secondary toggle "Need to buy" (cart icon, aria-pressed). No Skip button, no trash button on rows.
  Tapping the item's info button (i) or long-pressing opens a small sheet with the tip, quantity, "Remove from my list".
  Tips are NOT shown inline any more (only in that sheet). The suggested quantity stays inline, small.
- Pack filters: "To pack" (todo+buy), "To buy", "Packed". Default "To pack". Counts on each.
- Mode: profile.mode is 'prepack' or 'inbmt'.
  - prepack: tab bar Home, Pack, [Log], Search, History (as now).
  - inbmt: the Pack tab is replaced by "Add" (opens the Stock up screen, #/stockup). Packing list is hidden.
  - Settings has "I'm getting ready to enlist / I'm already in BMT" switch.
  - Home, prepack mode, once the enlistment date has passed: one dismissible card "Enlisted? Switch to stock mode".
- Stock up screen #/stockup (main screen for inbmt start; also reachable from Home empty state and Settings):
  lists every PACKLIST item with stock != null, grouped by category, each with a - / + stepper (start 0) and
  the unit word, plus "Add something else" (existing add-item flow). Bottom sticky button "Add N items to my stock".
- Tutorial: 3 cards (4 max) shown once right after the welcome screen, text depends on mode, with Next / Skip and dots.
  prepack: 1 Tick items as you pack (cart = need to buy) · 2 Move packed items into stock · 3 Tap − to log what you use · 4 10pm stock check.
  inbmt:   1 Add what you have · 2 Tap − to log what you use · 3 10pm stock check before lights out.
  "Show the tutorial again" in Settings. Each card: icon or tiny drawn illustration, a headline, one sentence.
- Welcome screen becomes 2 short steps: (1) choose mode (two big cards); (2) enlistment date (optional) + reminder on/off
  + time + Allow notifications + Start. Keep it to one screen-height each on a phone.
- Settings is trimmed: sections Reminder, BMT (mode, enlistment date, book out), Your data (backup, restore, reset), About.
  Remove settings nobody needs from the first screen if they are rarely used (keep them, but tuck "Reduce glass effects"
  and "Title" under an "More" disclosure).

## Store changes (data agent)
- profile gains mode: 'prepack'|'inbmt'|null (null until chosen) and tutorialDone: false. Existing saved profiles with
  onboarded:true and no mode -> mode 'prepack', tutorialDone true (do not re-show to existing users).
- Old packing entries with status 'skip' load as 'hidden'. setPackStatus accepts todo|packed|buy only ('skip' -> 'hidden').
- sel.packing(state) -> { groups:[{key,label,hint,items:[...same fields...]}], counts:{total,packed,buy,todo}, toMove }
  (no 'leave', no skip; hidden excluded).
- New action addStarterStock(list): list = [{id, qty}] of PACKLIST ids (qty > 0) -> same merge logic as
  movePackedToStock (add to same-name item or create), logged as restock, returns ok + 'Added N items to your stock'.
  Also accepts {name, category, kind, unit, qty} for custom rows.
- New selector sel.starterList(state) -> [{category, items:[{id, name, unit, kind, have}]}] where have = current stock
  count of a same-name item (0 if none), for the stepper hint "You have 2".
- exportBackup/importBackup carry the new profile fields.

## Files and owners
- data agent: app/js/store.js, app/js/packlist.js, tests/*
- flows agent: app/js/ui-screens.js, app/js/ui.js, app/js/ui-base.js, app/js/icons.js, app/css/flows.css (new, linked
  after app.css in index.html: orchestrator adds the link)
- layout agent (runs after flows): app/css/app.css and app/css/flows.css; may add class names in ui-*.js only for
  layout hooks.
