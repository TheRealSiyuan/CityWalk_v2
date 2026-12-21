# Release

## Status: v0.9.0 release candidate — waiting for launch approval

| | |
|---|---|
| Live (public) | https://therealsiyuan.github.io/CityWalk_v2/ — serves `main`; deploys on every push |
| Last verified live | 2026-10-26: the live page served the commit that added races (strings "Race", "Restart", "Quit", "Other races" present). Fetched over the web from this environment; not opened on a physical phone. |
| itch.io package | `npm run package:itch` → `release/citywalk-itch-0.9.0.zip` (~200 kB, `index.html` + one JS file) |
| CrazyGames package | `npm run package:crazygames` → `release/citywalk-crazygames-0.9.0.zip` (~198 kB, solo, no external links; scanned in CI) |
| Listing copy | `marketing/LISTING.md` |
| Media | `marketing/cover-630x500.png`, `marketing/screenshots/`, `marketing/citywalk-short-vertical.mp4` (23 s, 720×1280), `marketing/citywalk-gameplay-1280x720.mp4` (20 s) |

## Release gate (all must pass before a public release)

- [x] `npm run build` — zero TypeScript errors
- [x] `npm test` — unit tests (swing physics, collision vs rendered roofs, traversal bots, races)
- [x] `npm run e2e` — phone viewport, desktop viewport, swing, race, two-player
- [x] GitHub Actions build + deploy green
- [ ] Owner has played the release candidate on a phone and a desktop
- [ ] Owner approval for the specific external action (see below)

## Pending approval: first external launch

See the approval request in `DECISIONS.md` (latest entry). Nothing has been published
anywhere except the existing GitHub Pages site.

## Known issues (v0.9.0)

- Desktop: while mouse-look has the cursor locked, the Race, Restart and Quit buttons need Esc
  first (R restarts, Q quits since 2026-12-09; M toggles sound since 2026-12-21; Enter takes a race card). The finish card releases the cursor by itself
  (2026-12-08, tested in headless Chromium only).
- Home-screen install (2026-12-06) is checked in the build and test browser only; icon crop and fullscreen on real phones not seen. No offline mode.

- Link-preview card (2026-11-21) is checked in the build and the test browser only; how each
  chat app renders it has not been seen. Its address is fixed to the GitHub Pages URL in
  `vite.config.ts` (`PUBLIC_URL`); change it there if the game moves.
- The race direction arrow (2026-12-14) points straight at the next stop, not along a clear path,
  so it can point across a building or the river. Seen only in headless screenshots.
- Race medal targets (2026-11-23) are set from straight-line route length and bot runs, not from
  human play; some dailies route around buildings or the river and may be harder than others.
  On 2026-12-03 a bot that holds Swing and steers straight at each stop earned gold on the 28 Dec daily.
- Frame rate on real phones is unmeasured (tests use software rendering). Players can now see it
  in-game: journal → "Frame rate: shown".
- Automatic resolution (2026-12-13) gives the sharp picture back when lowering it buys no frames;
  tested with pretend devices only. A phone that is slow for reasons other than graphics may still
  blur for a few seconds while it tries.
- A friend who connects just as the game re-joins the room (it does so while you are alone) can
  wait up to about 27 s to appear (about 6 s less in theory since 2026-11-07, not yet measured).
  The permanent empty street this could cause was fixed on 2026-11-04. Under heavy CPU load in
  the build machine, some joins took 50 s or more, with or without the 2026-11-07 change. On
  2026-11-14 a re-join after an abrupt drop also failed the browser test in CI (45 s limit). Fixed locally
  2026-11-16 (both sides re-joined in lockstep; now one side waits): 7 of 7 re-joins in ~5 s, not
  yet proven in CI or over the real internet.
- Multiplayer over the public internet is unverified from the build environment; strict
  NATs without TURN fall back to solo.
- Rope can pass the London Eye wheel and thin details (not solid by design).
- The live gap to your ghost is an estimate (where your best run passed closest to you on the
  current leg); it hides when you take a path more than 60 m from your best run's.
- Parks and the river still have nothing to swing from in places (a short hint says so on a missed
  press). Trafalgar Square and the Palace forecourt got swing lamps on 2026-12-10; not yet felt by a
  human, and a few headings at the forecourt's edges still miss.
- A friend's ghost from a challenge link moves less smoothly on longer runs (fewer frames fit in a
  link), and very long nonstop-swinging runs lose its rope. Links shared before 2026-11-05 have no
  rope. Challenge links are off in the CrazyGames build. A fixed-route run too long to fit a link
  shows no share button.
- The CrazyGames build is solo only (no shareable room links there); multiplayer would need
  the CrazyGames SDK invite links (Full Launch work).
- On itch.io the page URL cannot carry a room code, so Share links point at the GitHub
  Pages address; friends join there.
