import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Player } from '../src/player/controller';
import { buildWorld, type World } from '../src/world/city';

let world: World;
beforeAll(() => {
  world = buildWorld();
});

/** Share of (spot, heading) pairs on the ground where the Swing button has nothing to grab. */
function blind(x0: number, x1: number, z0: number, z1: number): number {
  let miss = 0;
  let total = 0;
  for (let x = x0; x <= x1; x += 6) {
    for (let z = z0; z <= z1; z += 6) {
      if (world.colliders.topAt(x, z) > 0.5) continue;
      for (let h = 0; h < 8; h++) {
        const p = new Player(world, { x, y: 0, z });
        p.step(1 / 60, { mx: 0, my: 0, jump: false, swing: false, camYaw: (h * Math.PI) / 4 });
        total++;
        if (!p.aim) miss++;
      }
    }
  }
  return miss / total;
}

describe('open squares have something to swing from', () => {
  it('stands every plaza lamp on clear ground', () => {
    for (const [x, z] of CONFIG.plazaLamps.at) {
      expect(world.colliders.topAt(x, z)).toBeLessThan(0.5);
      expect(world.anchors).toContainEqual({ x, y: CONFIG.plazaLamps.height, z });
    }
  });

  it('almost always offers a swing in Trafalgar Square and the Palace forecourt', () => {
    // before the lamps: about 10% and 26%
    expect(blind(-420, -340, -18, 60)).toBeLessThan(0.02);
    expect(blind(-648, -560, 165, 250)).toBeLessThan(0.08);
  });

  it('carries a held Swing down the foot of The Mall to the Palace', () => {
    const p = new Player(world, { x: -540, y: 0, z: 195 });
    let t = 0;
    while (t < 15 && p.pos.x > -630) {
      p.step(1 / 60, { mx: 0, my: 1, jump: false, swing: true, camYaw: Math.PI / 2 });
      t += 1 / 60;
    }
    // running those 90 m takes over 8 s
    expect(t).toBeLessThan(7);
  });
});
