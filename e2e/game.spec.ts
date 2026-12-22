import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { encodeChallenge } from '../src/challenge';
import { dailyRoute } from '../src/race';

// Signalling goes through the local relay started by playwright.config.ts.
const RELAY = 'ws://localhost:7447';
const url = (room: string) => `/?room=${room}&relay=${encodeURIComponent(RELAY)}`;

interface PlayerState { x: number; y: number; z: number; anim: number; roped: boolean; grounded: boolean; swings: number }
interface PeerState { id: string; name: string; seen: boolean; x: number; y: number; z: number }
type Debug = { ready: boolean; room: string; cam: { yaw: number; pitch: number }; player: PlayerState; peers: PeerState[]; race: { state: string; time: number; next: number; route: string | null; stops: [number, number][]; target: { route: string; who: string; t: number } | null }; ghost: { loaded: boolean; time: number | null; visible: boolean; rope: boolean; x: number; z: number }; aimLine: { visible: boolean; aim: boolean }; reticleAt: { x: number; y: number } | null; ropeHum: { gain: number; freq: number }; landings: { count: number; kind: string }; missHints: number; remoteCloses: number; net: { id: string; status: string; peers: string[]; log: string[] }; roomResults: string[]; dropPeers(): void; teleport(x: number, y: number, z: number): void; pause(on: boolean): void; advance(dt: number): void };
declare global {
  interface Window { __citywalk: Debug }
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__citywalk?.ready === true, undefined, { timeout: 30_000 });
}
const player = (page: Page) => page.evaluate(() => window.__citywalk.player);

/** A real touch drag, dispatched through the browser's input pipeline. */
/**
 * Dismiss an overlay that may also close by itself (the tutorial times out after ~12 s, the
 * next-up card after a few seconds). A plain isVisible() check followed by tap() can race that
 * timer: the overlay hides in between and tap() waits for the test limit (CI 2026-11-17).
 * Taps if it is there, tolerates it vanishing, then requires it gone.
 */
/**
 * Teleport onto a race stop and wait until the game has counted it. A fixed pause was not enough:
 * on a slow CI machine a frame can take longer than the pause, the next teleport moves the player
 * away first, and the stop is never counted (run 46821330072).
 */
async function arrive(page: Page, x: number, z: number): Promise<void> {
  const before = (await page.evaluate(() => window.__citywalk.race)).next;
  await page.evaluate(([x, z]) => window.__citywalk.teleport(x, 0.5, z), [x, z]);
  await expect
    .poll(async () => {
      const r = await page.evaluate(() => window.__citywalk.race);
      return r.next > before || r.state === 'finished';
    }, { timeout: 10_000, intervals: [50, 100, 200] })
    .toBe(true);
}

async function dismissIfShown(page: Page, overlay: string, button: string): Promise<void> {
  if (await page.locator(overlay).isVisible()) await page.locator(button).tap({ timeout: 3000 }).catch(() => {});
  await expect(page.locator(overlay)).toBeHidden();
}

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number, id = 1): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x: x!, y: y!, id }],
  });
}
async function pushStick(page: Page, cdp: CDPSession, dx: number, dy: number, ms: number): Promise<void> {
  const x0 = 90;
  const y0 = 690;
  await touch(cdp, 'touchStart', x0, y0);
  for (let i = 1; i <= 6; i++) await touch(cdp, 'touchMove', x0 + (dx * i) / 6, y0 + (dy * i) / 6);
  await page.waitForTimeout(ms);
  await touch(cdp, 'touchEnd');
}

test.beforeAll(() => mkdirSync('screenshots', { recursive: true }));

test('mobile: loads straight into the game, renders, and the joystick moves the player', async ({ page }) => {
  const errors = trackErrors(page);
  const t0 = Date.now();
  await page.goto('/?relay=' + encodeURIComponent(RELAY));
  await ready(page);
  const loadMs = Date.now() - t0;

  // No menu: a room was auto-created and written into the address bar.
  expect(new URL(page.url()).searchParams.get('room')).toMatch(/^[a-z0-9]{6}$/);
  await expect(page.locator('#loading')).toHaveClass(/gone/);
  await expect(page.locator('#share')).toBeVisible();
  await expect(page.locator('#btn-swing')).toBeVisible();
  await expect(page.locator('#btn-jump')).toBeVisible();
  await expect(page.locator('#tutorial')).toBeVisible(); // first-load tutorial

  // The canvas actually drew a scene (not a blank frame).
  const canvas = page.locator('canvas#game');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  expect(box.width).toBe(390);
  expect(box.height).toBe(844);
  await page.waitForTimeout(600);
  const colours = await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('canvas#game')!;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const img = await createImageBitmap(c);
    const off = new OffscreenCanvas(48, 104);
    const g = off.getContext('2d')!;
    g.drawImage(img, 0, 0, 48, 104);
    const d = g.getImageData(0, 0, 48, 104).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
    return seen.size;
  });
  expect(colours).toBeGreaterThan(25);

  // Joystick: push up hard on the left half and the player runs.
  const cdp = await page.context().newCDPSession(page);
  const before = await player(page);
  await pushStick(page, cdp, 0, -70, 2500);
  const after = await player(page);
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  expect(moved).toBeGreaterThan(3);

  // Jump button
  await page.locator('#btn-jump').tap();
  await expect.poll(async () => (await player(page)).grounded, { timeout: 2000 }).toBe(false);

  await page.screenshot({ path: 'screenshots/mobile-390x844.png' });
  console.log(`load-to-playable: ${loadMs} ms, joystick moved player ${moved.toFixed(1)} m`);
  expect(errors).toEqual([]);
});

test('mobile: holding Swing attaches a rope and releasing lets go', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('swingtest'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  // before grabbing: a dotted preview line points at the anchor Swing would take
  await expect.poll(async () => page.evaluate(() => window.__citywalk.aimLine), { timeout: 5000 }).toEqual({ visible: true, aim: true });
  // ...and the reticle sits on that anchor, not somewhere else on screen
  const at = (await page.evaluate(() => window.__citywalk.reticleAt))!;
  expect(at).not.toBeNull();
  const rb = (await page.locator('#reticle').boundingBox())!;
  expect(Math.abs(rb.x + rb.width / 2 - at.x)).toBeLessThan(6);
  expect(Math.abs(rb.y + rb.height / 2 - at.y)).toBeLessThan(6);
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('#btn-swing').boundingBox())!;
  const bx = box.x + box.width / 2;
  const by = box.y + box.height / 2;

  await touch(cdp, 'touchStart', bx, by, 2);
  await expect.poll(async () => (await player(page)).roped, { timeout: 5000 }).toBe(true);
  expect((await page.evaluate(() => window.__citywalk.aimLine)).visible).toBe(false); // the real rope replaces it
  await page.waitForTimeout(700);
  const mid = await player(page);
  expect(mid.y).toBeGreaterThan(0.5); // lifted off the ground by the rope
  // the rope hums while it pulls, and falls silent once you let go
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.ropeHum)).gain, { timeout: 3000 }).toBeGreaterThan(0);
  await page.screenshot({ path: 'screenshots/mobile-swing.png' });
  await touch(cdp, 'touchEnd');
  await expect.poll(async () => (await player(page)).roped, { timeout: 2000 }).toBe(false);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.ropeHum)).gain, { timeout: 1000 }).toBe(0);
  // a hard drop ends in a landing pose (crouch standing still), then the body stands up again
  await expect.poll(async () => (await player(page)).grounded, { timeout: 8000 }).toBe(true);
  const before = (await page.evaluate(() => window.__citywalk.landings)).count;
  const at2 = await player(page);
  await page.evaluate(([x, y, z]) => window.__citywalk.teleport(x, y + 15, z), [at2.x, at2.y, at2.z]);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.landings)).count, { timeout: 5000 }).toBe(before + 1);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.landings)).kind, { timeout: 2000 }).toBe('none');
  // in the middle of a park there is nothing to grab: pressing Swing says why, once
  await page.evaluate(() => window.__citywalk.teleport(-655, 2, 88));
  await expect.poll(async () => (await player(page)).grounded, { timeout: 5000 }).toBe(true);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.aimLine)).aim, { timeout: 3000 }).toBe(false);
  expect(await page.evaluate(() => window.__citywalk.missHints)).toBe(0);
  await touch(cdp, 'touchStart', bx, by, 3);
  await page.waitForTimeout(150);
  await touch(cdp, 'touchEnd');
  await expect(page.locator('#toast')).toHaveText(/Nothing to swing from here/, { timeout: 2000 });
  await expect(page.locator('#toast')).toHaveClass(/on/);
  expect((await player(page)).roped).toBe(false);
  expect(await page.evaluate(() => window.__citywalk.missHints)).toBe(1);
  // a second miss straight after only flashes the button: no repeat nagging
  await touch(cdp, 'touchStart', bx, by, 4);
  await page.waitForTimeout(150);
  await touch(cdp, 'touchEnd');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__citywalk.missHints)).toBe(1);
  expect(errors).toEqual([]);
});

