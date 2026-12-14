# Handoff: Morning Deck

Last updated: Mon Dec 14, 2026 by Grok (Chief of Staff) on branch `grok/bootstrap-agents-md`

## Current status
The `main` branch holds the Morning Deck server and PWA, the Friends version and the GitHub Pages demo. This file and `AGENTS.md` are new, added so Claude Code and Grok can share the repo. Four draft PRs (#1 to #4) are open against `main`.

## Just finished
- Added `AGENTS.md` (shared rules for Claude and Grok) and this `HANDOFF.md` in the bootstrap draft PR.

## Next up
1. Derek reviews the bootstrap draft PR.
2. The Morning Deck bot decides what to do with its uncommitted local changes on the shared box (branch `ux-streamline-2026-12-11`, last local commit Dec 11). They are not on GitHub.
3. Review or close the open draft PRs #1 to #4.

## Decisions made
- GitHub is the shared home for Claude and Grok work (proposed; pilot pending Derek's OK).
- `AGENTS.md` is the only instructions file; no CLAUDE.md.

## Known issues
- Local checkout on the shared box is ahead of GitHub on branch `ux-streamline-2026-12-11` with untracked files.

## How to verify
- `npm ci && npm test`

## Needs owner approval
- Merging this bootstrap PR into `main`.
