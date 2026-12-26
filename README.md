# BMT Packing Buddy

*BMT? I'm always ready.*

An unofficial packing list and offline stock tracker for new recruits heading to Basic Military Training (BMT) in Singapore.

**Website:** https://bmt-pack-and-stock.vercel.app/ · **Download:** [latest Android APK](../../releases/tag/latest)

- **Packing list**: a checklist of what to bring, what is nice to have and what to leave at home. Mark each item Packed, Buy or Skip, add your own items, and keep a shopping list.
- **Stock tracker**: once you are in camp, track toiletries, clothes and remedies (counts, or levels in 10% taps), see what is running low, and keep a book-out list for the weekend.
- **10pm stock check**: a nightly reminder before lights out that tells you what is running low and what you used today.

Everything works in airplane mode.

## Screenshots

_Screenshots coming soon._

## Install on Android

1. On your phone, open the **[Releases page](../../releases)** of this repository.
2. Under the newest release, tap the `.apk` file (named `BMT-Packing-Buddy-...apk`) to download it. The `latest` entry is the newest automatic build; numbered releases (v1.0.0 and so on) are the stable ones.
3. Open the downloaded file. Android will ask you to allow installs from your browser (or Files app). Allow it for this one install.
4. Tap **Install**, then **Open**. On first launch, allow notifications if you want the 10pm reminder. If Android shows an "Alarms & reminders" screen, switch it on so the reminder arrives on time.

Builds without a release signing key are debug-signed. Android may show an "unknown app" warning: that is expected for apps installed outside the Play Store.

## Privacy

- All your data stays on your phone. There is no account, no server and no tracking.
- The app makes no network calls. Fonts and the packing list are bundled inside the app.
- Notifications are scheduled locally by Android; nothing is sent anywhere.

## Backup and restore

In **Settings** use **Backup** to save a JSON file of your list, stock, history and notes (download or share it to Drive, WhatsApp or anywhere you like). Use **Restore** and pick that file to bring everything back, for example after changing phones. Uninstalling the app deletes its data, so back up first.

## Disclaimer

This is an unofficial community tool. It is **not affiliated with, endorsed by or connected to MINDEF, the SAF or any government agency**. The packing list is only a guide. **Always follow your own enlistment letter and your unit's instructions**, which take priority over anything in this app.

## Credits

The packing tips come from the experience of past recruits shared on Reddit and in NS guides. Thank you to everyone who wrote them down.

## iPhone (later)

The same code can be built for iPhone with Capacitor: run `npx cap add ios`, then open the project in Xcode. This needs a Mac and an Apple Developer account, so it is not available yet.

## Development

- `app/` is plain HTML, CSS and JavaScript with no build step. Open `app/index.html` through any static server (for example `npx serve app`) to try it in a browser; reminders only work in the Android app.
- State lives in `app/js/store.js`, the seed packing list in `app/js/packlist.js`, the nightly reminder in `app/js/notify.js`, and the screens in `app/js/ui-*.js`.
- Tests: `npm ci` then `npm test`.
- Android wrapper: [Capacitor](https://capacitorjs.com/) (needs Node 24 or newer). `npm run cap:sync` copies `app/` into `android/`.
- APK builds happen in GitHub Actions (`.github/workflows/android.yml`) on every push to `main`, on `v*` tags and by hand. Tag builds publish a release; `main` builds replace the rolling `latest` prerelease.
- Optional signing: add the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` and the workflow builds a signed release APK instead of a debug one. Keep the same keystore across releases so updates install over older versions.

## Licence

MIT, see [LICENSE](LICENSE). Nunito font: SIL Open Font License 1.1 (`app/fonts/OFL.txt`).