test('multiplayer: two browsers on the same room link see each other move', async ({ browser }) => {
  test.setTimeout(150_000); // joins, a drop and re-join, then two races; ran 66 s on 2026-11-14
  const room = 'e2e' + Math.random().toString(36).slice(2, 8);
  // Two fully separate browser contexts = two different people's phones.
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173' };
  const ctxA = await browser.newContext(phone);
  const ctxB = await browser.newContext(phone);
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errA = trackErrors(a);
  const errB = trackErrors(b);

  await a.goto(url(room));
  await ready(a);
  await b.goto(url(room));
  await ready(b);

  const peersOf = (p: Page) => p.evaluate(() => window.__citywalk.peers);
  await expect.poll(async () => (await peersOf(a)).filter((p) => p.seen).length, { timeout: 45_000 }).toBe(1);
  await expect.poll(async () => (await peersOf(b)).filter((p) => p.seen).length, { timeout: 45_000 }).toBe(1);
  await expect(a.locator('#pcount')).toHaveText('2');
  await expect(b.locator('#pcount')).toHaveText('2');

  // What each sees of the other matches where the other really is.
  const near = async (viewer: Page, actor: Page) => {
    const seen = (await peersOf(viewer))[0];
    const real = await player(actor);
    return Math.hypot(seen.x - real.x, seen.z - real.z);
  };
  await expect.poll(() => near(a, b), { timeout: 5000 }).toBeLessThan(1.5);
  await expect.poll(() => near(b, a), { timeout: 5000 }).toBeLessThan(1.5);

  // A moves; B watches A's avatar move.
  const seenAOnB0 = (await peersOf(b))[0];
  const cdpA = await a.context().newCDPSession(a);
  await pushStick(a, cdpA, 0, -70, 2500);
  await expect
    .poll(async () => {
      const s = (await peersOf(b))[0];
      return Math.hypot(s.x - seenAOnB0.x, s.z - seenAOnB0.z);
    }, { timeout: 5000 })
    .toBeGreaterThan(3);
  await expect.poll(() => near(b, a), { timeout: 5000 }).toBeLessThan(1.5);

  // B moves; A watches B's avatar move.
  const seenBOnA0 = (await peersOf(a))[0];
  const cdpB = await b.context().newCDPSession(b);
  await pushStick(b, cdpB, 0, -70, 1200); // follows A across the bridge, so A is in B's view
  await expect
    .poll(async () => {
      const s = (await peersOf(a))[0];
      return Math.hypot(s.x - seenBOnA0.x, s.z - seenBOnA0.z);
    }, { timeout: 5000 })
    .toBeGreaterThan(3);
  await expect.poll(() => near(a, b), { timeout: 5000 }).toBeLessThan(1.5);

  await a.screenshot({ path: 'screenshots/multiplayer-a.png' });
  await b.screenshot({ path: 'screenshots/multiplayer-b.png' });

  // A's connection drops without a goodbye (a crashed tab, or a stuck handshake being reset).
  // B treats it as A leaving, not as an error, and the two find each other again.
  const closesB = await b.evaluate(() => window.__citywalk.remoteCloses);
  const droppedAt = Date.now();
  await a.evaluate(() => window.__citywalk.dropPeers());
  await expect.poll(async () => (await peersOf(b)).length, { timeout: 10_000 }).toBe(0);
  expect(await b.evaluate(() => window.__citywalk.remoteCloses)).toBeGreaterThan(closesB);
  try {
    await expect.poll(async () => (await peersOf(a)).filter((p) => p.seen).length, { timeout: 45_000 }).toBe(1);
    await expect.poll(async () => (await peersOf(b)).filter((p) => p.seen).length, { timeout: 45_000 }).toBe(1);
  } catch (e) {
    // Known flaky step (RELEASE.md): record what each side holds, to tell a one-sided join from none.
    const ids = async (p: Page) => ({ net: await p.evaluate(() => window.__citywalk.net), shown: await peersOf(p) });
    console.log('re-join failed; A:', JSON.stringify(await ids(a)), 'B:', JSON.stringify(await ids(b)));
    throw e;
  }
  console.log(`re-joined ${((Date.now() - droppedAt) / 1000).toFixed(1)} s after the abrupt drop`);
  if (Date.now() - droppedAt > 15_000) {
    // Slow path (normally ~5 s): keep both sides' event logs for diagnosis.
    for (const [n, p] of [['A', a], ['B', b]] as const) console.log(`slow re-join log ${n}:`, JSON.stringify((await p.evaluate(() => window.__citywalk.net)).log));
  }

  // A races; when A finishes, B is told A's time.
  await dismissIfShown(a, '#tutorial', '#tut-skip');
  // B is idle (no tutorial, no other offer up), so B will be offered A's route
  await dismissIfShown(b, '#tutorial', '#tut-skip');
  await dismissIfShown(b, '#next-up', '#next-no');
  await a.locator('#race-btn').tap();
  await a.locator('#routes button', { hasText: 'Westminster Dash' }).tap();
  await expect.poll(async () => (await a.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  for (const [x, z] of (await a.evaluate(() => window.__citywalk.race)).stops) {
    await arrive(a, x, z);
  }
  await expect(a.locator('#race-done')).toBeVisible();
  await expect.poll(async () => (await b.evaluate(() => window.__citywalk.roomResults)).length, { timeout: 5000 }).toBe(1);
  expect((await b.evaluate(() => window.__citywalk.roomResults))[0]).toMatch(/ finished Westminster Dash in \d+:\d\d\.\d$/);
  await expect(b.locator('#toast')).toContainText('finished Westminster Dash');
  // ...and offered the same route in one tap ("Race it"); A, who finished, gets no such offer
  await expect(b.locator('#next-up')).toBeVisible();
  await expect(b.locator('#next-kicker')).toContainText('Beat ');
  await expect(b.locator('#next-route')).toContainText(/Westminster Dash · \d+:\d\d\.\d/);
  await b.screenshot({ path: 'screenshots/multiplayer-result-b.png' });
  expect(await a.evaluate(() => window.__citywalk.roomResults)).toEqual([]); // your own finish is not echoed back
  await expect(a.locator('#next-up')).toBeHidden();
  await b.locator('#next-go').tap();
  await expect(b.locator('#next-up')).toBeHidden();
  await expect.poll(async () => (await b.evaluate(() => window.__citywalk.race)).route, { timeout: 5000 }).toBe('westminster');
  expect(['countdown', 'running']).toContain((await b.evaluate(() => window.__citywalk.race)).state);
  // B races A's time: the HUD names A's time, and B's finish card says who won.
  // B's tab comes to the front first, as a player's would; a background tab's frames are throttled.
  await b.bringToFront();
  await expect(b.locator('#race-target')).toBeVisible();
  await expect(b.locator('#race-target')).toHaveText(/^Beat .+ · \d+:\d\d\.\d$/);
  await expect(b.locator('#race-medal')).toBeHidden(); // one goal at a time: the friend's time
  expect((await b.evaluate(() => window.__citywalk.race)).target?.route).toBe('westminster');
  await expect.poll(async () => (await b.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  for (const [x, z] of (await b.evaluate(() => window.__citywalk.race)).stops) {
    await arrive(b, x, z);
  }
  await expect(b.locator('#race-done')).toBeVisible();
  await expect(b.locator('#done-rival')).toBeVisible();
  await expect(b.locator('#done-rival')).toHaveText(/^(You beat .+ by \d+\.\d s|.+ was \d+\.\d s faster|Dead level with .+!)$/);
  await expect(b.locator('#race-target')).toBeHidden();
  // picking another race from the menu drops the target
  await b.locator('#done-routes').tap();
  await b.locator('#routes button').first().tap();
  await expect(b.locator('#race-target')).toBeHidden();
  expect((await b.evaluate(() => window.__citywalk.race)).target).toBeNull();

  expect(errA).toEqual([]);
  expect(errB).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test('race: pick a route, count down, take every checkpoint, finish and keep a personal best', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('racetest'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  await page.locator('#race-btn').tap();
  await expect(page.locator('#race-panel')).toBeVisible();
  // the tally above the list sums up medals held: none yet on a fresh device (daily + 3 fixed routes)
  await expect(page.locator('#medal-tally')).toHaveText('No medals yet · 4 routes to race');
  // every unraced route names its gold target, under the "New" label, inside the card
  const wmGoal = page.locator('#routes button', { hasText: 'Westminster Dash' }).locator('.goal');
  await expect(wmGoal).toHaveText(/^Gold \d+:\d\d\.\d$/);
  await expect(wmGoal).toHaveClass(/\bgold\b/);
  await expect(page.locator('#routes .goal')).toHaveCount(await page.locator('#routes button').count());
  for (const row of await page.locator('#routes button').all()) {
    const card = (await row.boundingBox())!;
    const pb = (await row.locator('.pb').boundingBox())!;
    const goal = (await row.locator('.goal').boundingBox())!;
    expect(goal.y).toBeGreaterThanOrEqual(pb.y + pb.height - 1); // below the time, not over it
    expect(goal.x + goal.width).toBeLessThanOrEqual(card.x + card.width);
    expect(goal.y + goal.height).toBeLessThanOrEqual(card.y + card.height);
  }
  await page.screenshot({ path: 'screenshots/route-list.png' });
  // the daily challenge is listed first; this test runs the fixed Westminster Dash
  await page.locator('#routes button', { hasText: 'Westminster Dash' }).tap();
  await expect(page.locator('#race-hud')).toBeVisible();
  await expect(page.locator('#countdown')).toBeVisible();
  // the medal chip names the gold target from the countdown on
  await expect(page.locator('#race-medal')).toBeVisible();
  await expect(page.locator('#race-medal')).toHaveText(/^Gold \d+:\d\d\.\d$/);
  await expect(page.locator('#race-medal')).toHaveClass('gold');
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const t0 = (await page.evaluate(() => window.__citywalk.race)).time;
  await page.waitForTimeout(800);
  expect((await page.evaluate(() => window.__citywalk.race)).time).toBeGreaterThan(t0);
  await expect(page.locator('#race-next')).toContainText('1/');
  await expect(page.locator('#race-gap')).toBeHidden(); // no ghost yet on a first run

  // the arrow beside the next stop points at it relative to the camera, from either side of it
  await expect(page.locator('#race-arrow')).toBeVisible();
  const arrowError = () =>
    page.evaluate(() => {
      const g = window.__citywalk;
      const [tx, tz] = g.race.stops[g.race.next];
      const shown = Number(/rotate\((-?[\d.]+)rad\)/.exec(document.getElementById('race-arrow')!.style.transform)?.[1]);
      const want = Math.atan2(tx - g.player.x, -(tz - g.player.z)) - Math.atan2(-Math.sin(g.cam.yaw), Math.cos(g.cam.yaw));
      return Math.abs(Math.atan2(Math.sin(shown - want), Math.cos(shown - want)));
    });
  await expect.poll(arrowError).toBeLessThan(0.1);
  for (const dx of [60, -60]) {
    await page.evaluate((x) => window.__citywalk.teleport(x, 0.5, 222), -311 + dx);
    await expect.poll(arrowError).toBeLessThan(0.1);
  }

  await expect(page.locator('#race-restart .key-hint')).toBeHidden(); // no key hint on touch
  // restart puts the clock back to a countdown
  await page.locator('#race-restart').tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state).toBe('countdown');
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');

  // arrive at each stop in turn (teleporting stands in for the journey)
  const route = ['bigben', 'abbey', 'palace', 'trafalgar'];
  const where: Record<string, [number, number]> = { bigben: [-311, 222], abbey: [-372, 270], palace: [-610, 208], trafalgar: [-380, 40] };
  for (const id of route) {
    await arrive(page, ...where[id]);
    // landmarks found mid-race keep their fact card back so it cannot cover the race clock
    await expect(page.locator('#card')).not.toHaveClass(/\bon\b/);
  }
  await expect(page.locator('#race-done')).toBeVisible();
  await expect(page.locator('#card')).not.toHaveClass(/\bon\b/); // nor the finish card
  await expect(page.locator('#done-kicker')).toContainText('new personal best');
  await expect(page.locator('#done-best')).toHaveText('Best time saved on this device.'); // first run: nothing to compare
  await expect(page.locator('#done-share')).toHaveText('Challenge a friend'); // fixed routes share a ghost too
  // a teleported run is far inside the gold target; a first medal on the route is a new one
  await expect(page.locator('#done-medal')).toHaveText('New gold medal!');
  await expect(page.locator('#race-medal')).toBeHidden(); // the HUD chip goes with the race HUD
  await expect(page.locator('#done-medal')).toHaveClass('gold new');
  await page.screenshot({ path: 'screenshots/race-finish.png' });
  const best = await page.evaluate(() => localStorage.getItem('citywalk.best.westminster'));
  expect(Number(best)).toBeGreaterThan(0);

  // the route list now shows that best time
  await page.locator('#done-routes').tap();
  await expect(page.locator('#card')).not.toHaveClass(/\bon\b/); // still held under the route list
  await expect(page.locator('#routes button', { hasText: 'Westminster Dash' }).locator('.pb')).toHaveText(/\d:\d\d\.\d/);
  await expect(page.locator('#routes button', { hasText: 'Westminster Dash' }).locator('.pb')).toHaveClass(/\bgold\b/);
  await expect(page.locator('#routes button', { hasText: 'City Sprint' }).locator('.pb')).not.toHaveClass(/medal/); // not raced yet
  await expect(page.locator('#routes button', { hasText: 'Westminster Dash' }).locator('.goal')).toHaveCount(0); // gold held: nothing to chase
  await expect(page.locator('#routes button', { hasText: 'City Sprint' }).locator('.goal')).toHaveText(/^Gold /);
  await expect(page.locator('#medal-tally')).toHaveText('Your medals: 🥇 1 · 🥈 0 · 🥉 0 · 1 of 4 routes');
  await page.screenshot({ path: 'screenshots/route-list-medals.png' });

  // a run that just misses gold says how much faster gold needed. Game time is stepped with the
  // game paused, so the run does not take 35 real seconds.
  await page.locator('#routes button', { hasText: 'Westminster Dash' }).tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const goldText = (await page.locator('#race-medal').textContent()) ?? '';
  const [, gm, gs] = goldText.match(/^Gold (\d+):(\d\d\.\d)$/) ?? [];
  const gold = Number(gm) * 60 + Number(gs);
  expect(gold).toBeGreaterThan(5);
  await page.evaluate((until) => {
    const cw = window.__citywalk;
    cw.pause(true);
    while (cw.race.time < until) cw.advance(0.1);
    cw.pause(false);
  }, gold + 1.5);
  for (const id of route) await arrive(page, ...where[id]);
  await expect(page.locator('#race-done')).toBeVisible();
  await expect(page.locator('#done-medal')).toHaveText(new RegExp(`^Silver medal · Gold: ${goldText.slice(5).replace('.', '\\.')} · \\d+\\.\\d s faster$`));
  await expect(page.locator('#done-medal')).toHaveClass('silver'); // gold is still held: not a new medal
  const gapS = Number((await page.locator('#done-medal').textContent())!.match(/(\d+\.\d) s faster/)![1]);
  expect(gapS).toBeGreaterThanOrEqual(1.5);
  expect(gapS).toBeLessThanOrEqual(10);
  {
    const card = (await page.locator('#race-done').boundingBox())!;
    const line = (await page.locator('#done-medal').boundingBox())!;
    expect(line.x).toBeGreaterThanOrEqual(card.x);
    expect(line.x + line.width).toBeLessThanOrEqual(card.x + card.width);
  }
  await page.screenshot({ path: 'screenshots/race-finish-near-miss.png' });
  await page.locator('#done-routes').tap();
  await expect(page.locator('#medal-tally')).toHaveText('Your medals: 🥇 1 · 🥈 0 · 🥉 0 · 1 of 4 routes'); // best medal kept

  // the best run was saved as a ghost; racing again replays it alongside you
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('citywalk.ghost.westminster') ?? 'null'));
  expect(saved?.frames.length).toBeGreaterThan(2);
  expect(saved?.splits).toHaveLength(4);
  await page.locator('#routes button', { hasText: 'Westminster Dash' }).tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.ghost)).visible).toBe(true);
  const g = await page.evaluate(() => window.__citywalk.ghost);
  expect(g.loaded).toBe(true);
  expect(Math.hypot(g.x - -311, g.z - 222)).toBeGreaterThan(1); // starts at the route start, not at Big Ben
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  // the HUD shows a live gap to the ghost between checkpoints
  await expect(page.locator('#race-gap')).toBeVisible();
  await expect(page.locator('#race-gap')).toHaveText(/^[+−]\d+\.\d s$/);
  // first checkpoint toast compares with the ghost's split
  await page.evaluate(() => window.__citywalk.teleport(-311, 0.5, 222));
  await expect(page.locator('#toast')).toContainText(/[+−]\d+\.\d s/);
  await page.screenshot({ path: 'screenshots/race-ghost.png' });
  await page.locator('#race-quit').tap();
  // back in free roam, the held card shows the latest find and counts the rest
  await expect(page.locator('#card')).toHaveClass(/\bon\b/);
  await expect(page.locator('#card-kicker')).toContainText(/more on that run/);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.ghost)).visible).toBe(false);
  await expect(page.locator('#race-gap')).toBeHidden();
  expect(errors).toEqual([]);
});

