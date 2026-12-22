import { showNoWebGL } from './nowebgl';
import * as THREE from 'three';
import { CONFIG } from './config';
import { Input } from './input';
import { Net, makeRoomCode, remoteCloseCount, sample, sanitizeRoom, type Peer, type Snap } from './net';
import { Avatar, Anim, PLAYER_COLORS } from './player/avatar';
import { Player } from './player/controller';
import { Sfx } from './audio';
import { ropeHum, ropeTension } from './ropesound';
import { UI, store } from './ui';
import { buildWorld } from './world/city';
import { LANDMARKS, SPAWN, type Landmark } from './world/data';
import { challengeFromHash, decodeChallenge, encodeChallenge, rivalLine, type Challenge } from './challenge';
import { GhostRecorder, decodeGhost, encodeGhost, ghostPose, liveDelta, splitDelta, type Ghost, type GhostPose } from './ghost';
import { lookScale } from './settings';
import { ROUTES, Race, bestLine, canQuickRestart, dailyRoute, formatTime, medalFor, medalLine, medalUpgrade, medalPace, medalTally, nextUnraced, medalTimes, raceShareText, roomResultText, routeById, routeGoal, screenBearing, targetResult, targetText, type Route } from './race';
import { WATER_Y, groundHeight } from './world/river';
import { parsePortal, portalRules } from './portal';
import { AimLine } from './render/aimline';
import { Resolution } from './render/resolution';
import { MissHint } from './player/misshint';

// We author colours as final display values, so skip three's colour management.
THREE.ColorManagement.enabled = false;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const params = new URLSearchParams(location.search);

// --- room: every visit lands in a room, and the URL always carries it ---------
const room = sanitizeRoom(params.get('room')) ?? makeRoomCode();
if (params.get('room') !== room) {
  params.set('room', room);
  try {
    history.replaceState(null, '', `${location.pathname}?${params.toString()}${location.hash}`);
  } catch {
    /* sandboxed frame: the Share button still carries the room */
  }
}
// Builds hosted elsewhere (e.g. inside an itch.io frame, where the page URL
// cannot carry ?room=) share the public GitHub Pages address instead.
const PORTAL = parsePortal(import.meta.env.VITE_PORTAL);
const RULES = portalRules(PORTAL);
document.body.classList.add(`portal-${PORTAL}`);
const SHARE_BASE: string | undefined = RULES.externalLinks ? import.meta.env.VITE_SHARE_BASE : undefined;
// Written against the raw build constant so a no-links build drops the URL code entirely
// (tools/check-portal-build.mjs verifies that). The button is hidden there anyway.
const shareUrl = (): string =>
  import.meta.env.VITE_PORTAL === 'crazygames' || !RULES.externalLinks
    ? ''
    : `${SHARE_BASE || location.origin + location.pathname}?room=${room}`;

// --- renderer -------------------------------------------------------------------
const dpr = window.devicePixelRatio || 1;
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 2, powerPreference: 'high-performance', stencil: false });
} catch (err) {
  showNoWebGL(document.getElementById('loading'));
  throw err;
}
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
const resolution = new Resolution(Math.min(dpr, CONFIG.perf.maxPixelRatio));
let pixelRatio = resolution.ratio;
renderer.setPixelRatio(pixelRatio);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CONFIG.camera.baseFov, 1, 0.3, 2600);

function baseFov(): number {
  // Portrait phones need a taller vertical FOV to keep a usable horizontal view.
  const aspect = camera.aspect;
  if (aspect >= 1.2) return CONFIG.camera.baseFov;
  const h = THREE.MathUtils.degToRad(aspect < 1 ? 56 : 70);
  return Math.min(92, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / aspect)));
}
function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = baseFov();
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);

// --- world, player, systems -------------------------------------------------------
const world = buildWorld();
scene.add(world.group);

const sfx = new Sfx();
let hum = { gain: 0, freq: 0 };
const ui = new UI(shareUrl);
// clicking into the game (mouse-look) shows the player is still deciding: the daily card stays a while longer
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) ui.keepNextUp();
});
const input = new Input(document.getElementById('touch')!);
input.onFirstGesture = () => sfx.start();
for (const ev of ['pointerup', 'touchend', 'click', 'keyup']) document.addEventListener(ev, () => sfx.resume(), { passive: true });
ui.onMute = (m) => (sfx.muted = m);
sfx.muted = ui.settings.muted;
document.addEventListener('visibilitychange', () => sfx.setHidden(document.hidden));

