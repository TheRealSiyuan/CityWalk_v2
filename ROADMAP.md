# Roadmap

Ordered by impact on getting real players and the first revenue.

## Now (v0.9 → v1.0)

0. **Multiplayer joins**: stuck joins fixed (2026-11-04); a dropped stuck peer now triggers an
   immediate re-join (2026-11-07, unit-tested, real-browser gain not measured). Remaining: slow
   joins (50 s+) seen when 6 browsers shared a 2-core machine, in both old and new builds;
   find whether that is just load or a real slow path. Deploy now waits for e2e (2026-11-08).
   The "User-Initiated Abort" CI flake (2026-11-10) is fixed: it was the library logging a
   friend's abrupt close as an error (2026-11-11). The re-join after an abrupt drop failed the
   two-player test 3 of 6 isolated runs on 2026-11-14: top engineering task now. 2026-11-15:
   normal re-join measured ~5 s, slow path 30 s+; "wait for the library's own reconnect" tried and
   rejected (slower, still failed); failure now logs both sides' network view.
   2026-11-16: cause found (both sides re-joined on the same tick, in lockstep); now only the
   lower id re-joins and the other waits. Re-join step 7 of 7 locally at ~5 s. Watch CI.
   2026-11-17: CI green on both runs since (re-join 1.9 s in the latest). Keep watching.
   2026-11-18: one CI failure (run 44027868413) was a test race, not the game: the tutorial
   timed out between the test's check and its tap. Test fixed. Keep watching.
   2026-11-19: CI green for that fix (run 44247361134). Keep watching.
   2026-11-23: a different flake: the desktop test's race countdown took over 10 s on CI (run
   45120771220, green on re-run). Probably low CI frame rate (frames are capped at 0.1 s).
   2026-11-26: same flake again (run 45765027926, deploy skipped). 2026-11-27: fixed at the cause,
   the countdown now runs on real seconds instead of capped game time. Watch CI.
   2026-11-28: CI green on both runs since the fix (45948358220, 45948839415). Keep watching.
   2026-12-02: new flake (run 46821330072, deploy skipped): race tests used a fixed pause after each
   teleport, too short for a slow CI frame. 2026-12-03: tests now wait until each stop is counted. Watch CI.
   2026-12-04: CI green on both runs since (47045674987, 47046512436). Keep watching.
   2026-12-21: desktop test 'key hints shown, WASD and Space work' failed once in CI (Enter did not clear the race card in 5 s; run 50738487889), passed on re-run. Watch for a repeat before changing the test. 2026-12-22: probable cause (the card's 15 s auto-hide) addressed in the game, not reproduced locally; watch CI.
   2026-12-05: still green (47276688759, 47277361739, 47485984315, 47486496267).
1. **Owner playtest on phone + desktop**, fix anything it surfaces. Turn on journal → "Frame rate:
   shown" (added 2026-11-20) and note the fps number in busy spots (Westminster, the City) so the
   quality presets can be tuned from real data.
2. **itch.io launch** (awaiting approval — `DECISIONS.md`).
3. **CrazyGames Basic Launch** (awaiting approval — `DECISIONS.md`). The no-external-links
   build is done (`npm run package:crazygames`).
4. **Ghost polish**: live gap to the ghost (done 2026-10-31); challenge links for the daily
   (done 2026-11-03); rope on a friend's ghost (done 2026-11-05); links for the fixed routes
   (done 2026-11-06). Nothing left here until players say otherwise.
5. **Player options**: camera speed (Slow/Normal/Fast), inverted look and sound now saved on the
   device (done 2026-11-19, needs a feel check on a real phone). Next only if players ask:
   separate horizontal/vertical speed, left-handed button layout.
6. **Link previews** (done 2026-11-21): room and challenge links pasted into chat apps now show
   a picture card with the title, public build only. Check how it looks the next time you share
   a link (WhatsApp, Discord, iMessage); some apps cache an old preview for a while.
7. **First-run polish**: daily-race card after a first tutorial (done 2026-11-01); "how races
   work" hint on the first countdown (done 2026-11-02); compass hides while the card shows
   (done 2026-11-03); R restarts a race on desktop (done 2026-11-22). Desktop cursor is released on the finish card and Enter takes the race card (done 2026-12-08; check with a real mouse). The daily card says when the next route arrives (done 2026-12-04).
8. **Landmark card over the race HUD** (seen 2026-11-24, fixed 2026-11-25): landmarks found
   during a race or under the finish card now save at once but hold their fact card until you are
   back in free roam; the latest find shows, with "+N more on that run". Needs a look on a phone.
9. **Race medals** (done 2026-11-23; live "Gold 0:35.0" chip in the HUD done 2026-11-24): gold/silver/bronze targets from route length, on the finish
   card and route list (the list names the next medal to chase, done 2026-11-26). Finish card says "New silver medal!" on an upgrade (done 2026-11-28). Finish card says how far off or ahead of your old best you were (done 2026-11-29). Shared race messages name the medal earned (done 2026-12-01). Medal tally at the top of the race list (done 2026-12-02). Finish card says how much faster the next medal needed on a near miss (done 2026-12-05). A steer-straight bot earned gold on the 28 Dec daily (2026-12-03 probe), so gold may be too easy on open dailies. Needs a human check that gold is hard but reachable; tune `medals` in
   `src/config.ts`.

## Next

- Sound key (done 2026-12-21): M toggles sound on desktop, also while the cursor is locked. Check with a real keyboard.

- Reduced motion (done 2026-12-19): all CSS animations switch off when the device asks for less motion. Check with the setting on in a real phone's accessibility options.

- No WebGL (done 2026-12-18): the loading splash now explains it and how to fix it. Seen only in a test browser with WebGL blocked.

- Small phones (done 2026-12-17): Share button was cut off on 320–360 px wide screens and the
  first-race hint covered the character; both fixed. Check on a real small phone.

- Desktop menus (done 2026-12-16): Esc closes the journal and race list. Check on a real desktop.

- Desktop first visit (done 2026-12-15): touch hint circles hidden on desktop; tutorial step timers start at the
  first press. Check on a real desktop browser; the step lengths (3/2/2.5/5 s in `src/ui.ts`) are unchanged.

- Race direction arrow (done 2026-12-14): the next-stop line in the race HUD now has an arrow. It was
  missing because the compass is hidden while racing. Check on a phone that it reads at a glance.

- Short wide screens (done 2026-12-11): journal and race list fit phones held sideways and 800×450
  portal frames; check once on a real phone in landscape.
  The race HUD there no longer covers the character (Restart/Quit moved top right, 2026-12-12).

- Plaza swing lamps (done 2026-12-10): swing through Trafalgar Square and the Palace forecourt on a
  phone; if the Trafalgar ones get in the way, edit `plazaLamps` in `src/config.ts`.
- Finish card offers an unraced route ("Try next", done 2026-12-07); check it reads well on a phone.
- Home-screen install (done 2026-12-06): manifest + icons on the public build; check the icon and fullscreen on a real phone.

- Multiplayer race: everyone in a room races the same route. First slice done 2026-11-12:
  friends in a room see a toast with each other's race times. Second slice done 2026-11-13: a
  "Race it" card offers the same route in one tap (only when you are not racing). Third slice
  done 2026-11-14: that race shows the friend's time as a target and the finish says who won.
  Nothing more here until players use it.
- Measure real-phone frame rate (ask testers; in-game readout added 2026-11-20), tune quality presets.
  Capped-screen blur fixed 2026-12-13: on a phone in low-power mode the readout should show about
  30 fps and the resolution returning to its usual value within a few seconds.
- Swing feel: "nothing to swing from" hint on a missed press (done 2026-11-17, needs a look);
  anchor preview line and on-target reticle (done 2026-11-08); rope tension hum
  (done 2026-11-09, needs a listen); landing crouch/roll (done 2026-11-10, needs a look).

## Later (only if players ask for it)

- Achievements, cosmetics (scarves/colours), more cities.
- Leaderboards (needs a backend or platform SDK — owner decision).

## Not doing

- Exploitative monetisation, energy timers, loot boxes, misleading ads.
