// Rival lineages: AI creatures built from random player-style upgrades.
import { baseStats, makeOptions } from './stats.js';

export const SPECIES = [
  { id: 0, name: '赤牙族', color: 0xd9665a, lean: 'charge', base: 3, max: 6 },
  { id: 1, name: '蒼角族', color: 0x6f9fd8, lean: 'speed', base: 3, max: 6 },
  { id: 2, name: '翠蹄族', color: 0x7fc98a, lean: 'hp', base: 3, max: 6 },
];

const PREFIX = ['ガル', 'ノヴ', 'ゼン', 'ラク', 'ミル', 'トゥ', 'ヴァ', 'シグ', 'カイ', 'オル'];
const SUFFIX = ['タ', 'ド', 'ン', 'ラ', 'ス', 'グ', 'ム', 'ィ'];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v) => Math.max(1, Math.min(10, v));

/** A rival is a base creature that took 1-4 random trade-off upgrades, then its lineage lean. */
export function rollRival(spId) {
  const sp = SPECIES[spId];
  const stats = baseStats();
  const upgrades = 1 + Math.floor(Math.random() * 4);
  for (let i = 0; i < upgrades; i++) {
    const opts = makeOptions();
    const opt = pick(opts);
    if (opt.up) stats[opt.up.k] = clamp(stats[opt.up.k] + opt.up.d);
    if (opt.down) stats[opt.down.k] = clamp(stats[opt.down.k] - opt.down.d);
    if (opt.horns) stats.horns = opt.horns;
  }
  stats[sp.lean] = clamp(stats[sp.lean] + 1);
  return {
    name: pick(PREFIX) + pick(SUFFIX),
    stats,
    generation: upgrades + 1,
  };
}
