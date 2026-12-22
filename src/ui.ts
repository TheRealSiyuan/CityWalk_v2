import { CONFIG } from './config';
import { LANDMARKS, type Landmark } from './world/data';
import { CardHold, cardKicker } from './cardhold';
import { camSpeedLabel, fpsLabel, nextCamSpeed, parseSettings, type Settings } from './settings';
import { untilNextDaily } from './race';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode: progress just is not saved */
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing to remove */
    }
  },
  keys(prefix: string): string[] {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
    } catch {
      return [];
    }
  },
};
export { store };

/** Running totals; the tutorial watches how much each grows during a step. */
export interface TutorialState {
  /** metres travelled */
  moved: number;
  /** pixels of look-drag */
  looked: number;
  jumped: number;
  /** ropes attached */
  swung: number;
}

interface Step {
  cls: string;
  touch: string;
  desktop: string;
  done: (s: TutorialState) => boolean;
  max: number;
}

const STEPS: Step[] = [
  { cls: 'tut-move', touch: 'Drag the left side to walk. Push further to run.', desktop: 'WASD to run. Hold Shift to walk.', done: (s) => s.moved > 4, max: 3 },
  { cls: 'tut-look', touch: 'Drag the right side to look around.', desktop: 'Click, then move the mouse to look.', done: (s) => s.looked > 80, max: 2 },
  { cls: 'tut-jump', touch: 'Tap JUMP. Tap again in mid-air for a second jump.', desktop: 'Space to jump. Press it again in mid-air.', done: (s) => s.jumped >= 1, max: 2.5 },
  { cls: 'tut-swing', touch: 'Hold SWING and keep holding: you swing and grab the next rooftop by yourself. Let go to fly!', desktop: 'Hold click (or E) and keep holding to chain swings. Let go to fly!', done: (s) => s.swung >= 2, max: 5 },
];

export class UI {
  found: Set<string>;
  onName: ((name: string) => void) | null = null;
  onMute: ((muted: boolean) => void) | null = null;
  /** Saved player options; main.ts reads camSpeed/invertY every frame. */
  settings: Settings = parseSettings(store.get('citywalk.settings'));
  private cardTimer = 0;
  private heldCards = new CardHold();
  private toastTimer = 0;
  private tutStep = -1;
  private tutTime = 0;
  private tutBase: TutorialState | null = null;
  private doneShare = '';
  touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  onRespawn: (() => void) | null = null;
  /** Called when a first-ever tutorial ends (finished or skipped); not on a replay. */
  onFirstTutorialEnd: (() => void) | null = null;
  private tutFirst = false;
  private nextTimer = 0;
  private nextSecs = 0; // auto-hide seconds of the card now showing (0 = waits for an answer)
  private hintTimer = 0;

