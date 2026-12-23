// Node で実行: node tests/logic.test.js
'use strict';
const assert = require('assert');
const L = require('../js/logic.js');
const C = L.CONFIG;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

test('能力値 = 定数 × 1.2^レベル', () => {
  assert.ok(Math.abs(L.statValue('hp', 5) - C.statConstants.hp * Math.pow(1.2, 5)) < 1e-9);
  assert.ok(Math.abs(L.statValue('maxSpeed', 1) - C.statConstants.maxSpeed * 1.2) < 1e-9);
  // レベル+1 でちょうど1.2倍
  assert.ok(Math.abs(L.statValue('bleed', 6) / L.statValue('bleed', 5) - 1.2) < 1e-9);
});

test('初期値は全能力レベル5', () => {
  const levels = L.computeLevels({});
  L.STATS.forEach(s => assert.strictEqual(levels[s.key], 5, s.key));
  assert.strictEqual(L.STATS.length, 17);
});

test('強化19種の効果が仕様通り', () => {
  const expected = {
    legs: { maxSpeed: 1, stamina: -1 },
    tail: { accel: 1, hp: -1 },
    fangs: { digestion: 1, bleed: 1, breeding: -1 },
    curvedHorn: { charge: 1, breeding: -1 },
    straightHorn: { bleed: 1, breeding: -1 },
    wideHorn: { breeding: -1 },
    scales: { hp: 1, poisonRes: 1, maxSpeed: -1, accel: -1 },
    thickSkin: { hp: 1, metabolism: -1 },
    fur: { hp: 1, coldRes: 1, mudRes: -1, heatRes: -1 },
    bodySize: { hp: 2, maxSpeed: -1, accel: -1 },
    stomachUp: { stomach: 1, poisonRes: 1, stamina: -1 },
    poison: { poisonRes: 1, breeding: -2, metabolism: -1 },
    adaptation: { hp: -1 },
    hooves: { stamina: 1, stealth: 1, maxSpeed: -1, digestion: -1 },
    sweat: { metabolism: 1, heatRes: 1, coldRes: -1 },
    pheromone: { breeding: 1, stealth: -1 },
    eyes: { metabolism: -1 },
    nose: { smell: 1, poisonRes: -1 },
    ears: { hearing: 1, accel: -1 }
  };
  assert.strictEqual(L.UPGRADES.length, 19);
  L.UPGRADES.forEach(u => assert.deepStrictEqual(u.effects, expected[u.id], u.id));
});

test('強化は3回まで', () => {
  let up = {};
  for (let i = 0; i < 3; i++) { up = L.takeUpgrade(up, 'legs'); assert.ok(up); }
  assert.strictEqual(L.canTake(up, 'legs').ok, false);
  assert.strictEqual(L.canTake(up, 'legs').reason, 'maxStacks');
  assert.strictEqual(L.takeUpgrade(up, 'legs'), null);
});

test('能力が1を下回る強化は取れない', () => {
  // 繁殖を下げる強化を積む: 牙×3 + 曲がったツノ×2 で繁殖レベル0になるはず
  let up = {};
  up = L.takeUpgrade(up, 'fangs'); up = L.takeUpgrade(up, 'fangs'); up = L.takeUpgrade(up, 'fangs');
  up = L.takeUpgrade(up, 'curvedHorn');
  assert.strictEqual(L.computeLevels(up).breeding, 1);
  const res = L.canTake(up, 'curvedHorn'); // 繁殖 1 -> 0 になる
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.reason, 'belowMin');
  assert.strictEqual(res.stat, 'breeding');
  // 毒は繁殖-2なので繁殖1からは絶対に取れない
  assert.strictEqual(L.canTake(up, 'poison').ok, false);
});

test('強化の取り消し', () => {
  let up = L.takeUpgrade({}, 'fur');
  up = L.removeUpgrade(up, 'fur');
  assert.deepStrictEqual(up, {});
  assert.strictEqual(L.removeUpgrade(up, 'fur'), null);
});

