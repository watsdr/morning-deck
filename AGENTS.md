# AGENTS.md: Morning Deck

Morning Deck is Derek's swipe-card phone app (installable PWA) that gathers the questions his bots have for him into one morning deck. A gesture only records a decision in the answer log; the app never sends, buys or submits anything.

This file holds stable rules for any coding agent, Claude or Grok. Read `HANDOFF.md` first for current status.

## Stack
- Language: JavaScript. Server is plain Node.js `http` with no runtime dependencies (Node 18+ is enough; the shared box runs Node 24).
- Front end: vanilla HTML/CSS/JS PWA in `public/` (service worker `sw.js`, manifest).
- Dependencies: `qrcode`, `web-push` (runtime); `playwright-core`, `pngjs`, `jsqr` (dev/tests).
- Store: local JSON files under `data/` (git-ignored).

## Commands
- Install: `npm ci`
- Run: `scripts/start.sh` (server only, default port 8787). `scripts/stop.sh` stops it.
- Test: `npm test` (runs the core suites, each on its own isolated server and temp data dir). More suites live in `test/`; run one with `node test/isolated.js test/<name>.js`.
- Lint or format: none configured.
- Build: none; the app is served as static files plus the Node server. `node scripts/build-pages.js` builds the public GitHub Pages demo in `docs/`.

## Layout
- `server.js`: Node API and static server; `lib/`: server modules (core, pairing, push, recap, insights, uploads, device keys).
- `public/`: the phone PWA.
- `friends/`: Morning Deck for Friends, a serverless version that builds a deck on the phone.
- `docs/`: GitHub Pages demo (sample data) and bot API notes (`docs/BOT-API.md`, `docs/POSTING-API.md`).
- `scripts/`: start/stop, demo instance, backups, icons, resets.
- `test/`: Playwright and Node test suites; `card.schema.json`: card format.
- `screenshots-friends/`: screenshots.

## Conventions
- Tests must never touch the live server on port 8787 or the live `data/` folder; use `test/isolated.js`.
- Config lives in `.env` (git-ignored). Never print, copy or commit its values, and never put the private phone link in docs.
- A gesture only records a decision. Do not add code that sends messages, buys, submits or calls outside services without Derek's OK.
- Keep the app installable and working offline; check `node test/installability.js` after PWA changes.

## Rules for AI agents (Claude and Grok)
- Read `HANDOFF.md` before starting and update it before finishing, in the same PR when possible.
- Work on a task branch named `claude/<task>` (Claude) or `grok/<task>` (Grok). `cursor/...` stays reserved for Cursor cloud agents. Only the side that created a branch pushes to it.
- `main` is the integration branch (there is no `dev`). Open a pull request into `main`; never commit or push straight to `main`.
- Run `npm test` before opening a pull request, and say in the PR what you ran and the result.
- Never commit secrets, keys, tokens, `.env` files or real deck data. This repo is public.
- Ask Derek before creating repos, merging to `main`, deploying, publishing to GitHub Pages, or restarting the live server or tunnels.
- Do not add `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`. Claude Code reads this `AGENTS.md` when no CLAUDE.md exists, and Grok Build loads both files if both exist, which would duplicate the rules.
- Work that is only on the shared Grok Bot computer (uncommitted local changes) belongs to the Morning Deck bot; do not assume it is on GitHub.