  constructor(private shareUrl: () => string) {
    let saved: string[] = [];
    try {
      saved = JSON.parse(store.get('citywalk.found') ?? '[]');
    } catch {
      saved = [];
    }
    this.found = new Set(saved.filter((id) => LANDMARKS.some((l) => l.id === id)));
    this.renderProgress();

    $('share').addEventListener('click', () => void this.share());
    $('done-share').addEventListener('click', () => void this.shareDaily());
    $('progress').addEventListener('click', () => this.openPanel());
    $('close').addEventListener('click', () => this.closePanel());
    $('panel').addEventListener('click', (e) => {
      if (e.target === $('panel')) this.closePanel();
    });
    // a click beside the race list closes it, like the journal
    $('race-panel').addEventListener('click', (e) => {
      if (e.target === $('race-panel')) this.hideRoutes();
    });
    // listens on the window so it also works while typing a name in the journal
    window.addEventListener('keydown', (e) => {
      if (e.code !== CONFIG.keys.closeMenu || e.repeat || e.isComposing) return;
      if (!$('panel').hidden) this.closePanel();
      else if (!$('race-panel').hidden) this.hideRoutes();
    });
    $('card').addEventListener('click', () => $('card').classList.remove('on'));
    $('tut-skip').addEventListener('click', () => this.endTutorial());
    $('replay').addEventListener('click', () => {
      this.closePanel();
      this.startTutorial(true);
    });
    $('respawn').addEventListener('click', () => {
      this.closePanel();
      this.onRespawn?.();
    });
    if (!this.touch) {
      document.body.classList.add('desktop');
      $('keys').hidden = false;
      window.setTimeout(() => ($('keys').hidden = true), 20000);
    }
    const toggleMute = (): void => {
      this.settings.muted = !this.settings.muted;
      this.saveSettings();
      this.onMute?.(this.settings.muted);
    };
    $('mute').addEventListener('click', toggleMute);
    // M toggles sound from the keyboard (desktop only; not while typing a name)
    window.addEventListener('keydown', (e) => {
      if (e.code !== CONFIG.keys.toggleSound || e.repeat || e.isComposing || this.touch) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      toggleMute();
    });
    $('cam-speed').addEventListener('click', () => {
      this.settings.camSpeed = nextCamSpeed(this.settings.camSpeed);
      this.saveSettings();
    });
    $('invert-y').addEventListener('click', () => {
      this.settings.invertY = !this.settings.invertY;
      this.saveSettings();
    });
    $('show-fps').addEventListener('click', () => {
      this.settings.showFps = !this.settings.showFps;
      this.saveSettings();
    });
    this.renderSettings();
    $('version').textContent = `CityWalk v${__APP_VERSION__} · progress is saved on this device only`;
    const dots = $('tut-dots');
    STEPS.forEach(() => dots.appendChild(document.createElement('b')));
  }

  private saveSettings(): void {
    store.set('citywalk.settings', JSON.stringify(this.settings));
    this.renderSettings();
  }

  private renderSettings(): void {
    $('mute').textContent = `Sound: ${this.settings.muted ? 'off' : 'on'}`;
    $('cam-speed').textContent = `Camera: ${camSpeedLabel(this.settings.camSpeed)}`;
    $('invert-y').textContent = `Look up/down: ${this.settings.invertY ? 'inverted' : 'normal'}`;
    $('show-fps').textContent = `Frame rate: ${this.settings.showFps ? 'shown' : 'hidden'}`;
    $('fps-meter').hidden = !this.settings.showFps;
  }

  /** Updates the frame-rate readout (only visible when the player turned it on). */
  showFrameRate(fps: number, pixelRatio: number): void {
    if (this.settings.showFps) $('fps-meter').textContent = fpsLabel(fps, pixelRatio);
  }

  private renderProgress(): void {
    $('count').textContent = `${this.found.size}/${LANDMARKS.length}`;
  }

  /**
   * Returns true if this is a new discovery. With `hold` (a race or a menu is on screen) the find
   * is saved and counted but its card waits until `releaseHeldCard()`.
   */
  discover(l: Landmark, hold = false): boolean {
    if (this.found.has(l.id)) return false;
    this.found.add(l.id);
    store.set('citywalk.found', JSON.stringify([...this.found]));
    this.renderProgress();
    if (hold) this.heldCards.hold(l);
    else this.showCard(l, 0);
    return true;
  }

  /** Shows the card held back during a race, if any. Returns true when one was shown. */
  releaseHeldCard(): boolean {
    const held = this.heldCards.release();
    if (!held) return false;
    this.showCard(held.landmark, held.others);
    return true;
  }

  private showCard(l: Landmark, others: number): void {
    $('card-kicker').textContent = cardKicker(this.found.size, LANDMARKS.length, others);
    $('card-name').textContent = l.name;
    $('card-fact').textContent = l.fact;
    $('card').classList.add('on');
    clearTimeout(this.cardTimer);
    this.cardTimer = window.setTimeout(() => $('card').classList.remove('on'), 7500);
  }

