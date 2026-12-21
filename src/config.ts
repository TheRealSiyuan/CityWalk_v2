/**
 * Every traversal / feel tuning value lives here.
 * Units: metres, seconds, radians. Edit, save, and Vite hot-reloads.
 */
export const CONFIG = {
  // --- gravity & body -----------------------------------------------------
  gravity: 24, // m/s² (gamey: ~2.4 g makes jumps and swings feel snappy)
  playerRadius: 0.45,
  playerHeight: 1.8,
  maxSpeed: 40, // hard cap on any velocity

  // --- walking / running --------------------------------------------------
  walkSpeed: 4.5,
  runSpeed: 11,
  runThreshold: 0.7, // joystick deflection (0..1) above which you start running
  groundAccel: 55,
  turnRate: 14, // how fast the avatar turns to face travel direction

  // --- jumping ------------------------------------------------------------
  jumpSpeed: 10.5,
  coyoteTime: 0.12, // grace period after walking off an edge
  jumpBuffer: 0.15, // jump pressed slightly early still counts
  stepHeight: 0.7, // ledges this low are walked up
  ledgeAssist: 1.3, // while airborne, ledges this far above your feet catch you

  // --- air ----------------------------------------------------------------
  airControl: 10, // steering acceleration while falling
  airJumps: 1, // extra jumps in mid-air (refilled on landing or attaching a rope)
  airJumpScale: 0.85, // an air jump is this fraction of a ground jump
  slideDecel: 9, // landing faster than a run, you slow down this gently (m/s²)

  // --- swinging -----------------------------------------------------------
  swing: {
    maxRope: 58, // furthest anchor you can attach to
    minRope: 4, // rope never reels in shorter than this
    minAnchorRise: 3, // anchor must be at least this far above your feet
    aimConeDot: -0.3, // how far behind you an anchor may be (-1 = anywhere)
    idealDist: 28, // auto-aim prefers anchors about this far away
    idealElevation: 0.7, // ...and at about this sine-of-elevation (~45°)
    groundClearance: 3, // rope reels in so the swing's low point clears the ground
    reelSpeed: 16, // m/s the rope shortens while reeling
    reelPull: 0.5, // 0..1 share of that reel speed you keep as momentum toward the anchor
    attachHop: 6.5, // upward kick when you attach while standing
    pump: 8, // forward acceleration from pushing the stick mid-swing
    damping: 0, // 0 = ideal pendulum; raise for a heavier feel
    jumpOffBoost: 5, // extra upward speed when you jump out of a swing
    straighten: 0.6, // 0..1: pulls the swing's pivot over your line of travel so swings run down streets, not into walls
    // holding Swing chains automatically: let go near the top of each arc and grab the next anchor
    autoRelease: true,
    releaseVy: 2.5, // let go once you are rising slower than this after the low point
    releaseAngle: 1.2, // ...or once you are this far past vertical (radians)
    rehook: 0.18, // seconds after an automatic release before grabbing the next anchor
    chainConeDot: 0.25, // automatic re-grabs only take anchors at least this far ahead (1 = dead ahead)
    // low anchors (a roof edge across the street) become a quick zip instead of a swing
    zipMaxRope: 34,
    zipSpeed: 28, // m/s the rope reels in during a zip
    zipPull: 0.9, // share of that speed kept as momentum
    zipPop: 7.5, // upward kick at the end of a zip, to clear the ledge
    lineOfSight: true, // never attach through a building
  },

  // Tall lamp standards in the two big open squares, so Swing has something to grab there.
  // Like the street lamps they are swing points but not solid. Positions are world metres [x, z].
  plazaLamps: {
    height: 16, // metres to the swing point (street lamps are 7.6)
    at: [
      // Trafalgar Square: the four corners
      [-416, -8], [-344, -8], [-416, 34], [-344, 34],
      // Buckingham Palace forecourt and the foot of The Mall
      [-628, 180], [-628, 236], [-592, 176], [-592, 240], [-566, 192], [-566, 224],
    ] as [number, number][],
  },

  // a short hint when Swing is pressed with nothing in reach (open plazas, parks, the river)
  missHint: {
    enabled: true,
    text: 'Nothing to swing from here — head for the buildings',
    ms: 2600, // how long the hint stays up
    cooldown: 30, // seconds before it can show again
    maxPerSession: 3, // then the miss sound and button flash alone are enough
  },

  // --- player settings (journal panel) -------------------------------------
  settings: {
    // multipliers on camera.lookSensitivity, cycled by the "Camera" button
    cameraSpeeds: [
      { label: 'Slow', scale: 0.6 },
      { label: 'Normal', scale: 1 },
      { label: 'Fast', scale: 1.6 },
    ],
    defaultCameraSpeed: 1,
  },

  // --- camera -------------------------------------------------------------
  camera: {
    distance: 8.5,
    swingDistance: 12.5,
    height: 1.7,
    lookSensitivity: 0.0055,
    minPitch: -0.3,
    maxPitch: 1.25,
    autoFollowDelay: 1.2, // seconds after last look-drag before camera trails you
    autoFollowRate: 1.6,
    baseFov: 62,
    speedFov: 14, // extra FOV at full swing speed
  },

  // --- daily challenge ---------------------------------------------------
  // one generated route per UTC day, the same for every player
  // Race medals. Each tier is an average speed in m/s over the route's straight-line legs (start →
  // each stop, minus the stop's radius), so fixed routes and every daily get fair targets without
  // hand-tuning. Measured 2026-11-23 with a hold-Swing bot that just steers at the next stop:
  // 7–17 m/s on the routes it finished. Running alone tops out at 11 m/s on a perfect straight
  // line, so silver and gold need swinging. Times are rounded up to whole seconds.
  medals: {
    gold: 18,
    silver: 12,
    bronze: 7,
  },
  // The finish card says how much faster the next medal needed ("Gold: 0:35.0 · 1.4 s faster"),
  // but only when the run came this close (seconds), so a near miss reads as reachable and a
  // far-off target does not become a discouraging number.
  medalNearMiss: 10,

  // The 3-2-1 countdown runs on real seconds, not game time (frames are capped at 0.1 s of game
  // time), so a slow phone or a frame-rate dip does not stretch it. Nothing moves during it.
  // A single gap longer than this (tab hidden, long stall) only counts this much.
  countdownMaxStep: 0.5,

  daily: {
    stops: 4, // landmarks per daily route
    minLeg: 150, // metres: each stop is at least this far from the previous point
    maxLeg: 600, // ...and at most this far
  },

  // --- race ghost ---------------------------------------------------------
  // your best run on each route replays as a translucent runner to chase
  // dotted line from your hand to the anchor the Swing button would grab
  aimLine: {
    enabled: true,
    color: 0xfff4d6, // same cream as the rope
    opacity: 0.7,
    dot: 0.16, // metres: size of each dot
    spacing: 1.1, // metres between dots
    maxDots: 60,
    startGap: 0.6, // starts this far from the hand so it never cuts through the head
    minLength: 1.5, // shorter than this, the reticle alone is enough
  },

  // a low hum while on a rope that rises and swells with how hard the rope pulls (no assets)
  // Landing pose (purely visual: the body's physics are unchanged).
  landing: {
    enabled: true,
    crouchFall: 11.5, // m/s falling at touchdown: below this (a plain jump lands at ~10.5), no pose
    rollFall: 13, // ...and from this fast, while moving fast, a forward roll
    rollSpeed: 9, // m/s across the ground needed to roll rather than crouch
    crouchTime: 0.24, // seconds
    crouchDepth: 0.22, // 0..1 how far the body squashes at the deepest point
    rollTime: 0.5, // seconds for one full forward roll
    rollTuck: 0.4, // 0..1 how small the body curls up mid-roll
    rollPivot: 0.6, // metres above the feet the body turns about
    rollLift: 0.45, // metres the pivot rises mid-roll, so the head clears the pavement
  },
  ropeHum: {
    enabled: true,
    minTension: 1.1, // in g: hanging still is 1, so a resting rope stays quiet
    fullTension: 3.5, // the hum is at its loudest and highest from here up
    maxGain: 0.05,
    baseFreq: 85, // Hz at the quietest
    topFreq: 190, // Hz at full tension
    smoothing: 0.08, // seconds: how quickly the hum follows the tension
  },

  ghost: {
    sampleHz: 10, // recorded poses per second of race time
    maxFrames: 6000, // runs longer than this (10 min at 10 Hz) keep no ghost
    opacity: 0.4,
    liveHz: 4, // how often the HUD gap to the ghost refreshes
    liveMaxOffPath: 60, // metres: further than this from the ghost's path, no live gap is shown
    liveTieMetres: 0.3, // ghost poses this close to its nearest are treated as the same spot
  },

  // --- race challenge links ----------------------------------------------
  challenge: {
    frameSteps: [2, 3, 5, 10], // keep 1 in N ghost frames: the first of these that fits a link is used
    maxChars: 1800, // longest code we put in a link (messaging apps can mangle much longer ones)
  },

  // --- first run ----------------------------------------------------------
  firstRun: {
    suggestSeconds: 15, // after a first tutorial, the "race today's daily" card hides itself after this
    raceHintSeconds: 6, // the "how races work" hint on a first race: the 3 s countdown plus a moment after GO
  },

  // --- multiplayer --------------------------------------------------------
  net: {
    sendHz: 12,
    interpDelay: 0.16, // seconds remote avatars are rendered in the past
    maxPlayers: 8,
    maxRaceSeconds: 3600, // race results from friends outside (0, this) are ignored
    roomResultToast: 3.5, // seconds a friend's race result stays on screen
    raceItCard: 8, // seconds the "Race it" card for a friend's route stays up (only shown when you are not racing)
    rejoinHold: 10, // seconds the higher-id side stays in its room after losing its last friend, while the other side re-joins
    helloTimeout: 12, // seconds a joined peer may stay silent before its connection is reset (the library's own handshake gives up at 10)
  },

  // --- performance --------------------------------------------------------
  perf: {
    maxPixelRatio: 1.5,
    minPixelRatio: 0.65,
    sampleSeconds: 1.5, // the frame rate is measured (and the resolution adjusted) this often
    lowFps: 45, // below this, try a lower resolution...
    highFps: 57, // ...and above this for `goodWindows` measurements, creep back up
    goodWindows: 4,
    stepDown: 0.2,
    stepUp: 0.1,
    // lowering must buy frames: after `trialSteps` steps without a `minGain` share more, undo them
    // (a screen capped at 30 fps, or a slow processor, gains nothing from a blurrier picture)
    trialSteps: 2,
    minGain: 0.1,
    worseShare: 0.8, // after undoing, try again if the frame rate falls below this share of then
    retryWindows: 20, // ...or after this many measurements, doubling each useless try
    maxRetryWindows: 320,
  },

  // --- keyboard -------------------------------------------------------------
  keys: {
    restartRace: 'KeyR', // restart the current race (or race the same route again from the finish card)
    quitRace: 'KeyQ', // leave the current race (or close the finish card) without releasing the mouse
    acceptOffer: 'Enter', // take the one-tap race card while mouse-look has the cursor locked
    closeMenu: 'Escape', // close the journal or the race list
    toggleSound: 'KeyM', // sound on/off without leaving mouse-look
  },
};

export type Config = typeof CONFIG;
