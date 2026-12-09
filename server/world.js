// Deterministic 2D map generation: trees and rocks as obstacles, grass as food.

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateWorld(seed = 20251208) {
  const rnd = mulberry32(seed);
  const size = 168;
  const half = size / 2;
  const obstacles = [];

  const step = 6.4;
  for (let x = -half + 5; x < half - 5; x += step) {
    for (let z = -half + 5; z < half - 5; z += step) {
      const px = x + (rnd() - 0.5) * step * 0.9;
      const pz = z + (rnd() - 0.5) * step * 0.9;
      if (Math.hypot(px, pz) < 17) continue; // clear spawn arena
      const roll = rnd();
      if (roll < 0.30) {
        obstacles.push({
          type: 'tree', x: px, z: pz,
          r: 0.75, vr: 1.55,                 // collision radius / vision-blocking radius
          h: 3.6 + rnd() * 1.9, s: 0.85 + rnd() * 0.55,
          rot: rnd() * Math.PI * 2,
        });
      } else if (roll < 0.44) {
        obstacles.push({
          type: 'rock', x: px, z: pz,
          r: 1.05, vr: 1.30,
          h: 0.85 + rnd() * 1.1, s: 0.85 + rnd() * 0.7,
          rot: rnd() * Math.PI * 2,
        });
      }
    }
  }

  const food = [];
  for (let i = 0; i < 1400; i++) {
    food.push({
      x: (rnd() - 0.5) * (size - 12),
      z: (rnd() - 0.5) * (size - 12),
      k: rnd() < 0.5 ? 0 : 1,
    });
  }

  return { seed, size, obstacles, food };
}