test('daily challenge: listed first, starts a 4-stop route for today', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('dailytest'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  await page.locator('#race-btn').tap();
  const first = page.locator('#routes li').first();
  await expect(first).toHaveClass(/daily/);
  await expect(first).toContainText('Today’s challenge');
  await expect(first).toContainText(/new route in (\d+h \d+m|\d+m|under 1m)/);
  await expect(first.locator('.pb')).toHaveText('New');
  await first.locator('button').tap();
  await expect(page.locator('#race-hud')).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const today = new Date().toISOString().slice(0, 10);
  expect((await page.evaluate(() => window.__citywalk.race)).route).toBe(`daily-${today}`);
  await expect(page.locator('#race-next')).toContainText('1/4');
  await page.locator('#race-quit').tap();
  await expect(page.locator('#daily-badge')).toBeVisible(); // no daily time yet
  await page.locator('#race-btn').tap();
  await page.screenshot({ path: 'screenshots/daily-challenge.png' });

  // finish today's route: a "Share today's time" button appears and shares plain text
  await page.locator('#routes li').first().locator('button').tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const stops = (await page.evaluate(() => window.__citywalk.race)).stops;
  for (const [x, z] of stops) {
    await arrive(page, x, z);
    // landmarks found mid-race keep their fact card back so it cannot cover the race clock
    await expect(page.locator('#card')).not.toHaveClass(/\bon\b/);
  }
  await expect(page.locator('#race-done')).toBeVisible();
  await expect(page.locator('#card')).not.toHaveClass(/\bon\b/); // nor the finish card
  await expect(page.locator('#done-share')).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __shared: string[] };
    w.__shared = [];
    const capture = async (d: { text?: string }) => void w.__shared.push(d.text ?? '');
    Object.defineProperty(navigator, 'share', { value: capture, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t: string) => capture({ text: t }) }, configurable: true });
  });
  await page.locator('#done-share').tap();
  const shared = await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0]).toMatch(/CityWalk Daily · \d+ \w+: I raced it in \d:\d\d\.\d/);
  expect(shared[0]).toContain('?room=');
  // the shared text names the same medal the finish card shows (or none when the card has none)
  const tier = (await page.locator('#done-medal').getAttribute('class'))?.split(' ')[0] ?? '';
  if (tier) expect(shared[0]).toContain(`${tier[0].toUpperCase()}${tier.slice(1)} medal)`);
  else expect(shared[0]).not.toContain('medal');
  await page.screenshot({ path: 'screenshots/daily-share.png' });
  await page.locator('#done-close').tap();
  await expect(page.locator('#daily-badge')).toBeHidden(); // today's time is set

  // a second run says how it compares with the first: faster by, or off by, so many seconds
  await page.locator('#race-btn').tap();
  await page.locator('#routes li').first().locator('button').tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  for (const [x, z] of stops) {
    await arrive(page, x, z);
  }
  await expect(page.locator('#race-done')).toBeVisible();
  await expect(page.locator('#done-best')).toHaveText(
    /^((\d+\.\d|under 0\.1) s faster than your old best \(\d:\d\d\.\d\)\.|Your best: \d:\d\d\.\d · ((\d+\.\d|under 0\.1) s off|matched it exactly))$/,
  );
  await page.screenshot({ path: 'screenshots/race-finish-repeat.png' });
  expect(errors).toEqual([]);
});

