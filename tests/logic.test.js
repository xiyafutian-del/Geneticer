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

test('個体数: 倒すと+1、倒されると-1、逃げ切っても変わらない（2026-12-23廃止）', () => {
  let pops = { A: 5, B: 5 };
  pops = L.applyKill(pops, 'A', 'B');
  assert.strictEqual(pops.A, 6);
  assert.strictEqual(pops.B, 4);
  pops = L.applyEscape(pops, 'B');
  assert.strictEqual(pops.B, 4); // 逃げ切りの減少は廃止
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

test('バランス調整: 基礎速度2倍・加速度+50%・スタミナ1/5・突進速度アップ', () => {
  const d = L.derived({});
  // 旧: maxSpeed定数2.2 / accel定数0.9 / stamina定数18 / dashSpeedMul1.75
  assert.strictEqual(C.statConstants.maxSpeed, 4.4);
  assert.strictEqual(C.statConstants.accel, 1.35);
  assert.strictEqual(C.statConstants.stamina, 3.6);
  assert.ok(Math.abs(d.maxSpeed - 4.4 * Math.pow(1.2, 5)) < 1e-9);
  assert.ok(Math.abs(d.staminaMax - 3.6 * Math.pow(1.2, 5)) < 1e-9);
  assert.strictEqual(C.dashSpeedMul, 2.6);
  // 突進は満タンスタミナで1秒以上は続く（即空にはならない）
  assert.ok(d.staminaMax / C.dashStaminaDrain > 1);
  assert.ok(d.staminaMax / C.dashStaminaDrain < 2.5);
});

test('マップ: 縦横2倍（192タイル）で障害物密度が大幅に低い', () => {
  global.GEN_CONFIG = C;
  global.GEN_LOGIC = L;
  require('../js/map.js');
  const MAP = global.GEN_MAP;
  assert.strictEqual(C.mapTiles, 192);
  const m = MAP.generate(C.defaultSeed);
  assert.strictEqual(m.N, 192);
  assert.strictEqual(m.half * 2, 384); // 旧192の2倍
  // 旧密度は約14.1個/1000平方unit。新密度はその1/3以下
  const density = m.obstacles.length / Math.pow(m.half * 2, 2) * 1000;
  assert.ok(density < 14.1 / 3, `density=${density}`);
  // 全バイオームが出る
  const seen = new Set(m.biome);
  for (let b = 0; b <= 7; b++) assert.ok(seen.has(b), `biome ${b}`);
  // 同じシードは同じマップ
  const m2 = MAP.generate(C.defaultSeed);
  assert.strictEqual(m2.obstacles.length, m.obstacles.length);
  assert.deepStrictEqual(Array.from(m2.biome), Array.from(m.biome));
});

test('死亡: 同じ世代で再開し、3回死んだら1世代前に戻る', () => {
  let state = L.normalizePlayerState(null);
  assert.strictEqual(state.generation, 1);
  state = L.recordBreeding(state, { legs: 1 }); // 第2世代
  state = L.recordBreeding(state, { legs: 1, tail: 1 }); // 第3世代
  assert.strictEqual(state.generation, 3);
  assert.strictEqual(state.history.length, 2);
  let r = L.applyPlayerDeath(state);
  assert.strictEqual(r.reverted, false);
  assert.strictEqual(r.state.generation, 3);
  assert.strictEqual(r.state.deaths, 1);
  assert.deepStrictEqual(r.state.upgrades, { legs: 1, tail: 1 });
  r = L.applyPlayerDeath(r.state);
  assert.strictEqual(r.state.deaths, 2);
  r = L.applyPlayerDeath(r.state); // 3回目
  assert.strictEqual(r.reverted, true);
  assert.strictEqual(r.state.generation, 2);
  assert.deepStrictEqual(r.state.upgrades, { legs: 1 });
  assert.strictEqual(r.state.deaths, 0);
  assert.strictEqual(r.state.history.length, 1);
  // 第1世代で履歴が無い場合はそのまま第1世代・死亡回数リセット
  let s1 = L.normalizePlayerState(null);
  s1 = L.applyPlayerDeath(s1).state;
  s1 = L.applyPlayerDeath(s1).state;
  const r1 = L.applyPlayerDeath(s1);
  assert.strictEqual(r1.reverted, false);
  assert.strictEqual(r1.state.generation, 1);
  assert.strictEqual(r1.state.deaths, 0);
  // 保存データの検証
  const bad = L.normalizePlayerState({ generation: 'x', upgrades: { legs: 99 }, deaths: 9, history: 'x' });
  assert.strictEqual(bad.generation, 1);
  assert.deepStrictEqual(bad.upgrades, { legs: 3 });
  assert.strictEqual(bad.deaths, 2);
  assert.deepStrictEqual(bad.history, []);
});

test('噛み付きホーミング: 前方の相手へ向き直って踏み込む', () => {
  const attacker = { x: 0, z: 0, angle: 0 };
  const front = { x: 3, z: 1, alive: true };
  const behind = { x: -3, z: 0, alive: true };
  const far = { x: 30, z: 0, alive: true };
  const h = L.biteHoming(attacker, [behind, far, front], 6, 1.05);
  assert.ok(h);
  assert.strictEqual(h.target, front);
  assert.ok(h.turn > 0 && h.turn <= C.biteHomingTurnMax); // 相手方向へ、ただし上限まで
  assert.ok(h.lunge > 0 && h.lunge <= C.biteHomingLungeMax);
  // 後ろ・遠くの相手だけならホーミングしない
  assert.strictEqual(L.biteHoming(attacker, [behind, far], 6, 1.05), null);
  // 死んだ相手は対象外
  assert.strictEqual(L.biteHoming(attacker, [{ x: 2, z: 0, alive: false }], 6, 1.05), null);
});


test('自動バランス調整シミュレータ: 同じシードで決定的に動く', () => {
  const sim = require('../tools/balance-sim.js');
  const opts = { seed: 'smoke', scale: 0.02, only: 'escape' };
  const a = sim.runSim(opts);
  const b = sim.runSim(opts);
  assert.strictEqual(a.escape.baselineVsBaseline.escapeRate,
                     b.escape.baselineVsBaseline.escapeRate);
  assert.ok(a.escape.baselineVsBaseline.runs >= 1);
  // 固定指定の定数は自動調整で変えていない
  assert.strictEqual(C.statConstants.maxSpeed, 4.4);
  assert.strictEqual(C.statConstants.accel, 1.35);
  assert.strictEqual(C.statConstants.stamina, 3.6);
  assert.strictEqual(C.dashSpeedMul, 2.6);
  assert.strictEqual(C.mapTiles, 192);
});

console.log(`\n${passed} tests passed`);