const tut = { moved: 0, looked: 0, jumped: 0, swung: 0 };
const jitter = () => (Math.random() - 0.5) * 3;
const spawn = { x: SPAWN.x + jitter(), y: 0, z: SPAWN.z + jitter() };
spawn.y = groundHeight(spawn.x, spawn.z);
const missHint = new MissHint();
const player = new Player(world, spawn, {
  onSplash: () => {
    sfx.splash();
    ui.toast('Splash! Back on the bank.');
  },
  onAttach: () => {
    sfx.attach();
    tut.swung++;
  },
  onRelease: () => sfx.release(),
  onJump: () => {
    sfx.jump();
    tut.jumped++;
  },
  onLand: () => sfx.land(),
  onMiss: () => {
    sfx.miss();
    document.getElementById('btn-swing')?.classList.add('miss');
    window.setTimeout(() => document.getElementById('btn-swing')?.classList.remove('miss'), 250);
    if (missHint.onMiss(performance.now() / 1000)) ui.toast(CONFIG.missHint.text, CONFIG.missHint.ms);
  },
});
player.yaw = SPAWN.yaw + Math.PI;

// --- landmark races ----------------------------------------------------------------
const bestKey = (id: string) => `citywalk.best.${id}`;
// ghost of your best run on each route: recorded during the race, saved with a new best
const ghostKey = (id: string) => `citywalk.ghost.${id}`;
const ghostRec = new GhostRecorder();
let ghost: Ghost | null = null;
let splits: number[] = [];
let raceMedals: ReturnType<typeof medalTimes> | null = null; // medal targets of the current race
let prevBest: number | null = null; // best time on the current route before this run (for "New medal!")
let gapClock = 0; // seconds until the HUD gap to the ghost refreshes
const ghostNow: GhostPose = { x: 0, y: 0, z: 0, yaw: 0, anim: 0, speed: 0, anchor: null };
function saveGhost(routeId: string, g: Ghost): void {
  // keep only today's daily ghost; an older day is only reachable through a friend's link
  if (routeId === dailyRoute().id) for (const k of store.keys('citywalk.ghost.daily-')) if (k !== ghostKey(routeId)) store.remove(k);
  store.set(ghostKey(routeId), encodeGhost(g));
}
const signed = (d: number) => `${d >= 0 ? '−' : '+'}${Math.abs(d).toFixed(1)} s`;
const race = new Race(
  {
    get: (id) => {
      const v = Number(store.get(bestKey(id)));
      return Number.isFinite(v) && v > 0 ? v : null;
    },
    set: (id, t) => store.set(bestKey(id), t.toFixed(2)),
  },
  {
    onCountdown: (n) => {
      ui.countdown(n);
      sfx.tick(n);
    },
    onCheckpoint: (i, stop, t) => {
      sfx.checkpoint();
      const total = race.route?.stops.length ?? 0;
      const d = splitDelta(t, ghost?.splits, i);
      splits.push(t);
      if (i < total - 1) ui.toast(`${stop.name}  ${formatTime(t)}${d === null ? '' : `  ${signed(d)}`}`);
    },
    onFinish: (t, _best, isNew) => {
      sfx.discover();
      input.releasePointer(); // the finish card's buttons need a cursor
      ui.raceHud(false);
      beacon.visible = false;
      const run = ghostRec.finish(t, splits);
      // friends in the same room see a toast with your time
      if (race.route) net.sendRaceResult(race.route.id, t);
      if (isNew && race.route && run) saveGhost(race.route.id, run);
      const name = race.route?.name ?? 'Race';
      const routeId = race.route?.id ?? '';
      const daily = routeId.startsWith('daily-');
      // the link is compiled out of no-external-links builds (shareUrl() is '' there)
      const url = shareUrl();
      const code = url && run ? encodeChallenge(daily ? routeId.slice('daily-'.length) : routeId, run) : null;
      // a daily can be shared as a bare time; a fixed route only as a ghost to race
      const won = race.route ? medalFor(race.route, t) : null;
      const share = daily || code ? raceShareText(name, formatTime(t), code ? `${url}#c=${code}` : url, !!code, won) : '';
      const vs =
        rival && rival.route.id === routeId
          ? rivalLine(t, rival.ghost.time)
          : roomTarget && roomTarget.route === routeId
            ? targetResult(roomTarget.who, t, roomTarget.t)
            : '';
      const medal = race.route ? medalLine(race.route, t, prevBest) : '';
      const tier = won ?? '';
      const upgraded = !!race.route && medalUpgrade(race.route, prevBest, t) !== null;
      // best() already holds this run, so the suggestion is always a route with no time yet
      nextSuggest = race.route ? nextUnraced([dailyRoute(), ...ROUTES], (id) => race.bestFor(id), race.route.id) : null;
      ui.raceFinished(name, formatTime(t), bestLine(t, prevBest), isNew, share, !!code, vs, medal, tier, upgraded, nextSuggest?.name ?? '');
      refreshDailyBadge();
    },
  },
);
let lastRoute: Route = ROUTES[0];
let nextSuggest: Route | null = null;
// a friend's time from your room you chose to race ("Race it"): kept across restarts of that route
let roomTarget: { route: string; who: string; t: number } | null = null;
// a friend's run from a challenge link: raced instead of your own best on its route, this visit
let rival: Challenge | null = null;
let ghostLabel = 'Your best';
const invite = RULES.externalLinks ? decodeChallenge(challengeFromHash(location.hash)) : null;
const clearInvite = () => {
  try {
    history.replaceState(null, '', `${location.pathname}${location.search}`); // a reload won't re-offer it
  } catch {
    /* sandboxed frame */
  }
};
const offerInvite = (c: Challenge) =>
  ui.showNextUp(`${c.route.name} · beat ${formatTime(c.ghost.time)}`, () => {
    clearInvite();
    rival = c;
    startRace(c.route);
  }, 'A friend challenged you', clearInvite);
