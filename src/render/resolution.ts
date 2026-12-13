import { CONFIG } from '../config';

/**
 * Dynamic resolution: trade pixels for frame rate, but only while that actually buys frames.
 * A screen capped at 30 fps (a phone in low-power mode) or a slow CPU is not helped by drawing
 * fewer pixels, so after a fair try the sharper picture comes back.
 */
export class Resolution {
  ratio: number;
  /** the resolution and frame rate from before the current run of reductions */
  private trial: { ratio: number; fps: number; steps: number } | null = null;
  /** set once reducing did not help: leave the resolution alone below this frame rate's level */
  private held: { fps: number; windows: number } | null = null;
  private retryAfter: number;
  private good = 0;

  constructor(
    private max: number,
    private cfg = CONFIG.perf,
  ) {
    this.ratio = max;
    this.retryAfter = cfg.retryWindows;
  }

  /** Feed one measured frame rate (one per `sampleSeconds`); returns the pixel ratio to use. */
  update(fps: number): number {
    const C = this.cfg;
    if (this.trial) return this.judge(fps);
    if (fps < C.lowFps) {
      this.good = 0;
      if (this.ratio <= C.minPixelRatio) return this.ratio;
      if (this.held) {
        // try again if it got clearly worse (a new load), or now and then in case the cause changed
        if (fps >= this.held.fps * C.worseShare && ++this.held.windows < this.retryAfter) return this.ratio;
        this.held = null;
      }
      this.trial = { ratio: this.ratio, fps, steps: 0 };
      return this.lower();
    }
    this.held = null;
    if (fps > C.highFps && this.ratio < this.max && ++this.good >= C.goodWindows) {
      this.ratio = Math.min(this.max, this.ratio + C.stepUp);
      this.good = 0;
    }
    return this.ratio;
  }

  private judge(fps: number): number {
    const C = this.cfg;
    const t = this.trial!;
    if (fps >= t.fps * (1 + C.minGain)) {
      // fewer pixels did help: keep it, and carry on from here if still slow
      this.trial = null;
      this.retryAfter = C.retryWindows;
      return this.update(fps);
    }
    if (t.steps < C.trialSteps && this.ratio > C.minPixelRatio) return this.lower();
    this.ratio = t.ratio;
    this.trial = null;
    this.held = { fps, windows: 0 };
    // each useless try doubles the wait, so a capped screen is not made blurry again and again
    this.retryAfter = Math.min(C.maxRetryWindows, this.retryAfter * 2);
    return this.ratio;
  }

  private lower(): number {
    this.trial!.steps++;
    this.ratio = Math.max(this.cfg.minPixelRatio, this.ratio - this.cfg.stepDown);
    return this.ratio;
  }
}