  toast(msg: string, ms = 1800): void {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), ms);
  }

  setPlayers(n: number): void {
    $('pcount').textContent = String(n);
    $('players').classList.toggle('online', n > 1);
  }

  setCompass(l: Landmark | null, angle: number, dist: number): void {
    const c = $('compass');
    if (!l) {
      c.hidden = true;
      return;
    }
    c.hidden = false;
    $('needle').style.transform = `rotate(${angle}rad)`;
    $('compass-text').textContent = ` ${l.name} · ${Math.round(dist / 5) * 5} m`;
  }

  setReticle(x: number, y: number, on: boolean): void {
    const r = $('reticle');
    r.classList.toggle('on', on);
    // translate first, then turn into a diamond (a separate CSS `rotate` would also turn the offset)
    if (on) r.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(45deg)`;
  }

  private async share(): Promise<void> {
    const url = this.shareUrl();
    const data = { title: 'CityWalk', text: 'Swing through London with me!', url };
    try {
      if (navigator.share && this.touch) {
        await navigator.share(data);
        return;
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      this.toast('Link copied — send it to a friend');
    } catch {
      window.prompt('Copy this link to invite friends:', url);
    }
  }

  private openPanel(): void {
    const ol = $('journal');
    ol.textContent = '';
    for (const l of LANDMARKS) {
      const li = document.createElement('li');
      li.textContent = l.name;
      if (this.found.has(l.id)) li.className = 'found';
      ol.appendChild(li);
    }
    $('panel').hidden = false;
  }

  private closePanel(): void {
    $('panel').hidden = true;
    const v = $<HTMLInputElement>('name').value.trim();
    if (v) this.onName?.(v);
  }

  setNameField(name: string): void {
    $<HTMLInputElement>('name').value = name;
  }

  /** The journal or the route list is open (the finish card does not count). */
  get menuOpen(): boolean {
    return !$('panel').hidden || !$('race-panel').hidden;
  }

  get panelOpen(): boolean {
    return !$('panel').hidden || !$('race-panel').hidden || !$('race-done').hidden;
  }

  // --- races ------------------------------------------------------------------
  showRoutes(routes: { id: string; name: string; stops: string[] }[], best: (id: string) => string | null, pick: (id: string) => void, medal: (id: string) => string | null = () => null, goal: (id: string) => { tier: string; text: string } | null = () => null, tally = ''): void {
    const t = $('medal-tally');
    t.hidden = !tally;
    t.textContent = tally;
    const ol = $('routes');
    ol.textContent = '';
    for (const r of routes) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      const name = document.createElement('b');
      name.textContent = r.name;
      const via = document.createElement('small');
      via.textContent = r.stops.map((id) => LANDMARKS.find((l) => l.id === id)?.name ?? id).join(' → ');
      const pb = document.createElement('span');
      pb.className = 'pb';
      pb.textContent = best(r.id) ?? 'New';
      const m = medal(r.id);
      if (m) {
        pb.classList.add('medal', m);
        pb.title = `${m[0].toUpperCase()}${m.slice(1)} medal`;
      }
      b.append(name, pb, via);
      // the next medal to chase, so the list itself says what to aim for
      const g = goal(r.id);
      if (g) {
        const el = document.createElement('span');
        el.className = `goal ${g.tier}`;
        el.textContent = g.text;
        b.append(el);
      }
      if (r.id.startsWith('daily-')) {
        li.className = 'daily';
        const tag = document.createElement('em');
        tag.textContent = `Today’s challenge · same route for everyone · new route in ${untilNextDaily()}`;
        b.prepend(tag);
      }
      b.addEventListener('click', () => {
        $('race-panel').hidden = true;
        pick(r.id);
      });
      li.appendChild(b);
      ol.appendChild(li);
    }
    $('race-done').hidden = true;
    $('race-panel').hidden = false;
  }

  hideRoutes(): void {
    $('race-panel').hidden = true;
  }

  raceHud(on: boolean): void {
    $('race-hud').hidden = !on;
    document.body.classList.toggle('racing', on);
    if (!on) $('countdown').hidden = true;
    if (!on) this.raceGap(null);
    if (!on) this.raceTarget(null);
    if (!on) this.raceMedal(null);
    if (!on) this.hideRaceHint();
  }

  /** "How races work", once per device: only before a player's very first race. */
  raceHint(): void {
    if (store.get('citywalk.raceHint') === '1' || store.keys('citywalk.best.').length > 0) return;
    store.set('citywalk.raceHint', '1');
    $('race-hint').hidden = false;
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hideRaceHint(), CONFIG.firstRun.raceHintSeconds * 1000);
  }

  hideRaceHint(): void {
    clearTimeout(this.hintTimer);
    $('race-hint').hidden = true;
  }

  raceTick(time: string, next: string): void {
    $('race-time').textContent = time;
    $('race-next-text').textContent = next;
  }

  /** Point the race HUD's arrow at the next stop (radians clockwise from straight ahead). */
  raceArrow(angle: number): void {
    $('race-arrow').style.transform = `rotate(${angle.toFixed(2)}rad)`;
  }

  /** A friend's time you are racing ("Beat Swift Otter · 1:23.4"): null hides it. */
  raceTarget(text: string | null): void {
    const el = $('race-target');
    el.hidden = text === null;
    el.classList.remove('passed');
    if (text !== null) el.textContent = text;
  }

  /** Greys the target out once the clock has gone past the friend's time. */
  raceTargetPassed(passed: boolean): void {
    $('race-target').classList.toggle('passed', passed);
  }

  /** The medal still in reach during a run ("Silver 0:52.0"): null hides it. Only touches the DOM on change. */
  raceMedal(pace: { tier: string; text: string; passed: boolean } | null): void {
    const el = $('race-medal');
    const key = pace ? `${pace.tier}|${pace.text}|${pace.passed}` : '';
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.hidden = pace === null;
    if (!pace) return;
    el.textContent = pace.text;
    el.className = pace.passed ? `${pace.tier} passed` : pace.tier;
    el.title = pace.passed ? 'Medal target passed' : `On pace for ${pace.text.split(' ')[0].toLowerCase()}`;
  }

  /** Gap to the ghost you are racing: null hides it. */
  raceGap(text: string | null, ahead = false): void {
    const el = $('race-gap');
    el.hidden = text === null;
    if (text === null) return;
    el.textContent = text;
    el.classList.toggle('ahead', ahead);
    el.title = ahead ? 'Ahead of the ghost' : 'Behind the ghost';
  }

  countdown(n: number): void {
    const c = $('countdown');
    c.hidden = false;
    c.textContent = n > 0 ? String(n) : 'GO!';
    c.classList.remove('pop');
    void c.offsetWidth;
    c.classList.add('pop');
    if (n === 0) window.setTimeout(() => (c.hidden = true), 800);
  }

  /**
   * `shareText` shows a button that shares it, labelled for a ghost link
   * when `challenge` is set. `rival` says how the run compares with a friend's.
   */
  raceFinished(route: string, time: string, bestText: string, isNew: boolean, shareText = '', challenge = false, rival = '', medal = '', medalTier = '', medalNew = false, nextRace = ''): void {
    this.doneShare = shareText;
    $('done-share').hidden = !shareText;
    $('done-share').textContent = challenge ? 'Challenge a friend' : 'Share today’s time';
    $('done-rival').hidden = !rival;
    $('done-rival').textContent = rival;
    const md = $('done-medal');
    md.hidden = !medal;
    md.textContent = medal;
    md.className = medalTier;
    // a medal better than any held before pops in (restarted so a second upgrade replays it)
    if (medalNew && medalTier) {
      void md.offsetWidth;
      md.classList.add('new');
    }
    $('card').classList.remove('on');
    this.setNextRace(nextRace);
    $('done-kicker').textContent = isNew ? `${route} · new personal best` : route;
    $('done-time').textContent = time;
    $('done-best').textContent = bestText;
    $('race-done').hidden = false;
  }

  /** The finish card's "try a route you haven't raced" button; empty text hides it. */
  setNextRace(name: string): void {
    const b = $('done-next');
    b.hidden = !name;
    b.textContent = name ? `Try next: ${name}` : '';
  }

  /** "Daily" badge on the Race button while today's challenge has no time on this device. */
  setDailyBadge(on: boolean): void {
    $('daily-badge').hidden = !on;
  }

  private async shareDaily(): Promise<void> {
    const text = this.doneShare;
    if (!text) return;
    try {
      if (navigator.share && this.touch) {
        await navigator.share({ text });
        return;
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Copied — paste it to a friend');
    } catch {
      window.prompt('Copy your time:', text);
    }
  }

  hideFinished(): void {
    $('race-done').hidden = true;
  }

  // --- tutorial ---------------------------------------------------------------
  startTutorial(force = false): void {
    if (!force && store.get('citywalk.tutorial') === '1') return;
    this.tutFirst = store.get('citywalk.tutorial') !== '1';
    this.tutStep = 0;
    this.tutTime = 0;
    this.tutBase = null;
    $('tutorial').hidden = false;
    this.renderTutorial();
  }

  private renderTutorial(): void {
    const s = STEPS[this.tutStep];
    $('tut-text').textContent = this.touch ? s.touch : s.desktop;
    document.body.classList.remove(...STEPS.map((x) => x.cls));
    document.body.classList.add(s.cls);
    [...$('tut-dots').children].forEach((d, i) => {
      d.className = i < this.tutStep ? 'done' : i === this.tutStep ? 'now' : '';
    });
  }

  endTutorial(): void {
    if (this.tutStep < 0) return;
    this.tutStep = -1;
    $('tutorial').hidden = true;
    document.body.classList.remove(...STEPS.map((x) => x.cls));
    store.set('citywalk.tutorial', '1');
    if (this.tutFirst) {
      this.tutFirst = false;
      this.onFirstTutorialEnd?.();
    }
  }

  /**
   * One-tap race card: the first-run nudge after the tutorial, or a friend's challenge. A
   * `kicker` marks it as a challenge, which waits for an answer instead of hiding itself;
   * `onNo` runs if the player declines.
   */
  /** Offer a race. Without a kicker it is the daily suggestion and hides by itself; with one it stays until answered, unless `hideAfter` (seconds) is given. */
  showNextUp(routeName: string, onRace: () => void, kicker?: string, onNo?: () => void, hideAfter?: number): void {
    $('next-kicker').textContent = kicker ?? 'Ready? Try today\'s daily race';
    $('next-route').textContent = routeName;
    $('next-no').onclick = () => {
      this.hideNextUp();
      onNo?.();
    };
    $('next-go').onclick = () => {
      this.hideNextUp();
      onRace();
    };
    $('next-up').hidden = false;
    clearTimeout(this.nextTimer);
    const secs = hideAfter ?? (kicker ? 0 : CONFIG.firstRun.suggestSeconds);
    this.nextSecs = secs;
    if (secs > 0) this.nextTimer = window.setTimeout(() => this.hideNextUp(), secs * 1000);
  }

  /** The player is still engaged (clicked into the game): give a self-hiding card a fresh full countdown. */
  keepNextUp(): void {
    if (!this.nextUpShowing || this.nextSecs <= 0) return;
    clearTimeout(this.nextTimer);
    this.nextTimer = window.setTimeout(() => this.hideNextUp(), this.nextSecs * 1000);
  }

  get nextUpShowing(): boolean {
    return !$('next-up').hidden;
  }

  /** Take the race on offer, if the card is up. */
  acceptNextUp(): void {
    if (this.nextUpShowing) $('next-go').click();
  }

  hideNextUp(): void {
    clearTimeout(this.nextTimer);
    $('next-up').hidden = true;
  }

  get tutorialActive(): boolean {
    return this.tutStep >= 0;
  }

  /** Advance when the player does the thing, or after the step's time limit. */
  updateTutorial(dt: number, s: TutorialState): void {
    if (this.tutStep < 0) return;
    this.tutBase ??= { ...s };
    this.tutTime += dt;
    const step = STEPS[this.tutStep];
    // Only count what the player did during this step.
    const b = this.tutBase;
    const fresh: TutorialState = {
      moved: s.moved - b.moved,
      looked: s.looked - b.looked,
      jumped: s.jumped - b.jumped,
      swung: s.swung - b.swung,
    };
    if ((step.done(fresh) && this.tutTime > 0.5) || this.tutTime > step.max) {
      this.tutStep++;
      this.tutTime = 0;
      this.tutBase = { ...s };
      if (this.tutStep >= STEPS.length) this.endTutorial();
      else this.renderTutorial();
    }
  }
}
