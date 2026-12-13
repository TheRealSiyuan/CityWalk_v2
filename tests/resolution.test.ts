import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Resolution } from '../src/render/resolution';

const P = CONFIG.perf;

/** Run `n` measurements on a pretend device whose frame rate depends on the pixel ratio. */
function run(r: Resolution, fps: (ratio: number) => number, n: number): number[] {
  const seen: number[] = [];
  for (let i = 0; i < n; i++) seen.push(r.update(fps(r.ratio)));
  return seen;
}

describe('dynamic resolution', () => {
  it('keeps full resolution on a fast device', () => {
    const r = new Resolution(1.5);
    expect(new Set(run(r, () => 60, 40))).toEqual(new Set([1.5]));
  });

  it('gets the full resolution back on a screen capped at 30 fps', () => {
    const r = new Resolution(1.5);
    const seen = run(r, () => 30, 10);
    expect(Math.min(...seen)).toBeGreaterThan(P.minPixelRatio); // never all the way down
    expect(r.ratio).toBe(1.5);
  });

  it('rarely retries while the cap lasts', () => {
    const r = new Resolution(1.5);
    const seen = run(r, () => 30, 600); // 15 minutes of play
    const blurry = seen.filter((x) => x < 1.5).length;
    expect(blurry / seen.length).toBeLessThan(0.03);
  });

  it('lowers the resolution while that buys frames, until fast enough', () => {
    const r = new Resolution(1.5);
    const gpuBound = (ratio: number) => Math.min(60, 60 / (ratio * ratio)); // 27 fps at 1.5
    run(r, gpuBound, 20);
    expect(gpuBound(r.ratio)).toBeGreaterThanOrEqual(P.lowFps);
    expect(r.ratio).toBeLessThan(1.5);
  });

  it('goes to the minimum on a very weak graphics chip', () => {
    const r = new Resolution(1.5);
    run(r, (ratio) => 20 / (ratio * ratio), 20);
    expect(r.ratio).toBe(P.minPixelRatio);
  });

  it('counts a gain that only shows after the second step (screen sync hides the first)', () => {
    const r = new Resolution(1.5);
    run(r, (ratio) => (ratio > 1.15 ? 30 : 60), 4);
    expect(r.ratio).toBeLessThan(1.15);
  });

  it('tries again at once when the frame rate gets clearly worse', () => {
    const r = new Resolution(1.5);
    run(r, () => 30, 5);
    expect(r.ratio).toBe(1.5);
    expect(r.update(18)).toBeLessThan(1.5);
  });

  it('creeps back up after the load passes', () => {
    const r = new Resolution(1.5);
    run(r, (ratio) => Math.min(60, 60 / (ratio * ratio)), 10);
    run(r, () => 60, 60);
    expect(r.ratio).toBe(1.5);
  });

  it('works on a 1x screen, where there is less room to lower', () => {
    const r = new Resolution(1);
    run(r, () => 30, 10);
    expect(r.ratio).toBe(1);
  });
});
