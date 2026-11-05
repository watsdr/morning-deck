# Changelog

## v1.0.0 — 2026-11-05

First tagged release of Morning Deck (PWA + private Node server).

### Highlights
- Stay signed in on installed apps via IndexedDB device-key renew (no reload loop).
- Skipped & snoozed view (`/?view=waiting`) with honest empty state.
- Morning alert helper (`scripts/notify-ready.sh`) and Funnel watchdog improvements.
- UI polish: sentence-case chips, readable light all-caught-up screen, stacked section heads, press feedback.
- Lock screen: Sign in and Request access buttons now share full width.
- Friends static app: news-feed removed from the service list.
- Service worker cache bumped to `md-v32`.

### Verification (release checklist)
- `npm test` — 11/11 suites pass on an isolated port.
- `node test/friends.js` against a local static `docs/` serve — 66/66.
- Five-gesture headless: `node test/isolated.js test/e2e.js` — allOk.
- Leak scan: `.env`, `data/`, APK, keystore not tracked; no PEM/private keys in history; private mantra absent from tree/history.
- `npm audit` — 0 vulnerabilities.
- PWA: manifest icons 192/512 (any + maskable); SW offline shell; installability checked on isolated origin.
- Phone-sized release screenshots (light + dark) under `/workspace/md-shots/release-*.png`.

### Still private / Derek actions
- Do **not** publish the Android APK or keystore (`run/apk/`, `run/android/` are gitignored).
- APK currently built as `morning-deck-1.2.0.apk` via `/workspace/morning-deck-android` — versioning is separate from package `1.0.0`; rebuild/sign when aligning.
- Push the three unpushed commits + this release commit and the `v1.0.0` tag when ready.
- Restart the live server (8787) to pick up `server.js` lock-screen CSS; do not restart from this bot session.