test('代謝レベルが高いほど移動コストが安い / 繁殖レベルが高いほど繁殖が安い', () => {
  const base = L.derived({});
  const sweat = L.derived({ sweat: 1 });       // 代謝+1
  const thick = L.derived({ thickSkin: 1 });   // 代謝-1
  assert.ok(sweat.moveFoodCost < base.moveFoodCost);
  assert.ok(thick.moveFoodCost > base.moveFoodCost);
  const phero = L.derived({ pheromone: 1 });   // 繁殖+1
  const fangs = L.derived({ fangs: 1 });       // 繁殖-1
  assert.ok(phero.breedingCost < base.breedingCost);
  assert.ok(fangs.breedingCost > base.breedingCost);
});

test('派生効果: 毒攻撃・視野・適応・スタン・体格サイズ', () => {
  assert.strictEqual(L.derived({}).poisonDps, 0);
  assert.ok(L.derived({ poison: 2 }).poisonDps > L.derived({ poison: 1 }).poisonDps);
  assert.ok(L.derived({ eyes: 1 }).visionRange > L.derived({}).visionRange);
  assert.ok(L.derived({ adaptation: 1 }).xpMultiplier > 1);
  assert.strictEqual(L.derived({ wideHorn: 1 }).chargeStun, true);
  assert.strictEqual(L.derived({}).chargeStun, false);
  assert.ok(L.derived({ bodySize: 3 }).sizeScale > L.derived({ bodySize: 1 }).sizeScale);
});

test('個体数: 倒すと+1、倒されると-1、逃げると-0.3', () => {
  let pops = { A: 5, B: 5 };
  pops = L.applyKill(pops, 'A', 'B');
  assert.strictEqual(pops.A, 6);
  assert.strictEqual(pops.B, 4);
  pops = L.applyEscape(pops, 'B');
  assert.ok(Math.abs(pops.B - 3.7) < 1e-9);
  // 0未満にはならない
  pops = L.applyKill({ A: 0, B: 0 }, 'A', 'B');
  assert.strictEqual(pops.B, 0);
});

test('肉のエネルギーは体格・筋肉（脚力）で増える', () => {
  const base = L.meatEnergy({});
  assert.ok(L.meatEnergy({ bodySize: 1 }) > base);
  assert.ok(L.meatEnergy({ bodySize: 3 }) > L.meatEnergy({ bodySize: 1 }));
  assert.ok(L.meatEnergy({ legs: 2 }) > base);
  assert.ok(L.meatEnergy({ bodySize: 2, legs: 2 }) > L.meatEnergy({ bodySize: 2 }));
});

test('ランダム育成ルートは常に有効（全能力1以上・各3回まで）', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const rng = L.mulberry32(seed * 7919);
    const up = L.randomBuild(rng, 14);
    const levels = L.computeLevels(up);
    L.STATS.forEach(s => assert.ok(levels[s.key] >= 1, `${s.key}=${levels[s.key]}`));
    Object.values(up).forEach(v => assert.ok(v <= 3));
  }
});

test('繁殖3択は取れる強化だけを返す', () => {
  const up = { legs: 3 };
  const choices = L.breedingChoices(up, L.mulberry32(42), 3);
  assert.strictEqual(choices.length, 3);
  choices.forEach(u => assert.ok(L.canTake(up, u.id).ok, u.id));
  assert.ok(!choices.some(u => u.id === 'legs'));
});

test('ネット受信データの検証（不正値は落とす）', () => {
  assert.deepStrictEqual(L.sanitizeUpgrades(null), {});
  assert.deepStrictEqual(L.sanitizeUpgrades({ legs: 99 }), { legs: 3 });
  assert.deepStrictEqual(L.sanitizeUpgrades({ legs: 'x', unknown: 2, fur: 1.7 }), { fur: 1 });
  const bad = L.sanitizeUpgrades({ fangs: 3, curvedHorn: 3, poison: 3 });
  const levels = L.computeLevels(bad);
  L.STATS.forEach(s => assert.ok(levels[s.key] >= 1, s.key));
});

test('同じシードは同じ乱数列', () => {
  const a = L.mulberry32(L.hashSeed('geneticer'));
  const b = L.mulberry32(L.hashSeed('geneticer'));
  for (let i = 0; i < 5; i++) assert.strictEqual(a(), b());
});

console.log(`\n${passed} tests passed`);
