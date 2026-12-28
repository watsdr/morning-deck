# Changelog

## Unreleased — last-mile polish pass (2026-12-28, branch last-mile-polish-2026-12-28)

- Header greeting no longer cuts off at "Good evening, Derek…" on 360–390px phones; it wraps to a second line so the date stays visible.
- Action-button hover lift only applies on devices that can hover, so a tap on a phone no longer leaves a button raised.
- Reply sheet and photo-thumbnail exits ease out instead of ease-in.
- Tour "Skip" button raised from 43px to a 44px touch target.
- Service worker cache md-v35.

## Unreleased — UX streamline pass (2026-12-11, branch ux-streamline-2026-12-11)

- Calmer card at rest: the four edge gesture pills are gone (the action bar already names each gesture); the active one still lights up while you drag. The card gets that room back, so Details shows more and labels no longer truncate at 360px.
- Clean stack edges: cards two back show only paper, so no clipped text peeks out under the top card.
- Real spring easing: CSS linear() springs for pops, buttons and the card that rises to the top (cubic-bezier fallback).
- 44px tap targets for Insights, Settings, Undo and Reply at 360px; the action bar no longer squeezes them.
- Undo toast shows a draining countdown line; Undo gives a light haptic.
- The deck behind the reply sheet is inert while the sheet is open.
- color-scheme meta follows the theme toggle; theme switch cross-fades via a View Transition (off under reduced motion).
- IME-safe keys: deck shortcuts ignore keys during IME composition.
- Service worker cache md-v34.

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