test('first run: after the tutorial, one tap starts today\'s daily race; not offered again', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('firstruntest'));
  await ready(page);
  await expect(page.locator('#next-up')).toBeHidden(); // not during the tutorial
  await page.locator('#tut-skip').tap();
  await expect(page.locator('#next-up')).toBeVisible();
  await expect(page.locator('#next-route')).not.toBeEmpty();
  await page.screenshot({ path: 'screenshots/first-run-next-up.png' });
  await page.locator('#next-go').tap();
  await expect(page.locator('#next-up')).toBeHidden();
  await expect(page.locator('#race-hud')).toBeVisible();
  const today = new Date().toISOString().slice(0, 10);
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).route).toBe(`daily-${today}`);
  await page.locator('#race-quit').tap();

  // a returning player gets no tutorial and no nudge; replaying the tutorial does not nudge either
  await page.reload();
  await ready(page);
  await expect(page.locator('#tutorial')).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page.locator('#next-up')).toBeHidden();
  await page.locator('#progress').tap();
  await page.locator('#replay').tap();
  await page.locator('#tut-skip').tap();
  await page.waitForTimeout(300);
  await expect(page.locator('#next-up')).toBeHidden();

  // "Not now" dismisses it
  await page.evaluate(() => localStorage.removeItem('citywalk.tutorial'));
  await page.reload();
  await ready(page);
  await page.locator('#tut-skip').tap();
  await expect(page.locator('#next-up')).toBeVisible();
  await page.locator('#next-no').tap();
  await expect(page.locator('#next-up')).toBeHidden();
  expect((await page.evaluate(() => window.__citywalk.race)).state).toBe('idle');
  expect(errors).toEqual([]);
});