const refreshDailyBadge = () => ui.setDailyBadge(race.bestFor(dailyRoute().id) === null);
refreshDailyBadge();
function placePlayer(x: number, z: number, yaw: number): void {
  player.teleport(x, Math.max(groundHeight(x, z), world.colliders.topAt(x, z)) + 0.05, z);
  player.yaw = yaw + Math.PI;
  camYaw = yaw;
  camPitch = 0.2;
  camTarget.set(player.pos.x, player.pos.y + CONFIG.camera.height, player.pos.z);
}
function startRace(route: Route, keepTarget = false): void {
  lastRoute = route;
  if (!keepTarget || roomTarget?.route !== route.id) roomTarget = null;
  ui.hideFinished();
  ui.hideRoutes();
  placePlayer(route.start.x, route.start.z, route.start.yaw);
  ghostRec.reset();
  splits = [];
  const vsFriend = rival?.route.id === route.id;
  ghost = vsFriend ? rival!.ghost : decodeGhost(store.get(ghostKey(route.id)));
  const label = vsFriend ? 'Friend' : 'Your best';
  if (label !== ghostLabel) ghostAvatar.setName((ghostLabel = label));
  prevBest = race.bestFor(route.id);
  race.start(route);
  raceMedals = medalTimes(route);
  ui.raceHud(true);
  ui.raceHint();
  ui.raceGap(null);
  ui.raceTarget(roomTarget ? targetText(roomTarget.who, roomTarget.t) : null);
  gapClock = 0;
  if (ui.tutorialActive) ui.endTutorial();
  ui.hideNextUp();
}
// first run: lead straight from the tutorial into today's daily, unless already racing or done it
ui.onFirstTutorialEnd = () => {
  if (invite) return offerInvite(invite);
  const daily = dailyRoute();
  if (race.active || race.bestFor(daily.id) !== null) return;
  ui.showNextUp(daily.name, () => startRace(dailyRoute()));
};
const openRaces = () => {
  refreshDailyBadge();
  // regenerated each time so a session left open past midnight UTC gets the new day's route
  const routes = [dailyRoute(), ...ROUTES];
  ui.showRoutes(routes, (id) => {
    const b = race.bestFor(id);
    return b === null ? null : formatTime(b);
  }, (id) => startRace(routes.find((r) => r.id === id) ?? ROUTES[0]), (id) => {
    const b = race.bestFor(id);
    const r = routes.find((q) => q.id === id);
    return b === null || !r ? null : medalFor(r, b);
  }, (id) => {
    const r = routes.find((q) => q.id === id);
    return r ? routeGoal(r, race.bestFor(id)) : null;
  }, medalTally(routes, (id) => race.bestFor(id)));
};
document.getElementById('race-btn')!.addEventListener('click', openRaces);
document.getElementById('race-close')!.addEventListener('click', () => ui.hideRoutes());
document.getElementById('race-restart')!.addEventListener('click', () => startRace(lastRoute, true));
function quitRace(): void {
  race.quit();
  ui.raceHud(false);
  ui.hideFinished();
  beacon.visible = false;
}
document.getElementById('race-quit')!.addEventListener('click', quitRace);
document.getElementById('done-again')!.addEventListener('click', () => startRace(lastRoute, true));
document.getElementById('done-next')!.addEventListener('click', () => nextSuggest && startRace(nextSuggest));
document.getElementById('done-routes')!.addEventListener('click', openRaces);
document.getElementById('done-close')!.addEventListener('click', () => {
  race.quit();
  ui.hideFinished();
});
ui.onRespawn = () => {
  race.quit();
  ui.raceHud(false);
  beacon.visible = false;
  placePlayer(SPAWN.x, SPAWN.z, SPAWN.yaw);
};
// a tall light over the next stop, visible from across the city
const beacon = new THREE.Group();
{
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const column = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 420, 20, 1, true), mat);
  column.position.y = 210;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.3;
  ring.name = 'ring';
  beacon.add(column, ring);
  beacon.visible = false;
  beacon.renderOrder = 4;
}

