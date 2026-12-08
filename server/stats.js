// Creature stats (1-10 each) and the roguelike trade-off upgrade generator.

export const STAT_KEYS = ['accel', 'speed', 'charge', 'bleed', 'hp', 'digest', 'stomach'];

export const STAT_LABELS = {
  accel: '加速度(旋回)',
  speed: '最高速度',
  charge: '突進攻撃力',
  bleed: '出血攻撃力',
  hp: '体力',
  digest: '消化速度',
  stomach: '胃袋容量',
};

export const HORNS = { none: 'ツノなし', deer: 'シカのツノ', cow: 'ウシのツノ', rhino: 'サイのツノ' };
export const HORN_MULT = { none: 1.0, deer: 1.3, cow: 1.7, rhino: 2.2 };

export function baseStats() {
  return { accel: 5, speed: 5, charge: 4, bleed: 4, hp: 5, digest: 5, stomach: 5, horns: 'none' };
}

export function derived(s) {
  return {
    turnRate: 1.0 + s.accel * 0.3,       // rad/s
    maxSpeed: 4.0 + s.speed * 0.95,      // units/s
    maxHp: 40 + s.hp * 12,
    cap: 8 + s.stomach * 2.6,            // stomach capacity
    digestRate: 0.35 + s.digest * 0.13,  // stomach -> hp per second
    chargeDmg: 6 + s.charge * 3.2,
    bleedDps: s.bleed * 0.9,
    hornMult: HORN_MULT[s.horns] || 1,
  };
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Three upgrade choices; every one raises something and lowers something else. */
export function makeOptions() {
  const options = [];
  const seen = new Set();
  let guard = 0;
  while (options.length < 3 && guard++ < 300) {
    const up = pick(STAT_KEYS);
    const down = pick(STAT_KEYS.filter((k) => k !== up));
    const sig = up + '>' + down;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const upDelta = Math.random() < 0.22 ? 2 : 1;
    options.push({
      id: 'u' + options.length,
      up: { k: up, d: upDelta },
      down: { k: down, d: 1 },
      text: `${STAT_LABELS[up]} +${upDelta} ／ ${STAT_LABELS[down]} −1`,
    });
  }

  // One of the three is often a horn mutation instead of a plain stat trade.
  if (Math.random() < 0.5) {
    const horns = pick(['deer', 'cow', 'rhino']);
    const down = pick(STAT_KEYS);
    options[2] = {
      id: 'h2',
      horns,
      down: { k: down, d: 1 },
      text: `ツノ: ${HORNS[horns]} ／ ${STAT_LABELS[down]} −1`,
    };
  }
  return options;
}