test('first race: a how-races-work hint shows once, clear of the HUD and the countdown', async ({ page, browser }) => {
  const errors = trackErrors(page);
  await page.goto(url('racehinttest'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  const hint = page.locator('#race-hint');
  await expect(hint).toBeHidden(); // not before a race
  await page.locator('#next-go').tap();
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('beacon');
  await expect(page.locator('#race-medal')).toBeVisible(); // measure with the medal chip's row in the HUD
  const box = (await hint.boundingBox())!;
  const hud = (await page.locator('#race-hud').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(hud.y + hud.height); // below Restart/Quit
  expect(box.y + box.height).toBeLessThan(844 / 2 - 60); // above the big countdown digit
  await page.screenshot({ path: 'screenshots/race-hint.png' });
  // it hides itself shortly after GO, and a restart does not bring it back
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 15_000 }).toBe('running');
  await expect(hint).toBeHidden({ timeout: 15_000 });
  await page.locator('#race-restart').tap();
  await page.waitForTimeout(300);
  await expect(hint).toBeHidden();
  await page.locator('#race-quit').tap();
  // nor does a later race on this device
  await page.reload();
  await ready(page);
  await page.locator('#race-btn').tap();
  await page.locator('#routes button', { hasText: 'Westminster Dash' }).tap();
  await expect(page.locator('#race-hud')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(hint).toBeHidden();
  expect(errors).toEqual([]);

  // Quit during the countdown takes the hint with it; on a short landscape phone it clears the HUD too
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const land = await ctx.newPage();
  await land.goto(url('racehintland'));
  await ready(land);
  await land.locator('#tut-skip').tap();
  await land.locator('#next-go').tap();
  const lh = land.locator('#race-hint');
  await expect(lh).toBeVisible();
  const lb = (await lh.boundingBox())!;
  const lhud = (await land.locator('#race-hud').boundingBox())!;
  expect(lb.y).toBeGreaterThanOrEqual(lhud.y + lhud.height);
  expect(lb.y + lb.height).toBeLessThanOrEqual(390);
  await land.screenshot({ path: 'screenshots/race-hint-landscape.png' });
  await land.locator('#race-quit').tap();
  await expect(lh).toBeHidden();
  await ctx.close();
});

test('challenge link: a finished daily shares a ghost a friend can race, old and broken links are safe', async ({ page, browser }) => {
  const errors = trackErrors(page);
  await page.goto(url('challengetest'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  await page.locator('#next-go').tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const stops = (await page.evaluate(() => window.__citywalk.race)).stops;
  for (const [x, z] of stops) {
    await page.waitForTimeout(500);
    await arrive(page, x, z);
  }
  await expect(page.locator('#done-share')).toHaveText('Challenge a friend');
  await expect(page.locator('#done-rival')).toBeHidden(); // nobody to compare with
  const myTime = (await page.evaluate(() => window.__citywalk.race)).time;
  await page.evaluate(() => {
    const w = window as unknown as { __shared: string[] };
    w.__shared = [];
    Object.defineProperty(navigator, 'share', { value: async (d: { text: string }) => void w.__shared.push(d.text), configurable: true });
  });
  await page.locator('#done-share').tap();
  const text = (await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared))[0];
  expect(text).toContain('Race my ghost');
  const link = text.slice(text.indexOf('http'));
  expect(link).toMatch(/\?room=challengetest#c=[\w-]+$/);
  expect(link.length).toBeLessThan(2000);
  await page.close(); // software rendering: one game at a time, so the friend's clock runs at speed

  // a new player opens it: tutorial first, then the offer, which waits for an answer
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const friend = await ctx.newPage();
  const friendErrors = trackErrors(friend);
  await friend.goto(link.replace('?room=challengetest', `?room=challengefriend&relay=${encodeURIComponent(RELAY)}`));
  await ready(friend);
  await expect(friend.locator('#next-up')).toBeHidden();
  await friend.locator('#tut-skip').tap();
  await expect(friend.locator('#next-up')).toBeVisible();
  await expect(friend.locator('#next-kicker')).toContainText('friend challenged you');
  await expect(friend.locator('#next-route')).toContainText('Daily');
  await expect(friend.locator('#next-route')).toContainText('beat');
  await expect(friend.locator('#compass')).toBeHidden(); // nothing peeking through the card
  await friend.screenshot({ path: 'screenshots/challenge-offer.png' });
  await friend.locator('#next-go').tap();
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const today = new Date().toISOString().slice(0, 10);
  expect((await friend.evaluate(() => window.__citywalk.race)).route).toBe(`daily-${today}`);
  const g = await friend.evaluate(() => window.__citywalk.ghost);
  expect(g.loaded).toBe(true);
  expect(g.time).toBeCloseTo(myTime, 1);
  expect(g.visible).toBe(true);
  expect(friend.url()).not.toContain('#c='); // accepted: a reload won't offer it again
  await friend.screenshot({ path: 'screenshots/challenge-race.png' });
  for (const [x, z] of stops) {
    await arrive(friend, x, z);
  }
  await expect(friend.locator('#done-rival')).toHaveText(/friend/);
  await friend.screenshot({ path: 'screenshots/challenge-result.png' });

  // "Race again" still races the friend; a returning player is offered at once
  await friend.locator('#done-again').tap();
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.ghost)).time).toBeCloseTo(myTime, 1);
  await friend.locator('#race-quit').tap();
  await friend.goto(link.replace('?room=challengetest', `?room=challengefriend2&relay=${encodeURIComponent(RELAY)}`));
  await ready(friend);
  await expect(friend.locator('#next-up')).toBeVisible();
  await friend.locator('#next-no').tap();
  await expect(friend.locator('#next-up')).toBeHidden();
  expect(friend.url()).not.toContain('#c=');
  expect((await friend.evaluate(() => window.__citywalk.race)).state).toBe('idle');

  // yesterday's link still works: it races that day's route and leaves today's own ghost alone
  const oldDay = '2026-10-01';
  const oldRoute = dailyRoute(oldDay);
  // the friend swung from 1 s to 4 s of this run, so their ghost's rope shows for that stretch
  const frames = Array.from({ length: 50 }, (_, i) => {
    const f = [oldRoute.start.x + i, 0.5, oldRoute.start.z, 0, 2, 5];
    return i >= 10 && i < 40 ? [...f, oldRoute.start.x + 25, 20, oldRoute.start.z] : f;
  });
  const oldCode = encodeChallenge(oldDay, { v: 1, dt: 0.1, time: 5, frames, splits: oldRoute.stops.map((_, i) => i + 1) })!;
  await friend.goto(`${url('challengeold')}#c=${oldCode}`);
  await ready(friend);
  await friend.locator('#next-go').tap();
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const old = await friend.evaluate(() => window.__citywalk.race);
  expect(old.route).toBe(`daily-${oldDay}`);
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.ghost)).rope, { timeout: 8000, intervals: [100] }).toBe(true);
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.ghost)).rope, { timeout: 8000, intervals: [100] }).toBe(false);
  for (const [x, z] of old.stops) {
    await arrive(friend, x, z);
  }
  await expect(friend.locator('#race-done')).toBeVisible();
  const ghostKeys = await friend.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('citywalk.ghost.')));
  expect(ghostKeys).toContain(`citywalk.ghost.daily-${today}`);

  // a broken link is ignored without an error
  await friend.goto(`${url('challengebroken')}#c=not_a_real_code`);
  await ready(friend);
  await friend.waitForTimeout(300);
  await expect(friend.locator('#next-up')).toBeHidden();
  await ctx.close();
  expect(errors).toEqual([]);
  expect(friendErrors).toEqual([]);
});