const ADJ = ['Brisk', 'Foggy', 'Jolly', 'Swift', 'Sunny', 'Lucky', 'Plucky', 'Dapper'];
const NOUN = ['Fox', 'Pigeon', 'Raven', 'Corgi', 'Swan', 'Badger', 'Robin', 'Otter'];
const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const cleanName = (s: string): string => s.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 14);
let myName = cleanName(store.get('citywalk.name') ?? '') || `${pick(ADJ)} ${pick(NOUN)}`;
ui.setNameField(myName);

const colorFor = (id: string): number => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PLAYER_COLORS[h % PLAYER_COLORS.length];
};

scene.add(beacon);

// --- multiplayer --------------------------------------------------------------------
interface Remote {
  peer: Peer;
  avatar: Avatar;
  snap: Snap;
  seen: boolean;
}
const remotes = new Map<string, Remote>();
const net = new Net({
  onJoin(peer) {
    const avatar = new Avatar(colorFor(peer.id));
    avatar.setName(peer.name);
    avatar.root.visible = false;
    scene.add(avatar.root, avatar.rope);
    remotes.set(peer.id, {
      peer,
      avatar,
      snap: { t: 0, x: 0, y: 0, z: 0, yaw: 0, anim: 0, speed: 0, roped: false, ax: 0, ay: 0, az: 0 },
      seen: false,
    });
    ui.setPlayers(remotes.size + 1);
    ui.toast('A friend joined your walk');
  },
  onLeave(id) {
    const r = remotes.get(id);
    if (!r) return;
    r.avatar.dispose();
    remotes.delete(id);
    ui.setPlayers(remotes.size + 1);
  },
  onName(peer) {
    remotes.get(peer.id)?.avatar.setName(peer.name);
  },
  onRaceResult(peer, r) {
    const route = routeById(r.route);
    if (!route) return;
    const text = roomResultText(peer.name, route.name, r.t);
    roomResults.push(text);
    ui.toast(text, CONFIG.net.roomResultToast * 1000);
    // offer the same route in one tap, but never interrupt a race, the tutorial or another offer
    if (race.active || ui.tutorialActive || ui.nextUpShowing) return;
    const who = peer.name;
    ui.showNextUp(`${route.name} · ${formatTime(r.t)}`, () => {
      roomTarget = { route: route.id, who, t: r.t };
      startRace(route, true);
    }, `Beat ${who}`, undefined, CONFIG.net.raceItCard);
  },
});
// friends' race results seen this visit (for tests)
const roomResults: string[] = [];
const avatar = new Avatar(colorFor(net.id));
scene.add(avatar.root, avatar.rope);
const ghostAvatar = new Avatar(0xcfe8ff);
ghostAvatar.setGhost(CONFIG.ghost.opacity);
ghostAvatar.setName('Your best');
ghostAvatar.root.visible = false;
scene.add(ghostAvatar.root, ghostAvatar.rope);
const aimLine = new AimLine(scene);
ui.onName = (name) => {
  const n = cleanName(name);
  if (!n || n === myName) return;
  myName = n;
  store.set('citywalk.name', n);
  net.setName(n);
};
// `?relay=wss://…` swaps the public signalling relays for your own (also used by the tests).
const relayParam = params.get('relay');
const relays = relayParam && /^wss?:\/\//.test(relayParam) ? [relayParam] : null;
// Solo: `?solo=1`, or a build made with VITE_SOLO=1 for hosts that block WebRTC.
// Portal builds without shareable room links are solo too.
const SOLO = params.get('solo') === '1' || import.meta.env.VITE_SOLO === '1' || !RULES.multiplayer;
if (SOLO) document.body.classList.add('solo');
else net.start(room, myName, relays);
window.addEventListener('pagehide', () => net.leave());

