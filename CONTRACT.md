# BMT Packing Tracker: build contract

The new public app is a repackaging of the personal "Tekong Stock Pile" app in this folder. It is fully offline, has no
account and no server, and ships as an Android app (Capacitor), with iPhone possible later from the same code.

## Removed completely
- Supabase (client library, config.js, sync queue, realtime, migrations) and the Telegram bot.
- Any network call at runtime. The app must work in airplane mode from first launch. No CDN scripts, no Google Fonts.

## Kept (do not redesign)
- The "Night lake + Glass" look in app/css/app.css and the existing screens: Home (used today), category tiles,
  item detail (10% taps, refillable, notes, remove-not-used), History, Book out (countdown + home list).

## Script order in app/index.html (already wired, do not reorder)
packlist.js, store.js, notify.js, icons.js, ui-base.js, ui-screens.js, ui.js

## window.PACKLIST (app/js/packlist.js, read-only seed, already written)
{ groups:[{key,label,hint}], items:[{id,group,name,qty,tip,stock:{category,kind,qty,unit}|null}], issued:{title,text,url}, disclaimer }
Groups: must, recommend, nice, leave. 'leave' items are info only: no status buttons.

## window.Store additions (store.js owner: data agent)
All actions keep the existing return shape used by UI.done (read store.js for it) and persist to localStorage immediately.
State (getState()) gains:
- profile: { enlistDate: 'YYYY-MM-DD'|null, reminderOn: true, reminderTime: '22:00', onboarded: false }
- packing: [{ id, status: 'todo'|'packed'|'buy'|'skip'|'hidden', moved: bool, custom: {name, qty, tip, group, stock}|null }]
  Only entries that differ from the seed default are stored; seed items default to status 'todo'.
- ready is true right after init() (no loading state, no load errors from the network). title default 'BMT Packing Buddy'.
- First launch: no stock items at all (empty kit), packing all 'todo'.
Actions:
- setProfile(patch)                      merge into profile
- setPackStatus(id, status)              status in todo|packed|buy|skip; toggling the same status again returns it to todo
- addPackItem({name, qty, group, category, kind, unit}) custom item (group must|recommend|nice), status todo
- hidePackItem(id)                       seed item -> 'hidden'; custom item -> deleted
- resetPacking()                         clear all packing entries back to seed defaults
- movePackedToStock()                    for every packed, not-yet-moved item with stock != null: if a stock item with the
                                         same name exists, add qty to it (count: qty += n; levels: push n x 100), else addItem
                                         with that category/kind/unit and qty. Marks moved:true. Logs as restock.
                                         Returns ok + message like 'Moved 9 items into your stock'.
- exportBackup() -> string               JSON of everything (items, log, notes, homeList, bookout/bookin, title, profile, packing) with {app:'bmt-packing-tracker', version:1, exportedAt}
- importBackup(string)                   validate, replace all state, persist; ok:false + message on bad file
Selectors (Store.sel) gain:
- packing(state) -> { groups:[{key,label,hint,items:[{id,name,qty,tip,group,status,moved,hasStock,custom}]}],
                      counts:{total,packed,buy,skip,todo}, toMove: n }   (counts exclude 'leave' and hidden)
- week(state) -> { started:bool, week:n, day:n, daysToGo:n|null }  from profile.enlistDate, Singapore days. week 1 day 1 = enlist day.
- nightly(state, nowMs) -> { title, body, low:[names], usedToday:[{name,text}], toWash:n }
  title 'Stock check before lights out'. body: short plain text, max ~3 lines, e.g.
  'Low: Toothpaste, Detergent. Used today: 2 items. 3 clothes to wash.' or 'All stocked up. Nothing running low.'
- Remove syncNow and all sync status fields from the UI contract (keep harmless defaults if screens read them).

## window.Notify (app/js/notify.js owner: native agent)
- Notify.init()  called once by ui.js after Store.init(). Subscribes to Store (debounced ~2 s) and reschedules.
- Notify.reschedule()  cancels ids 2201-2207 and schedules the next 7 nights at profile.reminderTime (Singapore time is
  the phone's local time; use local time) with Store.sel.nightly(state) text. Night 1 uses today's numbers; later
  nights use 'Used today: nothing logged yet' wording from nightly() with a future nowMs. Does nothing if reminderOn false.
- Notify.requestPermission() -> Promise<'granted'|'denied'|'unavailable'>  (Android 13 POST_NOTIFICATIONS + exact alarm)
- Notify.status() -> Promise<'granted'|'denied'|'unavailable'>
- Notify.test()  shows one notification in 5 seconds with the current nightly() text.
- In a plain browser (no window.Capacitor) every method resolves to 'unavailable' / no-op without errors.

## UI additions (ui-*.js owner: UI agent)
- Welcome screen on first launch (profile.onboarded false): app name, disclaimer, enlistment date (optional), reminder
  toggle + time (default on, 22:00), button to allow notifications (Notify.requestPermission), 'Start packing'.
- New 'Pack' tab: progress bar (packed of total), groups with Packed / Buy / Skip chips per item, tip line, add own item,
  hide item, 'Move N packed items into my stock' button, 'Shopping list' filter for 'buy', the issued-items card, the
  disclaimer, 'Reset list'. 'leave' group shows as plain info cards.
- Settings screen (reachable from Home header): reminder on/off + time + 'Send a test', notification permission state,
  enlistment date, Backup (download/share JSON) and Restore (file picker), app version, disclaimer, 'Reset everything'.
- Home header shows 'Week X of BMT' when enlistDate is set (or 'N days to enlistment' before it).
- Empty states: Home/categories with no stock point the user to the Pack tab.
- Remove every sync/offline banner, 'Try again', Supabase, Telegram reference.