test('challenge link: a fixed route shares a ghost, the friend races it on that route', async ({ page, browser }) => {
  const errors = trackErrors(page);
  await page.goto(url('fixedchallenge'));
  await ready(page);
  await page.locator('#tut-skip').tap();
  await page.locator('#next-no').tap();
  await page.locator('#race-btn').tap();
  await page.locator('#routes button', { hasText: 'City Sprint' }).tap();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  for (const [x, z] of (await page.evaluate(() => window.__citywalk.race)).stops) {
    await page.waitForTimeout(500);
    await arrive(page, x, z);
  }
  await expect(page.locator('#done-share')).toHaveText('Challenge a friend');
  await page.evaluate(() => {
    const w = window as unknown as { __shared: string[] };
    w.__shared = [];
    Object.defineProperty(navigator, 'share', { value: async (d: { text: string }) => void w.__shared.push(d.text), configurable: true });
  });
  await page.locator('#done-share').tap();
  const text = (await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared))[0];
  expect(text).toContain('City Sprint');
  expect(text).toContain('Race my ghost');
  const link = text.slice(text.indexOf('http'));
  expect(link).toMatch(/#c=[\w-]+$/);
  await page.close(); // software rendering: one game at a time

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173' });
  const friend = await ctx.newPage();
  const friendErrors = trackErrors(friend);
  await friend.goto(link.replace('?room=fixedchallenge', `?room=fixedfriend&relay=${encodeURIComponent(RELAY)}`));
  await ready(friend);
  await friend.locator('#tut-skip').tap();
  await expect(friend.locator('#next-kicker')).toContainText('friend challenged you');
  await expect(friend.locator('#next-route')).toContainText('City Sprint');
  await expect(friend.locator('#next-route')).toContainText('beat');
  await friend.locator('#next-go').tap();
  await expect.poll(async () => (await friend.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  const r = await friend.evaluate(() => window.__citywalk.race);
  expect(r.route).toBe('city');
  expect((await friend.evaluate(() => window.__citywalk.ghost)).loaded).toBe(true);
  for (const [x, z] of r.stops) {
    await arrive(friend, x, z);
  }
  await expect(friend.locator('#race-done')).toBeVisible();
  await expect(friend.locator('#done-rival')).toHaveText(/friend/i);
  await ctx.close();
  expect(errors).toEqual([]);
  expect(friendErrors).toEqual([]);
});

test('desktop: no touch buttons, key hints shown, WASD and Space work', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, baseURL: 'http://localhost:4173' });
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  await page.goto(url('desktoptest'));
  await ready(page);
  await expect(page.locator('#btn-swing')).toBeHidden();
  await expect(page.locator('#btn-jump')).toBeHidden();
  await expect(page.locator('#keys')).toBeVisible();
  await page.locator('#tut-skip').click();
  // the daily-race card can be taken from the keyboard (the cursor may be locked for mouse-look)
  await expect(page.locator('#next-go')).toHaveText('Race it (Enter)');
  await page.screenshot({ path: 'screenshots/desktop-next-up.png' });
  await page.mouse.click(200, 400);
  await expect.poll(() => page.evaluate(() => !!document.pointerLockElement)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#next-up')).toBeHidden();
  await expect(page.locator('#race-hud')).toBeVisible();
  await page.evaluate(() => document.exitPointerLock());
  await page.locator('#race-quit').click();
  // back to the spawn point for the movement checks (a returning player gets no tutorial)
  await page.reload();
  await ready(page);
  const before = await player(page);
  // software rendering at 1280x720 is slow, so hold W until the player has run a few metres
  await page.keyboard.down('KeyW');
  await expect
    .poll(async () => {
      const now = await player(page);
      return Math.hypot(now.x - before.x, now.z - before.z);
    }, { timeout: 20_000 })
    .toBeGreaterThan(3);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await player(page)).grounded, { timeout: 2000 }).toBe(false);
  // hold E to swing
  await page.keyboard.down('KeyE');
  await expect.poll(async () => (await player(page)).roped, { timeout: 5000 }).toBe(true);
  await page.keyboard.up('KeyE');
  await page.screenshot({ path: 'screenshots/desktop-1280x720.png' });

  // R restarts a race from the keyboard: nothing in free roam, back to a countdown mid-race,
  // and "Race again" from the finish card; the buttons show the key on desktop only
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  expect((await page.evaluate(() => window.__citywalk.race)).state).toBe('idle');
  await page.locator('#race-btn').click();
  await page.locator('#routes button', { hasText: 'Westminster Dash' }).click();
  await expect(page.locator('#race-restart')).toHaveText('Restart (R)');
  await expect(page.locator('#race-restart .key-hint')).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  await page.keyboard.press('KeyR');
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state).toBe('countdown');
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state, { timeout: 10_000 }).toBe('running');
  // clicking the game locks the cursor for mouse-look; the finish card must give it back
  const locked = () => page.evaluate(() => !!document.pointerLockElement);
  await page.mouse.click(200, 400);
  await expect.poll(locked).toBe(true);
  for (const [x, z] of [[-311, 222], [-372, 270], [-610, 208], [-380, 40]]) {
    await arrive(page, x, z);
    // landmarks found mid-race keep their fact card back so it cannot cover the race clock
    await expect(page.locator('#card')).not.toHaveClass(/\bon\b/);
  }
  await expect(page.locator('#race-done')).toBeVisible();
  await expect(page.locator('#card')).not.toHaveClass(/\bon\b/); // nor the finish card
  await expect(page.locator('#done-again')).toHaveText('Race again (R)');
  await expect.poll(locked).toBe(false);
  // a fresh device has routes it never raced: the finish card offers one, inside the card
  await expect(page.locator('#done-next')).toBeVisible();
  await expect(page.locator('#done-next')).toHaveText(/^Try next: .+/);
  const nb = await page.locator('#done-next').boundingBox();
  const sb = await page.locator('#race-done .sheet').boundingBox();
  expect(nb!.x).toBeGreaterThanOrEqual(sb!.x);
  expect(nb!.x + nb!.width).toBeLessThanOrEqual(sb!.x + sb!.width);
  await page.keyboard.press('KeyR');
  await expect(page.locator('#race-done')).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state).toBe('countdown');
  // Q leaves the race from the keyboard (the Quit button needs the mouse, which mouse-look holds)
  await expect(page.locator('#race-quit')).toHaveText('Quit (Q)');
  await page.keyboard.press('KeyQ');
  await expect.poll(async () => (await page.evaluate(() => window.__citywalk.race)).state).toBe('idle');
  await expect(page.locator('#race-actions')).toBeHidden();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('settings: camera speed, inverted look, sound and frame rate are kept after a reload and change the camera', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(url('settingstest'));
  await ready(page);
  await dismissIfShown(page, '#tutorial', '#tut-skip');
  const cdp = await page.context().newCDPSession(page);
  /** pitch change from a 30 px downward look-drag on the right half of the screen */
  const dragPitch = async (): Promise<number> => {
    const before = (await page.evaluate(() => window.__citywalk.cam)).pitch;
    await touch(cdp, 'touchStart', 300, 400, 3);
    for (let i = 1; i <= 5; i++) await touch(cdp, 'touchMove', 300, 400 + i * 6, 3);
    await touch(cdp, 'touchEnd');
    await page.waitForTimeout(200);
    return (await page.evaluate(() => window.__citywalk.cam)).pitch - before;
  };
  const normal = await dragPitch();
  expect(Math.abs(normal)).toBeGreaterThan(0.05);

  await page.locator('#progress').tap();
  await expect(page.locator('#cam-speed')).toHaveText('Camera: Normal');
  await expect(page.locator('#invert-y')).toHaveText('Look up/down: normal');
  await page.locator('#cam-speed').tap();
  await expect(page.locator('#cam-speed')).toHaveText('Camera: Fast');
  await page.locator('#invert-y').tap();
  await expect(page.locator('#invert-y')).toHaveText('Look up/down: inverted');
  await page.locator('#mute').tap();
  await expect(page.locator('#mute')).toHaveText('Sound: off');
  await expect(page.locator('#fps-meter')).toBeHidden();
  await expect(page.locator('#show-fps')).toHaveText('Frame rate: hidden');
  await page.locator('#show-fps').tap();
  await expect(page.locator('#show-fps')).toHaveText('Frame rate: shown');
  await page.locator('#close').tap();
  // the readout fills in with a real measurement within a few seconds
  await expect(page.locator('#fps-meter')).toBeVisible();
  await expect(page.locator('#fps-meter')).toHaveText(/^\d+ fps · \d\.\d\dx$/, { timeout: 8000 });
  await page.screenshot({ path: 'screenshots/fps-meter-390x844.png' });

  // same drag now moves the other way, and further
  const inverted = await dragPitch();
  expect(Math.sign(inverted)).toBe(-Math.sign(normal));
  expect(Math.abs(inverted)).toBeGreaterThan(Math.abs(normal) * 1.2);

  await page.reload();
  await ready(page);
  await dismissIfShown(page, '#tutorial', '#tut-skip');
  await page.locator('#progress').tap();
  await expect(page.locator('#cam-speed')).toHaveText('Camera: Fast');
  await expect(page.locator('#invert-y')).toHaveText('Look up/down: inverted');
  await expect(page.locator('#mute')).toHaveText('Sound: off');
  await expect(page.locator('#show-fps')).toHaveText('Frame rate: shown');
  await page.locator('#cam-speed').tap();
  await expect(page.locator('#cam-speed')).toHaveText('Camera: Slow');
  await page.screenshot({ path: 'screenshots/settings-390x844.png' });
  expect(errors).toEqual([]);
});