// --- camera rig --------------------------------------------------------------------
let camYaw = SPAWN.yaw;
let camPitch = 0.2;
let camDist = CONFIG.camera.distance;
const camTarget = new THREE.Vector3(player.pos.x, player.pos.y + CONFIG.camera.height, player.pos.z);
const camDir = new THREE.Vector3();

/** Dev/test override: a fixed camera, set through window.__citywalk.view(). */
let fixedView: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;

function updateCamera(dt: number, now: number): void {
  const C = CONFIG.camera;
  if (fixedView) {
    input.lookX = input.lookY = 0;
    camera.position.copy(fixedView.pos);
    camera.lookAt(fixedView.target);
    return;
  }
  const k = lookScale(ui.settings);
  camYaw -= input.lookX * C.lookSensitivity * k.x;
  camPitch += input.lookY * C.lookSensitivity * k.y;
  input.lookX = input.lookY = 0;
  camPitch = Math.min(C.maxPitch, Math.max(C.minPitch, camPitch));

  // One-thumb play: when you are not steering the camera it trails your travel.
  const sp = player.speed;
  if (now - input.lastLook > C.autoFollowDelay && sp > 2.5) {
    const want = Math.atan2(-player.vel.x, -player.vel.z);
    const d = Math.atan2(Math.sin(want - camYaw), Math.cos(want - camYaw));
    const away = Math.abs(d) < 2.3 ? 1 : 0.12; // do not whip round when running at the camera
    camYaw += d * Math.min(1, C.autoFollowRate * (player.rope ? 1.6 : 1) * away * dt);
  }

  const p = rp;
  const kxz = 1 - Math.exp(-16 * dt);
  const ky = 1 - Math.exp(-9 * dt);
  camTarget.x += (p.x - camTarget.x) * kxz;
  camTarget.z += (p.z - camTarget.z) * kxz;
  camTarget.y += (p.y + C.height - camTarget.y) * ky;

  const total = Math.hypot(player.vel.x, player.vel.y, player.vel.z);
  const wantDist = player.rope || total > 16 ? C.swingDistance : C.distance;
  const cp = Math.cos(camPitch);
  camDir.set(Math.sin(camYaw) * cp, Math.sin(camPitch), Math.cos(camYaw) * cp);
  // Pull the camera in front of anything that would hide the player.
  let clear = wantDist;
  const STEPS = 10;
  for (let i = 1; i <= STEPS; i++) {
    const t = (wantDist * i) / STEPS;
    const x = camTarget.x + camDir.x * t;
    const y = camTarget.y + camDir.y * t;
    const z = camTarget.z + camDir.z * t;
    if (world.colliders.blocked(x, y, z) || y < groundHeight(x, z) + 0.3) {
      clear = Math.max(1.4, t - wantDist / STEPS);
      break;
    }
  }
  camDist = clear < camDist ? clear : camDist + (clear - camDist) * (1 - Math.exp(-4 * dt));
  camera.position.copy(camTarget).addScaledVector(camDir, camDist);
  camera.position.y = Math.max(camera.position.y, WATER_Y + 0.6);
  camera.lookAt(camTarget);

  const fov = baseFov() + Math.min(1, total / 36) * C.speedFov;
  if (Math.abs(fov - camera.fov) > 0.05) {
    camera.fov += (fov - camera.fov) * (1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }
}

// --- landmarks / compass -------------------------------------------------------------
let compassTimer = 0;
const proj = new THREE.Vector3();
function updateLandmarks(dt: number): void {
  const p = player.pos;
  let nearest: Landmark | null = null;
  let nd = Infinity;
  // a fact card would cover the race clock or the finish card: hold it until the screen is free
  const hold = race.active || ui.panelOpen;
  for (const l of LANDMARKS) {
    const d = Math.hypot(p.x - l.x, p.z - l.z);
    if (d < l.r && ui.discover(l, hold) && !hold) sfx.discover();
    if (!ui.found.has(l.id) && d < nd) {
      nd = d;
      nearest = l;
    }
  }
  if (!hold && ui.releaseHeldCard()) sfx.discover();
  compassTimer -= dt;
  if (compassTimer <= 0) {
    compassTimer = 0.1;
    // while racing, the arrow in the race HUD points the way instead
    if (!race.active && nearest && !ui.tutorialActive) {
      // bearing relative to where the camera looks
      ui.setCompass(nearest, screenBearing(p.x, p.z, nearest.x, nearest.z, camYaw), nd);
    } else ui.setCompass(null, 0, 0);
  }
}

/** where the reticle should sit on screen (CSS px), for the tests */
let reticleAt: { x: number; y: number } | null = null;
function updateReticle(): void {
  reticleAt = null;
  const a = player.aim;
  if (!a || player.rope) return ui.setReticle(0, 0, false);
  proj.set(a.x, a.y, a.z).project(camera);
  if (proj.z > 1 || Math.abs(proj.x) > 1 || Math.abs(proj.y) > 1) return ui.setReticle(0, 0, false);
  reticleAt = { x: (proj.x * 0.5 + 0.5) * window.innerWidth, y: (-proj.y * 0.5 + 0.5) * window.innerHeight };
  ui.setReticle(reticleAt.x, reticleAt.y, true);
}

// --- main loop ------------------------------------------------------------------------
const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
let sendTimer = 0;
let frames = 0;
let fpsTime = 0;
let fps = 60;
let jumpLatch = false;
const move = { mx: 0, my: 0, jump: false, swing: false, camYaw: 0 };
const prev = { ...player.pos };
/** interpolated render position */
const rp = { ...player.pos };

// Capture mode (dev/marketing tooling): freeze the clock and step it by hand,
// optionally with an autopilot steering toward a list of landmarks.
let paused = false;
let simNow = 0;
let autopilot: { stops: Landmark[]; i: number } | null = null;

function frame(nowMs: number): void {
  requestAnimationFrame(frame);
  const realDt = Math.max(0, (nowMs - last) / 1000);
  const dt = Math.min(0.1, realDt);
  last = nowMs;
  if (paused) return;
  tick(dt, nowMs / 1000, realDt);
}

/** `realDt`: real seconds since the last frame, before the 0.1 s cap (the race countdown uses it). */
function tick(dt: number, now: number, realDt = dt): void {
  input.poll();
  if (autopilot) {
    const stop = autopilot.stops[autopilot.i];
    if (stop && Math.hypot(stop.x - player.pos.x, stop.z - player.pos.z) < stop.r) autopilot.i++;
    const target = autopilot.stops[Math.min(autopilot.i, autopilot.stops.length - 1)];
    const want = Math.atan2(-(target.x - player.pos.x), -(target.z - player.pos.z));
    camYaw += Math.atan2(Math.sin(want - camYaw), Math.cos(want - camYaw)) * Math.min(1, dt * 1.8);
    input.mx = 0;
    input.my = 1;
    input.swing = true;
    input.lastLook = now; // keep the trailing camera from fighting the autopilot
  }
  if (input.consumeRestart() && canQuickRestart(race.state, ui.menuOpen)) startRace(lastRoute, true);
  if (input.consumeQuit() && canQuickRestart(race.state, ui.menuOpen)) quitRace();
  if (input.consumeAccept() && !ui.panelOpen) ui.acceptNextUp();
  if (ui.panelOpen || race.state === 'countdown') {
    input.mx = input.my = 0;
    input.swing = false;
  }
  if (input.consumeJump()) jumpLatch = true;
  move.mx = input.mx;
  move.my = input.my;
  move.swing = input.swing;
  move.camYaw = camYaw;

  acc += dt;
  let steps = 0;
  const px = player.pos.x;
  const pz = player.pos.z;
  while (acc >= STEP && steps < 5) {
    move.jump = jumpLatch;
    jumpLatch = false;
    prev.x = player.pos.x;
    prev.y = player.pos.y;
    prev.z = player.pos.z;
    player.step(STEP, move);
    acc -= STEP;
    steps++;
  }
  if (acc > STEP) acc = 0;
  // Render between the last two physics steps so motion is smooth at any refresh rate.
  const alpha = acc / STEP;
  const jump2 = (player.pos.x - prev.x) ** 2 + (player.pos.y - prev.y) ** 2 + (player.pos.z - prev.z) ** 2;
  if (jump2 > 9) {
    prev.x = player.pos.x; // teleported (respawn): do not smear across the map
    prev.y = player.pos.y;
    prev.z = player.pos.z;
  }
  rp.x = prev.x + (player.pos.x - prev.x) * alpha;
  rp.y = prev.y + (player.pos.y - prev.y) * alpha;
  rp.z = prev.z + (player.pos.z - prev.z) * alpha;
  if (player.grounded) tut.moved += Math.hypot(player.pos.x - px, player.pos.z - pz);
  tut.looked = input.lookTotal;

  avatar.update(dt, rp.x, rp.y, rp.z, player.yaw, player.anim, player.speed, player.rope ? player.rope.visual : null);
  aimLine.update({ x: rp.x, y: rp.y + 1.75, z: rp.z }, player.aim, !!player.rope);
  updateCamera(dt, now);
  updateLandmarks(dt);
  race.update(dt, player.pos.x, player.pos.z, realDt);
  if (race.state === 'running') {
    ghostRec.record(race.time, { x: player.pos.x, y: player.pos.y, z: player.pos.z, yaw: player.yaw, anim: player.anim, speed: player.speed, anchor: player.rope ? player.rope.visual : null });
  }
  // the ghost runs alongside you, and steps aside a second after it finishes
  const showGhost = !!ghost && race.active && race.time <= ghost.time + 1;
  ghostAvatar.root.visible = showGhost;
  if (showGhost) {
    const g = ghostPose(ghost!, race.time, ghostNow);
    ghostAvatar.update(dt, g.x, g.y, g.z, g.yaw, g.anim as Anim, g.speed, g.anchor);
  } else ghostAvatar.rope.visible = false;
  if (race.active) {
    const stop = race.stop;
    if (stop) {
      beacon.visible = true;
      beacon.position.set(stop.x, 0, stop.z);
      const ring = beacon.getObjectByName('ring')!;
      ring.scale.setScalar(stop.r);
      const total = race.route!.stops.length;
      const d = Math.hypot(stop.x - player.pos.x, stop.z - player.pos.z);
      ui.raceTick(formatTime(race.time), `${race.next + 1}/${total} · ${stop.name} · ${Math.round(d / 5) * 5} m`);
      // every frame, so it turns smoothly with the camera
      ui.raceArrow(screenBearing(player.pos.x, player.pos.z, stop.x, stop.z, camYaw));
      if (roomTarget) ui.raceTargetPassed(race.time > roomTarget.t);
      // one goal at a time: the medal chip gives way to a friend's time you chose to race
      ui.raceMedal(!roomTarget && raceMedals ? medalPace(raceMedals, race.time) : null);
      // live gap to your best run, refreshed a few times a second so it reads steadily
      gapClock -= dt;
      if (gapClock <= 0) {
        gapClock = 1 / CONFIG.ghost.liveHz;
        const gap = ghost && race.state === 'running' ? liveDelta(ghost, race.next, player.pos.x, player.pos.z, race.time) : null;
        ui.raceGap(gap === null ? null : signed(gap), gap !== null && gap >= 0);
      }
    }
  }
  updateReticle();
  // the step timers wait for the first press, so a slow starter does not miss the tutorial
  if (input.engaged) ui.updateTutorial(dt, tut);
  sfx.setWind(Math.hypot(player.vel.x, player.vel.y, player.vel.z));
  hum = ropeHum(player.rope ? ropeTension(player.pos, player.vel, player.rope.anchor) : null);
  sfx.setRopeHum(hum.gain, hum.freq, CONFIG.ropeHum.smoothing);

  // remote players, rendered slightly in the past and interpolated
  const rt = now - CONFIG.net.interpDelay;
  for (const r of remotes.values()) {
    if (!sample(r.peer.snaps, rt, r.snap)) continue;
    const s = r.snap;
    if (!r.seen) {
      r.seen = true;
      r.avatar.root.visible = true;
    }
    r.avatar.update(dt, s.x, s.y, s.z, s.yaw, s.anim as Anim, s.speed, s.roped ? { x: s.ax, y: s.ay, z: s.az } : null);
  }
  sendTimer -= dt;
  if (sendTimer <= 0) {
    sendTimer += 1 / CONFIG.net.sendHz;
    if (sendTimer < 0) sendTimer = 0;
    net.send(player.pos.x, player.pos.y, player.pos.z, player.yaw, player.anim, player.speed, player.rope ? player.rope.visual : null);
  }

  world.update(now, camera);
  renderer.render(scene, camera);

  // dynamic resolution: trade pixels for frame rate on slower phones
  frames++;
  fpsTime += dt;
  if (fpsTime >= CONFIG.perf.sampleSeconds) {
    fps = frames / fpsTime;
    frames = 0;
    fpsTime = 0;
    const next = resolution.update(fps);
    if (next !== pixelRatio) renderer.setPixelRatio((pixelRatio = next));
    ui.showFrameRate(fps, pixelRatio);
  }
}

resize();
renderer.compile(scene, camera);
requestAnimationFrame((t) => {
  last = t;
  frame(t);
  document.getElementById('loading')!.classList.add('gone');
  ui.startTutorial();
  if (invite && !ui.tutorialActive) offerInvite(invite);
  debug.ready = true;
});

// Read-only state for the automated tests and for poking around in dev tools.
const debug = {
  ready: false,
  room,
  config: CONFIG,
  get player() {
    return { x: player.pos.x, y: player.pos.y, z: player.pos.z, anim: player.anim, roped: !!player.rope, grounded: player.grounded, swings: player.swings };
  },
  /** the dotted preview line to the anchor Swing would grab */
  get aimLine() {
    return { visible: aimLine.line.visible, aim: !!player.aim };
  },
  /** how many times the "nothing to swing from" hint has shown */
  get missHints() {
    return missHint.count;
  },
  get reticleAt() {
    return reticleAt;
  },
  /** close all peer connections abruptly (tests the remote-close path) */
  dropPeers: () => net.dropPeersAbruptly(),
  get roomResults() {
    return [...roomResults];
  },
  get remoteCloses() {
    return remoteCloseCount();
  },
  /** Network view for diagnosing joins: own id, status and the peers the room has (said hello or not). */
  get net() {
    return { id: net.id, status: net.status, peers: [...net.peers.keys()], log: [...net.log] };
  },
  get peers() {
    return [...remotes.values()].map((r) => ({ id: r.peer.id, name: r.peer.name, seen: r.seen, x: r.snap.x, y: r.snap.y, z: r.snap.z }));
  },
  get found() {
    return [...ui.found];
  },
  get race() {
    const stops = (race.route?.stops ?? []).map((id) => LANDMARKS.find((l) => l.id === id)!).map((l) => [l.x, l.z] as [number, number]);
    return { state: race.state, time: race.time, next: race.next, route: race.route?.id ?? null, stops, target: roomTarget ? { ...roomTarget } : null };
  },
  get ghost() {
    return { loaded: !!ghost, time: ghost?.time ?? null, visible: ghostAvatar.root.visible, rope: ghostAvatar.rope.visible, x: ghostAvatar.root.position.x, z: ghostAvatar.root.position.z };
  },
  /** dev tools: freeze time and step it manually (for capturing smooth footage) */
  pause: (on: boolean) => {
    paused = on;
    simNow = performance.now() / 1000;
  },
  advance: (dt: number) => {
    simNow += dt;
    tick(dt, simNow);
  },
  autopilot: (ids: string[] | null) => {
    autopilot = ids ? { stops: ids.map((id) => LANDMARKS.find((l) => l.id === id)!).filter(Boolean), i: 0 } : null;
  },
  place: (x: number, z: number, yaw: number) => placePlayer(x, z, yaw),
  get ropeHum() {
    return hum;
  },
  /** landing poses (crouch / roll) the local avatar has started */
  get landings() {
    return { count: avatar.landing.count, kind: avatar.landing.kind };
  },
  get fps() {
    return fps;
  },
  get pixelRatio() {
    return pixelRatio;
  },
  /** camera angles (radians), for checking the look settings */
  get cam() {
    return { yaw: camYaw, pitch: camPitch };
  },
  stats: world.stats,
  roads: world.plan.roads,
  /** dev tools: move the player / pin the camera (pass nothing to unpin) */
  teleport: (x: number, y: number, z: number) => player.teleport(x, y, z),
  view: (pos?: [number, number, number], target?: [number, number, number]) => {
    fixedView = pos && target ? { pos: new THREE.Vector3(...pos), target: new THREE.Vector3(...target) } : null;
  },
  draws: () => renderer.info.render,
};
(window as unknown as { __citywalk: typeof debug }).__citywalk = debug;