test('link preview: the public build carries share-card tags and serves the preview image', async ({ page, request }) => {
  await page.goto('/');
  const og = await page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]')].map((m) => [m.getAttribute('property') ?? m.getAttribute('name'), m.getAttribute('content')])),
  );
  expect(og['og:title']).toContain('CityWalk');
  expect(og['og:image']).toMatch(/^https:\/\/.+\/og-image\.jpg$/);
  expect(og['twitter:card']).toBe('summary_large_image');
  // The image the tag points at is part of this build, at the same path next to index.html.
  const img = await request.get('/og-image.jpg');
  expect(img.status()).toBe(200);
  expect(img.headers()['content-type']).toContain('image/jpeg');
  expect((await img.body()).length).toBeGreaterThan(20_000);
});

test('install: the public build serves a manifest and icons that load', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('manifest.webmanifest');
  const res = await request.get('/manifest.webmanifest');
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m.display).toBe('fullscreen');
  for (const icon of m.icons) {
    const r = await request.get('/' + icon.src);
    expect(r.ok(), icon.src).toBe(true);
    expect(r.headers()['content-type']).toContain('image/png');
  }
  expect((await request.get('/apple-touch-icon.png')).ok()).toBe(true);
});

test('short wide screens: journal Done and race list Close are on screen without scrolling', async ({ browser }) => {
  // a phone held sideways, and a small game-portal frame
  for (const viewport of [{ width: 667, height: 375 }, { width: 800, height: 450 }]) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173' });
    const page = await ctx.newPage();
    const errors = trackErrors(page);
    await page.goto('/?solo=1');
    await ready(page);
    await dismissIfShown(page, '#tutorial', '#tut-skip');
    await dismissIfShown(page, '#next-up', '#next-no');
    // in the viewport AND not scrolled out of its sheet
    const reachable = (id: string) =>
      page.locator(id).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 3));
      });
    await page.locator('#progress').tap();
    expect(await reachable('#close')).toBe(true);
    await page.locator('#close').tap();
    await page.locator('#race-btn').tap();
    expect(await reachable('#race-close')).toBe(true);
    await page.locator('#race-close').tap();
    await expect(page.locator('#race-panel')).toBeHidden();
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test('short wide screens: race controls stay off the middle of the screen', async ({ browser }) => {
  for (const viewport of [{ width: 667, height: 375 }, { width: 800, height: 450 }]) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173' });
    const page = await ctx.newPage();
    const errors = trackErrors(page);
    await page.goto('/?solo=1');
    await ready(page);
    await dismissIfShown(page, '#tutorial', '#tut-skip');
    await expect(page.locator('#next-up')).toBeVisible();
    await page.locator('#next-go').tap();
    await expect(page.locator('#race-hud')).toBeVisible();
    // measure with the Share button shown, as on the public build, to catch a clash with it
    await page.evaluate(() => document.body.classList.remove('solo'));
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    // timer to next-stop line stay in the upper part, clear of the character in the middle
    expect((await box('#race-next')).y + (await box('#race-next')).height).toBeLessThan(viewport.height * 0.45);
    const share = await box('#share');
    for (const sel of ['#race-restart', '#race-quit']) {
      const b = await box(sel);
      expect(b.x).toBeGreaterThan(viewport.width * 0.65); // top-right corner
      expect(b.y).toBeGreaterThanOrEqual(share.y + share.height);
      expect(b.y + b.height).toBeLessThan(viewport.height * 0.35);
    }
    await page.locator('#race-quit').tap();
    await expect(page.locator('#race-hud')).toBeHidden();
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test('small phones: Share stays on screen and the first-race hint leaves the character visible', async ({ browser }) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }, { width: 375, height: 667 }]) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173' });
    const page = await ctx.newPage();
    await page.goto(url(`smallphone${viewport.width}`));
    await ready(page);
    await page.locator('#tut-skip').tap();
    await page.locator('#next-go').tap();
    const hint = page.locator('#race-hint');
    await expect(hint).toBeVisible();
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const h = await box('#race-hint');
    expect(h.y).toBeGreaterThan(viewport.height * 0.6); // below the character, who stands mid-screen
    expect(h.y + h.height).toBeLessThanOrEqual((await box('#btn-swing')).y); // above the thumb buttons
    await page.screenshot({ path: `screenshots/small-phone-${viewport.width}.png` });
    // the widest the top bar gets: every landmark found, a two-digit room and a wide device font
    await page.addStyleTag({ content: 'body, button { font-family: "DejaVu Sans", Verdana, sans-serif !important; }' });
    await page.evaluate(() => {
      document.getElementById('count')!.textContent = '13/13';
      document.getElementById('pcount')!.textContent = '12';
    });
    const share = await box('#share');
    expect(share.x + share.width).toBeLessThanOrEqual(viewport.width - 8);
    await ctx.close();
  }
});

test('frame rate capped at 30: the picture stays sharp instead of dropping to the lowest resolution', async ({ page }) => {
  await page.goto('/?solo=1');
  await ready(page);
  const r = await page.evaluate(() => {
    const g = window.__citywalk as unknown as { pause(on: boolean): void; advance(dt: number): void; pixelRatio: number };
    g.pause(true); // step the game by hand, as a screen capped at 30 fps would
    const seen: number[] = [g.pixelRatio];
    for (let i = 0; i < 300; i++) {
      g.advance(1 / 30);
      seen.push(g.pixelRatio);
    }
    return { start: seen[0], lowest: Math.min(...seen), end: g.pixelRatio };
  });
  expect(r.lowest).toBeLessThan(r.start); // it did try a lower resolution
  expect(r.end).toBe(r.start); // and took it back when that bought nothing
});

test('desktop first visit: the tutorial waits for a first press and shows no touch hints', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 450 }, hasTouch: false, isMobile: false, baseURL: 'http://localhost:4173' });
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  await page.goto(url('tutorialwait'));
  await ready(page);
  const stepOne = page.locator('#tut-dots b').first();
  // step the game far past every step's time limit without pressing anything
  const run = (s: number) => page.evaluate((s) => {
    window.__citywalk.pause(true);
    for (let t = 0; t < s; t += 0.1) window.__citywalk.advance(0.1);
    window.__citywalk.pause(false);
  }, s);
  await run(20);
  await expect(page.locator('#tutorial')).toBeVisible();
  await expect(stepOne).toHaveClass('now');
  await expect(page.locator('#ghost-move')).toBeHidden();
  await expect(page.locator('#ghost-look')).toBeHidden();
  // one key press and the step timers run as before
  await page.keyboard.press('KeyW');
  await run(5);
  await expect(stepOne).toHaveClass('done');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('desktop: Esc and a click outside close the journal and the race list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 450 }, hasTouch: false, isMobile: false, baseURL: 'http://localhost:4173' });
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  await page.goto(url('escmenus'));
  await ready(page);
  await page.locator('#tut-skip').click();

  // M toggles sound, but not while a name is being typed
  await page.keyboard.press('KeyM');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('citywalk.settings') || '{}').muted)).toBe(true);
  await page.keyboard.press('KeyM');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('citywalk.settings') || '{}').muted)).toBe(false);

  await page.locator('#progress').click();
  await expect(page.locator('#close')).toHaveText('Done (Esc)');
  await expect(page.locator('#mute')).toHaveText('Sound: on');
  await page.locator('#name').fill('Esc Tester');
  await page.keyboard.press('KeyM'); // typed into the name box, not a toggle
  await expect(page.locator('#mute')).toHaveText('Sound: on');
  await page.locator('#name').fill('Esc Tester'); // Esc works from the name box and keeps the name
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).toBeHidden();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('citywalk.name'))).toBe('Esc Tester');

  await page.locator('#race-btn').click();
  await expect(page.locator('#race-close')).toHaveText('Close (Esc)');
  await page.screenshot({ path: 'screenshots/desktop-race-list.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#race-panel')).toBeHidden();

  await page.locator('#race-btn').click();
  await page.mouse.click(10, 225); // beside the sheet
  await expect(page.locator('#race-panel')).toBeHidden();
  expect(await page.evaluate(() => window.__citywalk.race.state)).toBe('idle');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('no WebGL: the splash explains the problem instead of hanging on "CityWalk"', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:4173' });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (/webgl/.test(type)) return null;
      return (real as (...a: unknown[]) => unknown).call(this, type, ...rest) as never;
    } as typeof real;
  });
  await page.goto(url('nowebgl'));
  await expect(page.locator('#loading-error')).toBeVisible();
  await expect(page.locator('#loading')).toContainText('CityWalk needs WebGL');
  await expect(page.locator('#loading')).not.toHaveClass(/gone/);
  await ctx.close();
});

test('reduced motion: decorative animations are switched off, and stay on otherwise', async ({ browser }) => {
  for (const reduce of [false, true]) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      baseURL: 'http://localhost:4173',
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    });
    const page = await ctx.newPage();
    await page.goto(url(`motion${reduce ? 1 : 0}`));
    const names = await page.evaluate(() => {
      const get = (sel: string, pseudo?: string) => getComputedStyle(document.querySelector(sel)!, pseudo).animationName;
      return { look: get('#ghost-look'), move: get('#ghost-move', '::after') };
    });
    if (reduce) expect(names).toEqual({ look: 'none', move: 'none' });
    else expect(names).toEqual({ look: 'sweep', move: 'nudge' });
    await ctx.close();
  }
});

test('desktop: clicking into the game keeps the daily-race card up past its normal 15 s', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, baseURL: 'http://localhost:4173' });
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  await page.goto(url('cardkeeptest'));
  await ready(page);
  await page.locator('#tut-skip').click();
  await expect(page.locator('#next-up')).toBeVisible();
  const shownAt = Date.now();
  await page.waitForTimeout(10_000); // 5 s left of the 15 s
  await page.mouse.click(200, 400);
  await expect.poll(() => page.evaluate(() => !!document.pointerLockElement)).toBe(true);
  // wait until well past the original 15 s deadline (the lock restarted the countdown)
  await page.waitForTimeout(Math.max(0, shownAt + 17_000 - Date.now()));
  await expect(page.locator('#next-up')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('#race-hud')).toBeVisible();
  await ctx.close();
  expect(errors).toEqual([]);
});
