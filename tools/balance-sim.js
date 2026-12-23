#!/usr/bin/env node
// Geneticer 自動テストプレイ / バランス調整シミュレータ
//
// 使い方:
//   node tools/balance-sim.js                 フル実行（決定的、同じシード=同じ結果）
//   node tools/balance-sim.js --quick         少ない試行数で高速実行
//   node tools/balance-sim.js --seed 123      シード変更
//   node tools/balance-sim.js --only combat   survival|combat|escape|ecosystem
//   node tools/balance-sim.js --json          JSON出力
//   node tools/balance-sim.js --set breedingCostBase=19.5 --set statConstants.hp=20
//                                             定数を上書きして試す（config.jsは変更しない）
//
// ゲーム本体と共有するもの（正確な式）:
//   js/config.js の全定数、js/logic.js の能力値・強化・派生値・肉エネルギー・
//   個体数・噛み付きホーミング・ランダム育成、js/map.js の実マップ生成。
//   移動・代謝・食料/水分・出血/毒/突進/スタン・食べる/飲む・AI判断しきい値は
//   js/game.js の式をそのまま移植している。
// 簡略化しているもの:
//   視界の遮蔽（AIは近くの相手・食料を「知っている」）、障害物は衝突のみで
//   経路探索なし、決闘は障害物のない平原、オンライン/人間の操作感は対象外。
'use strict';

const C = require('../js/config.js');
const L = require('../js/logic.js');
global.GEN_CONFIG = C;
global.GEN_LOGIC = L;
require('../js/map.js');
const MAP = global.GEN_MAP;

// ---------- 小道具 ----------
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function dist2(ax, az, bx, bz) { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function turnToward(angle, desired, maxTurn) {
  return angle + clamp(angleDiff(desired, angle), -maxTurn, maxTurn);
}
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function quantile(xs, q) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)];
}
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
function round(x, d) {
  if (x == null || !isFinite(x)) return x;
  const p = Math.pow(10, d == null ? 2 : d);
  return Math.round(x * p) / p;
}
function summarize(xs) {
  return { n: xs.length, median: round(median(xs), 1), p25: round(quantile(xs, 0.25), 1),
           p75: round(quantile(xs, 0.75), 1), mean: round(mean(xs), 1) };
}
function strengthOf(d) { // game.js strength() と同じ
  return d.hpMax + d.bleedDps * 9 + d.chargeDamage * 2.2 + d.sizeScale * 12 + d.poisonDps * 7;
}

// ---------- 生き物 ----------
let nextId = 1;
function makeCreature(upgrades, x, z, rng, opts) {
  opts = opts || {};
  const c = {
    id: nextId++, upgrades: Object.assign({}, upgrades || {}),
    lineageId: opts.lineageId || null, role: opts.role || 'ai',
    x, z, angle: rng() * Math.PI * 2, speed: 0, knockX: 0, knockZ: 0,
    generation: opts.generation || 1, xp: 0, kills: 0, breeds: 0, alive: true,
    bleed: { dps: 0, timer: 0, src: null }, poison: { dps: 0, timer: 0, src: null },
    stunTimer: 0, biteCooldown: 0, chargeCooldown: 0, dashing: false,
    lastAttacker: null, lastDamageAt: -99, lastDamageCause: null,
    fleeingFrom: null, fleeSince: 0, escapeCounted: false, escaped: false,
    ai: { state: 'wander', tx: x, tz: z, decideAt: rng() * 0.35, targetId: null, foodTarget: null, waterTarget: null },
    derived: null, hp: 1, food: 1, water: C.waterMax, stamina: 1,
    stats: { eatenEnergy: 0, grassEnergy: 0, meatEnergy: 0, eatTime: 0, drinkTime: 0,
             drinkSessions: 0, wasDrinking: false, thirstTime: 0, starveTime: 0,
             dmgBite: 0, dmgBleed: 0, dmgCharge: 0, dmgPoison: 0, firstBreedAt: null, heatDamageTaken: 0, coldDamageTaken: 0 }
  };
  c.derived = L.derived(c.upgrades);
  c.hp = c.derived.hpMax;
  c.food = c.derived.foodMax * 0.8;
  c.water = C.waterMax * 0.85;
  c.stamina = c.derived.staminaMax;
  return c;
}
function refreshDerived(c) {
  c.derived = L.derived(c.upgrades);
  c.hp = clamp(c.hp, 0, c.derived.hpMax);
  c.food = clamp(c.food, 0, c.derived.foodMax);
  c.stamina = clamp(c.stamina, 0, c.derived.staminaMax);
}
function radiusOf(c) { return 0.75 * c.derived.sizeScale; }

// ---------- ワールド ----------
function makeWorld(rng, opts) {
  opts = opts || {};
  const world = {
    rng, t: 0, creatures: [], foods: [], lineages: {}, // id -> {id, build, pop}
    map: opts.map || null, arena: !!opts.arena, half: opts.half || 192,
    deaths: { combat: 0, bleed: 0, poison: 0, starvation: 0, environment: 0, other: 0 },
    deathLog: [], spawnQueue: [], maintainCount: 0, onDeath: null,
    waterPoints: [], obstacleGrid: {}
  };
  if (world.map) {
    const m = world.map;
    for (let wy = 0; wy < m.N; wy += 2) for (let wx = 0; wx < m.N; wx += 2) {
      const b = m.biome[wy * m.N + wx];
      if (b === MAP.BIOME.RIVER || b === MAP.BIOME.POND) world.waterPoints.push(m.tileToWorld(wx, wy));
    }
    for (const o of m.obstacles) {
      const k = Math.floor(o.x / 8) + ',' + Math.floor(o.z / 8);
      (world.obstacleGrid[k] = world.obstacleGrid[k] || []).push(o);
    }
    world.half = m.half;
  }
  return world;
}
function biomeAt(world, x, z) {
  return world.map ? world.map.biomeAt(x, z) : MAP.BIOME.PLAIN;
}
function biomeSpeedMul(world, c) { // game.js と同じ
  const b = biomeAt(world, c.x, c.z);
  if (b === MAP.BIOME.MUD) return 1 - (1 - C.mudSlowMul) * clamp(c.derived.mudFactor, 0.25, 1.6);
  if (b === MAP.BIOME.RIVER || b === MAP.BIOME.POND) return 0.62;
  if (b === MAP.BIOME.MOUNTAIN) return 0.78;
  if (b === MAP.BIOME.FOREST) return 0.92;
  return 1;
}
function spawnGrass(world, item) {
  const p = world.map.randomPoint(world.rng,
    [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH, MAP.BIOME.MUD]);
  item.x = p.x; item.z = p.z;
  item.energy = item.maxEnergy = C.grassEnergyMin + world.rng() * (C.grassEnergyMax - C.grassEnergyMin);
  item.respawnAt = 0;
}
function initGrass(world) {
  for (let i = 0; i < C.grassCount; i++) {
    const g = { type: 'grass', x: 0, z: 0, energy: 0, maxEnergy: 1, respawnAt: 0 };
    spawnGrass(world, g);
    world.foods.push(g);
  }
}
function nearestFood(world, c, maxDist, type) {
  let best = null, bestD = maxDist * maxDist;
  for (const f of world.foods) {
    if (f.energy <= 0.05) continue;
    if (type && f.type !== type) continue;
    const d = dist2(c.x, c.z, f.x, f.z);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best;
}
function nearestWater(world, c) {
  let best = null, bestD = Infinity;
  for (const p of world.waterPoints) {
    const d = dist2(c.x, c.z, p.x, p.z);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
function nearestOther(world, c, maxDist) {
  let best = null, bestD = maxDist * maxDist;
  for (const t of world.creatures) {
    if (t === c || !t.alive) continue;
    const d = dist2(c.x, c.z, t.x, t.z);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}
function findById(world, id) {
  for (const c of world.creatures) if (c.id === id) return c;
  return null;
}

// ---------- 移動・生存（game.js の式を移植） ----------
function moveCreature(world, c, dt, moveNorm, dashing) {
  const d = c.derived;
  let targetSpeed = d.maxSpeed * moveNorm * biomeSpeedMul(world, c);
  if (dashing && c.stamina > 0.15) targetSpeed *= C.dashSpeedMul;
  if (c.stunTimer > 0) targetSpeed = 0;
  const accel = 14 + d.turnRate * 5;
  c.speed += clamp(targetSpeed - c.speed, -accel * dt, accel * dt);
  const estSpeed = Math.abs(c.speed) + Math.hypot(c.knockX, c.knockZ);
  const steps = Math.max(1, Math.min(12, Math.ceil(estSpeed * dt / 0.35)));
  const sdt = dt / steps;
  for (let step = 0; step < steps; step++) {
    const vx = Math.cos(c.angle) * c.speed + c.knockX;
    const vz = Math.sin(c.angle) * c.speed + c.knockZ;
    const decay = Math.pow(0.02, sdt);
    c.knockX *= decay; c.knockZ *= decay;
    const nx = c.x + vx * sdt, nz = c.z + vz * sdt;
    if (!world.map || !world.map.isSea(nx, nz)) { c.x = nx; c.z = nz; }
    else if (!world.map.isSea(nx, c.z)) c.x = nx;
    else if (!world.map.isSea(c.x, nz)) c.z = nz;
    c.x = clamp(c.x, -world.half + 2, world.half - 2);
    c.z = clamp(c.z, -world.half + 2, world.half - 2);
    if (world.map) {
      const gx = Math.floor(c.x / 8), gz = Math.floor(c.z / 8);
      for (let ax = gx - 1; ax <= gx + 1; ax++) for (let az = gz - 1; az <= gz + 1; az++) {
        const cell = world.obstacleGrid[ax + ',' + az];
        if (!cell) continue;
        for (const o of cell) {
          const rr = o.r + radiusOf(c) * 0.8;
          const dd = dist2(c.x, c.z, o.x, o.z);
          if (dd < rr * rr && dd > 0.0001) {
            const dist = Math.sqrt(dd);
            c.x = o.x + (c.x - o.x) / dist * rr;
            c.z = o.z + (c.z - o.z) / dist * rr;
          }
        }
      }
    }
  }
  const moveAmount = Math.abs(c.speed) / Math.max(1, d.maxSpeed);
  if (moveAmount > 0.03) {
    c.food -= d.moveFoodCost * moveAmount * (dashing ? C.dashFoodCostMul : 1) * dt;
  }
  c.dashing = !!(dashing && moveNorm > 0.1 && c.speed > d.maxSpeed * 0.7);
  if (c.dashing) c.stamina -= C.dashStaminaDrain * dt;
}
function applyDamage(world, target, amount, source, cause) {
  if (!target.alive || amount <= 0) return;
  target.hp -= amount;
  target.lastDamageCause = cause || 'combat';
  if (source && source !== target) {
    target.lastAttacker = source;
    target.lastDamageAt = world.t;
    if (cause === 'bite') source.stats.dmgBite += amount;
    else if (cause === 'bleed') source.stats.dmgBleed += amount;
    else if (cause === 'charge') source.stats.dmgCharge += amount;
    else if (cause === 'poison') source.stats.dmgPoison += amount;
    // game.js の反応: 強い相手からは逃げ、そうでなければ反撃
    if (target.role === 'ai' || target.role === 'prey') {
      if (strengthOf(source.derived) > strengthOf(target.derived) * 0.92) {
        target.ai.state = 'flee';
        target.fleeingFrom = source.id;
        target.fleeSince = world.t;
        target.escapeCounted = false;
      } else {
        target.ai.state = 'chase';
        target.ai.targetId = source.id;
      }
    }
  }
  if (target.hp <= 0 && target.alive) die(world, target);
}
function die(world, c) {
  if (!c.alive) return;
  c.alive = false;
  c.hp = 0;
  const killer = (c.lastAttacker && c.lastAttacker.alive) ? c.lastAttacker : null;
  const cause = c.lastDamageCause === 'starvation' ? 'starvation'
    : c.lastDamageCause === 'environment' ? 'environment'
    : c.lastDamageCause === 'bleed' ? 'bleed'
    : c.lastDamageCause === 'poison' ? 'poison'
    : (c.lastDamageCause === 'bite' || c.lastDamageCause === 'charge' || killer) ? 'combat' : 'other';
  world.deaths[cause]++;
  world.deathLog.push({ t: world.t, cause, lineageId: c.lineageId, killerLineage: killer ? killer.lineageId : null });
  // 個体数: 倒した系統+1 / 倒された系統-1（逃げ切りは不変）
  if (Object.keys(world.lineages).length) {
    const pops = {};
    for (const id of Object.keys(world.lineages)) pops[id] = world.lineages[id].pop;
    const killerLin = (killer && killer.lineageId !== c.lineageId) ? killer.lineageId : null;
    // 仕様は「倒したら+1 / 倒されたら-1」。餓死・環境死など倒されていない死では個体数は減らない
    // （従来は全ての死で-1だったため、個体数総量が減り続けて系統が崩壊していた）
    const next = killerLin ? L.applyKill(pops, killerLin, c.lineageId) : pops;
    for (const id of Object.keys(world.lineages)) world.lineages[id].pop = next[id];
  }
  if (world.map) {
    world.foods.push({ type: 'meat', x: c.x, z: c.z, energy: L.meatEnergy(c.upgrades),
                       maxEnergy: L.meatEnergy(c.upgrades), expiresAt: world.t + 120, respawnAt: 0 });
  }
  if (killer) {
    killer.kills++;
    killer.xp += C.xpPerKill * killer.derived.xpMultiplier;
    if (world.maintainCount && world.creatures.filter(x => x.alive).length < C.mobCount + 8 &&
        world.rng() < C.killExtraSpawnChance) {
      world.spawnQueue.push({ at: world.t + 0.1, nearX: killer.x, nearZ: killer.z, lineageId: killer.lineageId });
    }
  }
  if (world.maintainCount) {
    world.spawnQueue.push({ at: world.t + 4 + world.rng() * 5, replacement: true });
  }
  if (world.onDeath) world.onDeath(c, killer, cause);
}
function survivalTick(world, c, dt) {
  const d = c.derived;
  c.water -= C.waterDrainPerSec * dt;
  c.food -= C.baseFoodDrain * dt;
  if (c.food <= 0) {
    c.food = 0; c.stats.starveTime += dt;
    c.lastDamageCause = 'starvation';
    c.hp -= C.starveHpDrain * dt;
  }
  if (c.water <= 0) {
    c.water = 0; c.stats.thirstTime += dt;
    c.stamina -= C.thirstStaminaDrain * dt;
  } else if (!c.dashing && c.stamina < d.staminaMax) {
    c.stamina += C.staminaRegen * dt;
  }
  c.stamina = clamp(c.stamina, 0, d.staminaMax);
  c.water = clamp(c.water, 0, C.waterMax);
  c.food = clamp(c.food, 0, d.foodMax);
  if (world.map) {
    const b = biomeAt(world, c.x, c.z);
    if (b === MAP.BIOME.MOUNTAIN) {
      c.lastDamageCause = 'environment';
      const dmg = C.coldDamage * d.coldFactor * dt;
      c.hp -= dmg; c.stats.coldDamageTaken += dmg;
    } else if (b === MAP.BIOME.PLAIN || b === MAP.BIOME.BEACH) {
      c.lastDamageCause = 'environment';
      const dmg = C.heatDamage * d.heatFactor * dt * C.heatDamageFactor;
      c.hp -= dmg; c.stats.heatDamageTaken += dmg;
    }
  }
  if (c.food > d.foodMax * 0.5 && c.water > C.waterMax * 0.5 && c.hp > 0) {
    c.hp = Math.min(d.hpMax, c.hp + C.hpRegen * dt);
  }
  if (c.bleed.timer > 0) { c.bleed.timer -= dt; applyDamage(world, c, c.bleed.dps * dt, c.bleed.src, 'bleed'); }
  if (!c.alive) return;
  if (c.poison.timer > 0) {
    c.poison.timer -= dt;
    applyDamage(world, c, c.poison.dps * d.poisonFactor * dt, c.poison.src, 'poison');
  }
  if (c.stunTimer > 0) c.stunTimer -= dt;
  if (c.biteCooldown > 0) c.biteCooldown -= dt;
  if (c.chargeCooldown > 0) c.chargeCooldown -= dt;
  if (c.hp <= 0 && c.alive) die(world, c);
}
function tryBite(world, c) {
  if (c.biteCooldown > 0 || c.stunTimer > 0 || !c.alive) return;
  c.biteCooldown = C.biteCooldown;
  let range = 2.5 * c.derived.sizeScale + 0.6;
  const targets = world.creatures.filter(t => t !== c && t.alive);
  const homing = L.biteHoming(c, targets, range + 2.6, 1.05);
  if (homing) {
    c.angle += homing.turn;
    const lx = c.x + Math.cos(homing.angle) * homing.lunge;
    const lz = c.z + Math.sin(homing.angle) * homing.lunge;
    if (!world.map || !world.map.isSea(lx, lz)) { c.x = lx; c.z = lz; }
    c.knockX += Math.cos(homing.angle) * 2.4;
    c.knockZ += Math.sin(homing.angle) * 2.4;
    range += 0.7;
  }
  for (const t of targets) {
    const rr = range + radiusOf(t);
    if (dist2(c.x, c.z, t.x, t.z) > rr * rr) continue;
    const ang = Math.atan2(t.z - c.z, t.x - c.x);
    if (Math.abs(angleDiff(ang, c.angle)) > 1.25) continue;
    t.bleed = { dps: Math.max(t.bleed.dps, c.derived.bleedDps), timer: C.bleedDuration, src: c };
    if (c.derived.poisonDps > 0) {
      t.poison = { dps: Math.max(t.poison.dps, c.derived.poisonDps), timer: C.poisonDuration, src: c };
    }
    applyDamage(world, t, c.derived.bleedDps * C.biteDirectMul, c, 'bite');
  }
}
function chargeHit(world, c, t) {
  if (c.chargeCooldown > 0) return;
  c.chargeCooldown = C.chargeCooldown;
  const kb = C.chargeKnockbackBase + c.derived.chargeDamage * C.chargeKnockbackPerDamage;
  t.knockX += Math.cos(c.angle) * kb;
  t.knockZ += Math.sin(c.angle) * kb;
  if (c.derived.chargeStun) t.stunTimer = Math.max(t.stunTimer, C.stunDuration);
  applyDamage(world, t, c.derived.chargeDamage, c, 'charge');
}
function checkChargeContacts(world, c, dashing) {
  if (!dashing || c.speed < c.derived.maxSpeed * 1.05) return;
  for (const t of world.creatures) {
    if (t === c || !t.alive) continue;
    const rr = radiusOf(c) + radiusOf(t) + 0.25;
    if (dist2(c.x, c.z, t.x, t.z) < rr * rr) chargeHit(world, c, t);
  }
}
function eatTick(world, c, dt, preferDrink) {
  const food = nearestFood(world, c, 2.6 * c.derived.sizeScale + 0.8);
  const canDrink = world.map ? world.map.nearWater(c.x, c.z) : false;
  const wantDrink = canDrink && (preferDrink || c.water < 35 || !food);
  let action = null;
  if (wantDrink && c.water < C.waterMax) {
    c.water = Math.min(C.waterMax, c.water + C.drinkRate * dt);
    action = 'drink';
  } else if (food && c.food < c.derived.foodMax) {
    const eaten = Math.min(c.derived.digestionRate * dt, food.energy,
      (c.derived.foodMax - c.food) / C.foodGainPerEnergy);
    if (eaten > 0) {
      food.energy -= eaten;
      c.food += eaten * C.foodGainPerEnergy;
      c.water += eaten * C.waterGainPerEnergy;
      c.xp += eaten * C.xpPerEnergy * c.derived.xpMultiplier;
      c.stats.eatenEnergy += eaten;
      if (food.type === 'grass') c.stats.grassEnergy += eaten; else c.stats.meatEnergy += eaten;
      if (food.energy <= 0.05) {
        if (food.type === 'grass') food.respawnAt = world.t + 18 + world.rng() * 20;
        else world.foods.splice(world.foods.indexOf(food), 1);
      }
      action = 'eat';
    }
  } else if (canDrink && c.water < C.waterMax) {
    c.water = Math.min(C.waterMax, c.water + C.drinkRate * dt);
    action = 'drink';
  }
  if (action === 'eat') c.stats.eatTime += dt;
  if (action === 'drink') {
    c.stats.drinkTime += dt;
    if (!c.stats.wasDrinking) c.stats.drinkSessions++;
  }
  c.stats.wasDrinking = action === 'drink';
  return action;
}

// ---------- AI（game.js の判断を移植 + プレイヤー代理） ----------
function steerTo(c, tx, tz, dt, speedNorm) {
  const desired = Math.atan2(tz - c.z, tx - c.x);
  c.angle = turnToward(c.angle, desired, c.derived.turnRate * dt);
  const facing = Math.abs(angleDiff(desired, c.angle));
  return speedNorm * clamp(1.15 - facing * 0.55, 0.25, 1);
}
function aiDecide(world, c) {
  const ai = c.ai, rng = world.rng;
  const threat = nearestOther(world, c, 17);
  if (c.hp < c.derived.hpMax * C.aiFleeHpFrac && threat) {
    ai.state = 'flee'; c.fleeingFrom = threat.id; c.fleeSince = world.t; c.escapeCounted = false;
    return;
  }
  if (threat && strengthOf(threat.derived) > strengthOf(c.derived) * C.aiFleeStrongerRatio &&
      dist2(c.x, c.z, threat.x, threat.z) < 144) {
    ai.state = 'flee'; c.fleeingFrom = threat.id; c.fleeSince = world.t; c.escapeCounted = false;
    return;
  }
  if (ai.state === 'drink' && c.water < C.aiDrinkUntil) return;
  if ((ai.state === 'graze' || ai.state === 'eatMeat') &&
      c.food < c.derived.foodMax * C.aiEatUntilFrac && c.water >= C.aiDrinkThreshold) return;
  if (c.water < C.aiDrinkThreshold) { ai.state = 'drink'; return; }
  if (c.food < c.derived.foodMax * C.aiEatFoodFrac) {
    const meat = nearestFood(world, c, 30, 'meat');
    ai.state = meat ? 'eatMeat' : 'graze';
    return;
  }
  const prey = nearestOther(world, c, 20);
  if (prey && strengthOf(prey.derived) < strengthOf(c.derived) * C.aiChaseWeakerRatio &&
      c.food < c.derived.foodMax * C.aiChaseFoodFrac) {
    ai.state = 'chase'; ai.targetId = prey.id;
    return;
  }
  if (ai.state !== 'wander' || rng() < 0.4) {
    ai.state = rng() < 0.45 ? 'graze' : 'wander';
    ai.tx = clamp(c.x + (rng() * 2 - 1) * 30, -world.half + 5, world.half - 5);
    ai.tz = clamp(c.z + (rng() * 2 - 1) * 30, -world.half + 5, world.half - 5);
    if (world.map && world.map.isSea(ai.tx, ai.tz)) { ai.tx = c.x; ai.tz = c.z; }
  }
}
// プレイヤー代理（上手な採食者）: 繁殖を目指して食べ続け、水分が減ったら飲む
function foragerDecide(world, c) {
  const ai = c.ai;
  if (ai.state === 'drink' && c.water < 92) return; // 飲み始めたら満タン近くまで飲む
  if (c.water < 45) { ai.state = 'drink'; return; }
  if (c.water < 80 && world.map && world.map.nearWater(c.x, c.z)) { ai.state = 'drink'; return; }
  if (c.role === 'hunter' && c.hp > c.derived.hpMax * 0.45) {
    const meat = nearestFood(world, c, 40, 'meat');
    if (meat && c.food < c.derived.foodMax * 0.95) { ai.state = 'eatMeat'; return; }
    let prey = null, preyD = Infinity;
    for (const t of world.creatures) {
      if (t === c || !t.alive) continue;
      if (strengthOf(t.derived) > strengthOf(c.derived) * 0.95) continue;
      const d = dist2(c.x, c.z, t.x, t.z);
      if (d < preyD) { preyD = d; prey = t; }
    }
    if (prey) { ai.state = 'chase'; ai.targetId = prey.id; return; }
  }
  ai.state = 'graze';
}
function updateCreature(world, c, dt) {
  if (!c.alive) return;
  const ai = c.ai;
  if (c.role === 'idle') { survivalTick(world, c, dt); return; }
  if (world.t >= ai.decideAt) {
    ai.decideAt = world.t + 0.25 + world.rng() * 0.25;
    if (c.role === 'forager' || c.role === 'hunter') foragerDecide(world, c);
    else if (ai.state !== 'flee' || world.t - c.fleeSince > 2.5) aiDecide(world, c);
  }
  let moveNorm = 0, dashing = false, eating = false;

  // 逃げ切り判定（game.js と同じ。個体数は変わらない）
  if (ai.state === 'flee' && c.fleeingFrom) {
    const pursuer = findById(world, c.fleeingFrom);
    const escaped = !pursuer || !pursuer.alive ||
      dist2(c.x, c.z, pursuer.x, pursuer.z) > C.escapeDistance * C.escapeDistance ||
      (world.t - c.fleeSince > C.escapeTime && world.t - c.lastDamageAt > C.escapeNoDamageTime);
    if (escaped) {
      c.escaped = true;
      ai.state = 'wander';
      c.fleeingFrom = null;
    }
  }

  if (ai.state === 'flee') {
    const threat = c.fleeingFrom ? findById(world, c.fleeingFrom) : nearestOther(world, c, 20);
    if (threat) {
      const away = Math.atan2(c.z - threat.z, c.x - threat.x);
      moveNorm = steerTo(c, c.x + Math.cos(away) * 20, c.z + Math.sin(away) * 20, dt, 1);
      dashing = c.stamina > c.derived.staminaMax * 0.25;
    } else ai.state = 'wander';
  } else if (ai.state === 'chase') {
    const prey = ai.targetId ? findById(world, ai.targetId) : null;
    if (!prey || !prey.alive || (c.role === 'ai' && dist2(c.x, c.z, prey.x, prey.z) > 34 * 34)) {
      ai.state = 'wander';
    } else {
      moveNorm = steerTo(c, prey.x, prey.z, dt, 1);
      const pd = Math.sqrt(dist2(c.x, c.z, prey.x, prey.z));
      dashing = pd > 4 && pd < 16 && c.stamina > c.derived.staminaMax * 0.35;
      if (pd < 2.6 * c.derived.sizeScale + 0.7) tryBite(world, c);
    }
  } else if (ai.state === 'drink') {
    if (!ai.waterTarget || world.rng() < 0.02) ai.waterTarget = nearestWater(world, c);
    const wp = ai.waterTarget;
    if (!wp || c.water > 88) { ai.state = 'wander'; ai.waterTarget = null; }
    else if (world.map && world.map.nearWater(c.x, c.z)) eating = true;
    else moveNorm = steerTo(c, wp.x, wp.z, dt, 0.85);
  } else if (ai.state === 'graze' || ai.state === 'eatMeat') {
    const wantType = ai.state === 'eatMeat' ? 'meat' : (c.role === 'forager' ? 'grass' : null);
    if (!ai.foodTarget || ai.foodTarget.energy <= 0.05 ||
        (wantType && ai.foodTarget.type !== wantType)) {
      ai.foodTarget = nearestFood(world, c, c.role === 'ai' ? 46 : 90, wantType);
    }
    const food = ai.foodTarget;
    const fullAt = c.role === 'ai' ? 0.92 : 0.98;
    if (!food || (c.food > c.derived.foodMax * fullAt && ai.state === 'graze')) {
      // 胃袋が一杯なら歩いて消費する（プレイヤー代理）
      ai.state = 'wander';
      ai.tx = clamp(c.x + (world.rng() * 2 - 1) * 36, -world.half + 5, world.half - 5);
      ai.tz = clamp(c.z + (world.rng() * 2 - 1) * 36, -world.half + 5, world.half - 5);
      if (world.map && world.map.isSea(ai.tx, ai.tz)) { ai.tx = c.x; ai.tz = c.z; }
    } else if (dist2(c.x, c.z, food.x, food.z) < 4.4) {
      eating = true;
      c.angle = turnToward(c.angle, Math.atan2(food.z - c.z, food.x - c.x), c.derived.turnRate * dt);
    } else {
      moveNorm = steerTo(c, food.x, food.z, dt, c.role === 'ai' ? 0.8 : 0.9);
    }
  } else { // wander
    if (dist2(c.x, c.z, ai.tx, ai.tz) < 9) ai.decideAt = 0;
    else moveNorm = steerTo(c, ai.tx, ai.tz, dt, c.role === 'ai' ? 0.55 : 0.85);
  }

  moveCreature(world, c, dt, moveNorm, dashing);
  checkChargeContacts(world, c, dashing);
  if (eating) eatTick(world, c, dt, ai.state === 'drink');
  else c.stats.wasDrinking = false;
  survivalTick(world, c, dt);

  // 繁殖（AIは3択からランダム、88%で強化・12%で取り消し: game.js と同じ）
  if (c.alive && c.xp >= c.derived.breedingCost) {
    c.xp -= c.derived.breedingCost;
    c.generation++;
    c.breeds++;
    if (c.stats.firstBreedAt == null) c.stats.firstBreedAt = world.t;
    if (c.role === 'ai' || c.role === 'prey') {
      const choices = L.breedingChoices(c.upgrades, world.rng, 3);
      if (choices.length && world.rng() < 0.88) {
        c.upgrades = L.takeUpgrade(c.upgrades, choices[Math.floor(world.rng() * choices.length)].id) || c.upgrades;
      } else {
        const ids = Object.keys(c.upgrades);
        if (ids.length) c.upgrades = L.removeUpgrade(c.upgrades, ids[Math.floor(world.rng() * ids.length)]) || c.upgrades;
      }
      refreshDerived(c);
      c.hp = Math.min(c.derived.hpMax, c.hp + c.derived.hpMax * 0.3);
    }
  }
}
function stepWorld(world, dt) {
  world.t += dt;
  // 草の再湧き・肉の腐敗
  for (let i = world.foods.length - 1; i >= 0; i--) {
    const f = world.foods[i];
    if (f.type === 'grass' && f.energy <= 0.05 && f.respawnAt && world.t >= f.respawnAt) spawnGrass(world, f);
    else if (f.type === 'meat' && f.expiresAt && world.t > f.expiresAt) world.foods.splice(i, 1);
  }
  // スポーンキュー（生態系）
  for (let i = world.spawnQueue.length - 1; i >= 0; i--) {
    const q = world.spawnQueue[i];
    if (world.t < q.at) continue;
    world.spawnQueue.splice(i, 1);
    if (q.replacement && world.creatures.filter(x => x.alive).length >= world.maintainCount) continue;
    spawnEcosystemMob(world, q.nearX, q.nearZ, q.lineageId);
  }
  for (const c of world.creatures.slice()) updateCreature(world, c, dt);
  world.creatures = world.creatures.filter(c => c.alive || c.keepCorpse);
}
function mutateBuild(world, build) {
  let up = Object.assign({}, build);
  if (world.rng() < 0.45) {
    const choices = L.breedingChoices(up, world.rng, 1);
    if (choices.length) up = L.takeUpgrade(up, choices[0].id) || up;
  } else if (world.rng() < 0.3) {
    const ids = Object.keys(up);
    if (ids.length) up = L.removeUpgrade(up, ids[Math.floor(world.rng() * ids.length)]) || up;
  }
  return up;
}
function pickLineageWeighted(world) {
  const ids = Object.keys(world.lineages).filter(id => world.lineages[id].pop > 0.05);
  if (!ids.length) return null;
  const total = ids.reduce((s, id) => s + Math.pow(world.lineages[id].pop, C.populationSpawnExponent), 0);
  let roll = world.rng() * total;
  for (const id of ids) {
    roll -= Math.pow(world.lineages[id].pop, C.populationSpawnExponent);
    if (roll <= 0) return world.lineages[id];
  }
  return world.lineages[ids[ids.length - 1]];
}
function spawnEcosystemMob(world, nearX, nearZ, lineageId) {
  const lineage = (lineageId && world.lineages[lineageId] && world.lineages[lineageId].pop > 0.05)
    ? world.lineages[lineageId] : pickLineageWeighted(world);
  if (!lineage) return null;
  let p;
  if (nearX != null) {
    p = { x: clamp(nearX + (world.rng() * 2 - 1) * 14, -world.half + 4, world.half - 4),
          z: clamp(nearZ + (world.rng() * 2 - 1) * 14, -world.half + 4, world.half - 4) };
    if (world.map.isSea(p.x, p.z)) p = world.map.randomPoint(world.rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
  } else {
    p = world.map.randomPoint(world.rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
  }
  const mob = makeCreature(mutateBuild(world, lineage.build), p.x, p.z, world.rng,
    { lineageId: lineage.id, role: 'ai', generation: 1 + Math.floor(world.rng() * 4) });
  world.creatures.push(mob);
  return mob;
}

// ---------- シナリオ1: 生存・経済 ----------
function survivalRun(map, rng, role, maxTime) {
  const world = makeWorld(rng, { map });
  initGrass(world);
  const p = map.randomPoint(rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
  const hero = makeCreature({}, p.x, p.z, rng, { role });
  hero.keepCorpse = true;
  world.creatures.push(hero);
  if (role === 'hunter') {
    for (let i = 0; i < 7; i++) {
      const pp = map.randomPoint(rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
      const prey = makeCreature(L.randomBuild(rng, 2), pp.x, pp.z, rng, { role: 'prey' });
      world.creatures.push(prey);
    }
    world.onDeath = (c) => {
      if (c.role === 'prey') { // 獲物は補充される（狩場の抽象化）
        const pp = map.randomPoint(rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
        world.creatures.push(makeCreature(L.randomBuild(rng, 2), pp.x, pp.z, rng, { role: 'prey' }));
      }
    };
  }
  const dt = 0.2;
  let minFood = 1, minWater = 1;
  while (world.t < maxTime && hero.alive && hero.stats.firstBreedAt == null) {
    stepWorld(world, dt);
    minFood = Math.min(minFood, hero.food / hero.derived.foodMax);
    minWater = Math.min(minWater, hero.water / C.waterMax);
  }
  return {
    bred: hero.stats.firstBreedAt != null, breedTime: hero.stats.firstBreedAt,
    died: !hero.alive,
    deathCause: hero.alive ? null
      : (hero.lastDamageCause === 'bite' || hero.lastDamageCause === 'charge') ? 'combat'
      : hero.lastDamageCause,
    time: world.t, kills: hero.kills, eatenEnergy: hero.stats.eatenEnergy,
    grassEnergy: hero.stats.grassEnergy, meatEnergy: hero.stats.meatEnergy,
    drinkSessions: hero.stats.drinkSessions, thirstTime: hero.stats.thirstTime,
    starveTime: hero.stats.starveTime, minFoodFrac: minFood, minWaterFrac: minWater,
    hpFrac: Math.max(0, hero.hp / hero.derived.hpMax),
    heatDamageTaken: hero.stats.heatDamageTaken, coldDamageTaken: hero.stats.coldDamageTaken
  };
}
function runSurvival(map, baseSeed, scale) {
  const out = {};
  const diets = [
    ['grassOnly', 'forager', Math.round(300 * scale)],
    ['meatHunter', 'hunter', Math.round(200 * scale)],
    ['idle', 'idle', Math.round(60 * scale)]
  ];
  for (const [name, role, runs] of diets) {
    const results = [];
    for (let i = 0; i < runs; i++) {
      const rng = L.mulberry32(L.hashSeed(baseSeed + ':survival:' + name + ':' + i));
      results.push(survivalRun(map, rng, role, role === 'idle' ? 900 : 600));
    }
    const bred = results.filter(r => r.bred);
    const deaths = {};
    for (const r of results) if (r.died) deaths[r.deathCause] = (deaths[r.deathCause] || 0) + 1;
    out[name] = {
      runs, bredRate: round(bred.length / runs, 3), deathRate: round(results.filter(r => r.died).length / runs, 3),
      deathsByCause: deaths,
      timeToFirstBreedSec: summarize(bred.map(r => r.breedTime)),
      drinkSessionsPer10Min: round(mean(results.map(r => r.drinkSessions / Math.max(1, r.time) * 600)), 2),
      thirstSec: summarize(results.map(r => r.thirstTime)),
      starveSec: summarize(results.map(r => r.starveTime)),
      minFoodFrac: round(median(results.map(r => r.minFoodFrac)), 2),
      minWaterFrac: round(median(results.map(r => r.minWaterFrac)), 2),
      killsMedian: median(results.map(r => r.kills)),
      eatenEnergyMedian: round(median(results.map(r => r.eatenEnergy)), 1),
      heatDamageMedian: round(median(results.map(r => r.heatDamageTaken)), 1),
      coldDamageMedian: round(median(results.map(r => r.coldDamageTaken)), 1)
    };
  }
  return out;
}

// ---------- シナリオ2: 戦闘（決闘） ----------
function duel(rng, upgradesA, upgradesB, opts) {
  opts = opts || {};
  const world = makeWorld(rng, { arena: true, half: 90 });
  const startDist = 11 + rng() * 7;
  const a = makeCreature(upgradesA, -startDist / 2, (rng() * 2 - 1) * 3, rng, { role: 'duelist' });
  const b = makeCreature(upgradesB, startDist / 2, (rng() * 2 - 1) * 3, rng, { role: 'duelist' });
  a.angle = (rng() * 2 - 1) * 0.4; b.angle = Math.PI + (rng() * 2 - 1) * 0.4;
  // 個体ごとの腕前・反応のばらつき（決定的AI同士の0%/100%を避ける）
  for (const c of [a, b]) {
    c.skill = { turn: 0.85 + rng() * 0.3, fleeHpFrac: C.aiFleeHpFrac + (rng() * 2 - 1) * 0.08,
                dashStaminaFrac: 0.25 + rng() * 0.25, biteDelay: rng() * 0.3 };
    c.biteCooldown = c.skill.biteDelay;
  }
  a.keepCorpse = b.keepCorpse = true;
  world.creatures.push(a, b);
  const dt = 0.1, maxTime = opts.maxTime || 90;
  // 決闘AI: 追って噛む・突進する。体力32%未満で逃げる（game AIと同じしきい値）
  function duelistAct(c, foe) {
    if (!c.alive || !foe.alive) return;
    const ai = c.ai;
    if (c.hp < c.derived.hpMax * c.skill.fleeHpFrac && ai.state !== 'flee') {
      ai.state = 'flee'; c.fleeingFrom = foe.id; c.fleeSince = world.t; c.escaped = false;
    }
    let moveNorm = 0, dashing = false;
    const turnMul = c.skill.turn;
    const origTurn = c.derived.turnRate;
    c.derived.turnRate = origTurn * turnMul;
    if (ai.state === 'flee') {
      const away = Math.atan2(c.z - foe.z, c.x - foe.x);
      moveNorm = steerTo(c, c.x + Math.cos(away) * 20, c.z + Math.sin(away) * 20, dt, 1);
      dashing = c.stamina > c.derived.staminaMax * 0.2;
      const escaped = dist2(c.x, c.z, foe.x, foe.z) > C.escapeDistance * C.escapeDistance ||
        (world.t - c.fleeSince > C.escapeTime && world.t - c.lastDamageAt > C.escapeNoDamageTime);
      if (escaped) c.escaped = true;
    } else {
      moveNorm = steerTo(c, foe.x, foe.z, dt, 1);
      const pd = Math.sqrt(dist2(c.x, c.z, foe.x, foe.z));
      dashing = pd > 3.5 && pd < 13 && c.stamina > c.derived.staminaMax * c.skill.dashStaminaFrac;
      if (pd < 2.6 * c.derived.sizeScale + 0.7) tryBite(world, c);
    }
    c.derived.turnRate = origTurn;
    moveCreature(world, c, dt, moveNorm, dashing);
    checkChargeContacts(world, c, dashing);
    survivalTick(world, c, dt);
  }
  while (world.t < maxTime && a.alive && b.alive && !a.escaped && !b.escaped) {
    world.t += dt;
    // 順序バイアスを避けるため交互に先攻を入れ替える
    if (Math.floor(world.t / dt) % 2 === 0) { duelistAct(a, b); duelistAct(b, a); }
    else { duelistAct(b, a); duelistAct(a, b); }
  }
  let outcome = 'draw';
  if (!b.alive && a.alive) outcome = 'A';
  else if (!a.alive && b.alive) outcome = 'B';
  else if (a.escaped && !b.escaped) outcome = 'escapeA';
  else if (b.escaped && !a.escaped) outcome = 'escapeB';
  return { outcome, time: world.t,
           dmgA: a.stats.dmgBite + a.stats.dmgBleed + a.stats.dmgCharge + a.stats.dmgPoison,
           dmgB: b.stats.dmgBite + b.stats.dmgBleed + b.stats.dmgCharge + b.stats.dmgPoison,
           chargeDmgA: a.stats.dmgCharge, poisonDmgA: a.stats.dmgPoison,
           bleedDmgA: a.stats.dmgBleed + a.stats.dmgBite };
}
function duelSet(baseSeed, label, makeA, makeB, runs) {
  let winA = 0, winB = 0, escA = 0, escB = 0, draw = 0;
  const killTimes = [], dmgShares = { charge: [], poison: [], bleed: [] };
  for (let i = 0; i < runs; i++) {
    const rng = L.mulberry32(L.hashSeed(baseSeed + ':duel:' + label + ':' + i));
    const r = duel(rng, makeA(rng), makeB(rng));
    if (r.outcome === 'A') { winA++; killTimes.push(r.time); }
    else if (r.outcome === 'B') { winB++; killTimes.push(r.time); }
    else if (r.outcome === 'escapeA') escA++;
    else if (r.outcome === 'escapeB') escB++;
    else draw++;
    const tot = r.dmgA + r.dmgB;
    if (tot > 0) {
      dmgShares.charge.push(r.chargeDmgA / tot);
      dmgShares.poison.push(r.poisonDmgA / tot);
      dmgShares.bleed.push(r.bleedDmgA / tot);
    }
  }
  return {
    runs, winRateA: round(winA / runs, 3), winRateB: round(winB / runs, 3),
    escapeRateA: round(escA / runs, 3), escapeRateB: round(escB / runs, 3),
    drawRate: round(draw / runs, 3),
    // 決着がついた試合でのA勝率
    decisiveWinRateA: (winA + winB) ? round(winA / (winA + winB), 3) : null,
    timeToKillSec: summarize(killTimes),
    dmgShareA: { charge: round(mean(dmgShares.charge), 3),
                 poison: round(mean(dmgShares.poison), 3),
                 bleed: round(mean(dmgShares.bleed), 3) }
  };
}
function runCombat(baseSeed, scale) {
  const perUpgrade = Math.round(120 * scale);
  const vsRandom = Math.round(60 * scale);
  const upgrades = {};
  for (const u of L.UPGRADES) {
    upgrades[u.id] = {};
    for (const stacks of [1, 2, 3]) {
      const up = {}; up[u.id] = stacks;
      upgrades[u.id]['x' + stacks] = duelSet(baseSeed, u.id + 'x' + stacks,
        () => Object.assign({}, up), () => ({}), perUpgrade);
    }
    // 同世代比較: 3積み vs ランダム3ピック（トレードオフ同士の公平な比較）
    const up3 = {}; up3[u.id] = 3;
    upgrades[u.id].x3vsRandom3 = duelSet(baseSeed, u.id + 'x3vsR3',
      () => Object.assign({}, up3), (rng) => L.randomBuild(rng, 3), vsRandom);
  }
  const generations = {};
  for (const gen of [1, 4, 8]) {
    const picks = gen - 1;
    generations['gen' + gen] = duelSet(baseSeed, 'randomGen' + gen,
      (rng) => L.randomBuild(rng, picks), (rng) => L.randomBuild(rng, picks),
      Math.round(300 * scale));
  }
  // 突進1発の割合（同世代で一撃死しないか）
  const chargeFrac = {};
  for (const gen of [1, 4, 8]) {
    const rng = L.mulberry32(L.hashSeed(baseSeed + ':chargefrac:' + gen));
    const fracs = [];
    for (let i = 0; i < 500; i++) {
      const atk = L.derived(L.randomBuild(rng, gen - 1));
      const def = L.derived(L.randomBuild(rng, gen - 1));
      fracs.push(atk.chargeDamage / def.hpMax);
    }
    chargeFrac['gen' + gen] = { median: round(median(fracs), 3), p95: round(quantile(fracs, 0.95), 3) };
  }
  return { perUpgradeRuns: perUpgrade, vsRandomRuns: vsRandom, upgrades, generations, chargeDamageFracOfHp: chargeFrac };
}

// ---------- シナリオ3: 逃走 ----------
function escapeTrial(rng, fleerUp, pursuerUp) {
  const world = makeWorld(rng, { arena: true, half: 140 });
  const fleer = makeCreature(fleerUp, 0, 0, rng, { role: 'duelist' });
  const pursuer = makeCreature(pursuerUp, -6, 0, rng, { role: 'duelist' });
  fleer.hp = fleer.derived.hpMax * 0.3;
  fleer.angle = 0; pursuer.angle = 0;
  fleer.keepCorpse = pursuer.keepCorpse = true;
  world.creatures.push(fleer, pursuer);
  const dt = 0.1;
  let jukeAt = 0, jukeAngle = 0;
  while (world.t < 30 && fleer.alive && pursuer.alive) {
    world.t += dt;
    // 逃げる側: 進路を時々変える（障害物の抽象化）
    if (world.t >= jukeAt) { jukeAt = world.t + 0.8 + rng() * 0.8; jukeAngle = (rng() * 2 - 1) * 0.7; }
    const away = Math.atan2(fleer.z - pursuer.z, fleer.x - pursuer.x) + jukeAngle;
    let mn = steerTo(fleer, fleer.x + Math.cos(away) * 20, fleer.z + Math.sin(away) * 20, dt, 1);
    moveCreature(world, fleer, dt, mn, fleer.stamina > fleer.derived.staminaMax * 0.2);
    survivalTick(world, fleer, dt);
    if (!fleer.alive) break;
    // 追う側
    mn = steerTo(pursuer, fleer.x, fleer.z, dt, 1);
    const pd = Math.sqrt(dist2(pursuer.x, pursuer.z, fleer.x, fleer.z));
    const dashing = pd > 3.5 && pd < 12 && pursuer.stamina > pursuer.derived.staminaMax * 0.45;
    if (pd < 2.6 * pursuer.derived.sizeScale + 0.7) tryBite(world, pursuer);
    moveCreature(world, pursuer, dt, mn, dashing);
    checkChargeContacts(world, pursuer, dashing);
    survivalTick(world, pursuer, dt);
    if (dist2(fleer.x, fleer.z, pursuer.x, pursuer.z) > C.escapeDistance * C.escapeDistance) return 'escaped';
    if (world.t > C.escapeTime && world.t - fleer.lastDamageAt > C.escapeNoDamageTime) return 'escaped';
  }
  return fleer.alive ? 'survived' : 'caught';
}
function runEscape(baseSeed, scale) {
  const sets = [
    ['baselineVsBaseline', {}, {}],
    ['legs3Fleeing', { legs: 3 }, {}],
    ['bodySize3Fleeing', { bodySize: 3 }, {}],
    ['baselineFleeingLegs3', {}, { legs: 3 }]
  ];
  const out = {};
  for (const [name, f, p] of sets) {
    const runs = Math.round(300 * scale);
    let escaped = 0, caught = 0, survived = 0;
    for (let i = 0; i < runs; i++) {
      const rng = L.mulberry32(L.hashSeed(baseSeed + ':escape:' + name + ':' + i));
      const r = escapeTrial(rng, f, p);
      if (r === 'escaped') escaped++; else if (r === 'caught') caught++; else survived++;
    }
    out[name] = { runs, escapeRate: round(escaped / runs, 3),
                  caughtRate: round(caught / runs, 3), survivedRate: round(survived / runs, 3) };
  }
  return out;
}

// ---------- シナリオ4: 生態系 ----------
function ecosystemRun(map, rng, minutes) {
  const world = makeWorld(rng, { map });
  initGrass(world);
  world.maintainCount = C.mobCount;
  const fixed = [
    ['fixed-hunter', { legs: 2, fangs: 1 }],
    ['fixed-tank', { bodySize: 2, scales: 1 }],
    ['fixed-poison', { poison: 1, pheromone: 2 }]
  ];
  for (const [id, build] of fixed) world.lineages[id] = { id, build, pop: 3 };
  for (let i = 0; i < 6; i++) {
    const id = 'wild-' + i;
    world.lineages[id] = { id, build: L.randomBuild(rng, 3 + Math.floor(rng() * 7)), pop: 3 };
  }
  for (let i = 0; i < C.mobCount; i++) spawnEcosystemMob(world);
  const dt = 0.25, totalTime = minutes * 60;
  const snapshots = [];
  let nextSnap = 0;
  while (world.t < totalTime) {
    stepWorld(world, dt);
    if (world.t >= nextSnap) {
      nextSnap += 60;
      const pops = Object.values(world.lineages).map(l => l.pop);
      const total = pops.reduce((a, b) => a + b, 0) || 1;
      snapshots.push({ tMin: Math.round(world.t / 60),
        maxShare: round(Math.max.apply(null, pops) / total, 3),
        aliveLineages: pops.filter(p => p > 0.05).length,
        creatures: world.creatures.filter(c => c.alive).length });
    }
  }
  const lineages = Object.values(world.lineages);
  const totalPop = lineages.reduce((s, l) => s + l.pop, 0) || 1;
  const shares = lineages.map(l => l.pop / totalPop);
  const entropy = -shares.filter(s => s > 0).reduce((s, p) => s + p * Math.log(p), 0);
  const dominant = lineages.slice().sort((a, b) => b.pop - a.pop)[0];
  const alive = world.creatures.filter(c => c.alive);
  const traitAvg = {};
  for (const u of L.UPGRADES) {
    traitAvg[u.id] = round(mean(alive.map(c => L.stacksOf(c.upgrades, u.id))), 2);
  }
  const totalDeaths = Object.values(world.deaths).reduce((a, b) => a + b, 0);
  return {
    minutes, finalPops: Object.fromEntries(lineages.map(l => [l.id, round(l.pop, 1)])),
    maxShare: round(Math.max.apply(null, shares), 3),
    extinctLineages: lineages.filter(l => l.pop <= 0.05).length,
    lineageCount: lineages.length,
    effectiveLineages: round(Math.exp(entropy), 2),
    dominant: { id: dominant.id, build: dominant.build, share: round(dominant.pop / totalPop, 3) },
    deaths: world.deaths, totalDeaths,
    combatDeathShare: totalDeaths ? round((world.deaths.combat + world.deaths.bleed + world.deaths.poison) / totalDeaths, 3) : null,
    starvationDeathShare: totalDeaths ? round(world.deaths.starvation / totalDeaths, 3) : null,
    breeds: alive.reduce((s, c) => s + c.breeds, 0),
    traitAvgStacks: traitAvg, snapshots
  };
}
function runEcosystem(map, baseSeed, scale) {
  const runs = Math.max(2, Math.round(10 * scale));
  const results = [];
  for (let i = 0; i < runs; i++) {
    const rng = L.mulberry32(L.hashSeed(baseSeed + ':eco:' + i));
    results.push(ecosystemRun(map, rng, 20));
  }
  const traitAvg = {};
  for (const u of L.UPGRADES) traitAvg[u.id] = round(mean(results.map(r => r.traitAvgStacks[u.id])), 2);
  return {
    runs, minutesEach: 20,
    maxShare: summarize(results.map(r => r.maxShare)),
    extinctLineages: summarize(results.map(r => r.extinctLineages)),
    effectiveLineages: summarize(results.map(r => r.effectiveLineages)),
    combatDeathShare: round(mean(results.map(r => r.combatDeathShare)), 3),
    starvationDeathShare: round(mean(results.map(r => r.starvationDeathShare)), 3),
    totalDeathsPerRun: summarize(results.map(r => r.totalDeaths)),
    dominantBuilds: results.map(r => r.dominant),
    traitAvgStacks: traitAvg,
    runsDetail: results.map(r => ({ maxShare: r.maxShare, extinct: r.extinctLineages,
      effective: r.effectiveLineages, finalPops: r.finalPops, deaths: r.deaths }))
  };
}

// ---------- 実行 ----------
function applyOverrides(sets) {
  for (const s of sets) {
    const eq = s.indexOf('=');
    if (eq < 0) throw new Error('--set は key=value 形式: ' + s);
    const key = s.slice(0, eq), val = Number(s.slice(eq + 1));
    if (!isFinite(val)) throw new Error('--set の値が数値でない: ' + s);
    const parts = key.split('.');
    let obj = C;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    if (!(parts[parts.length - 1] in obj)) throw new Error('未知の定数: ' + key);
    obj[parts[parts.length - 1]] = val;
  }
}
function runSim(opts) {
  opts = opts || {};
  const seed = opts.seed != null ? String(opts.seed) : '20261223';
  const scale = opts.scale != null ? opts.scale : 1;
  const only = opts.only || null;
  const started = Date.now();
  const map = MAP.generate(C.defaultSeed);
  const result = { seed, scale, configSnapshot: JSON.parse(JSON.stringify(C)) };
  if (!only || only === 'survival') result.survival = runSurvival(map, seed, scale);
  if (!only || only === 'combat') result.combat = runCombat(seed, scale);
  if (!only || only === 'escape') result.escape = runEscape(seed, scale);
  if (!only || only === 'ecosystem') result.ecosystem = runEcosystem(map, seed, scale);
  result.elapsedSec = round((Date.now() - started) / 1000, 1);
  return result;
}
function printHuman(r) {
  const lines = [];
  lines.push('Geneticer balance sim  seed=' + r.seed + ' scale=' + r.scale + '  (' + r.elapsedSec + 's)');
  if (r.survival) {
    lines.push('\n[生存・経済]');
    for (const name of Object.keys(r.survival)) {
      const s = r.survival[name];
      lines.push('  ' + name + ': 繁殖到達 ' + Math.round(s.bredRate * 100) + '% / 死亡 ' +
        Math.round(s.deathRate * 100) + '% ' + JSON.stringify(s.deathsByCause) +
        ' / 初繁殖中央値 ' + s.timeToFirstBreedSec.median + 's (p25 ' + s.timeToFirstBreedSec.p25 +
        ' / p75 ' + s.timeToFirstBreedSec.p75 + ', n=' + s.timeToFirstBreedSec.n + ')' +
        ' / 飲水 ' + s.drinkSessionsPer10Min + '回/10分');
    }
  }
  if (r.combat) {
    lines.push('\n[戦闘] 強化3積み vs 無強化 (勝率A / 逃走B / 決着時勝率A / 3積みvsランダム3ピック勝率A)');
    for (const u of L.UPGRADES) {
      const x3 = r.combat.upgrades[u.id].x3;
      const vr = r.combat.upgrades[u.id].x3vsRandom3;
      lines.push('  ' + u.name.padEnd(8, '　') + ' ' + Math.round(x3.winRateA * 100) + '% / 逃' +
        Math.round(x3.escapeRateB * 100) + '% / 決着' + Math.round((x3.decisiveWinRateA || 0) * 100) +
        '% / vsR3 ' + Math.round(vr.winRateA * 100) + '% (逃' + Math.round(vr.escapeRateB * 100) + '%)' +
        ' TTK中央値 ' + x3.timeToKillSec.median + 's');
    }
    for (const g of Object.keys(r.combat.generations)) {
      const s = r.combat.generations[g];
      lines.push('  ランダム同世代 ' + g + ': 勝率A ' + Math.round(s.winRateA * 100) +
        '% 逃走 ' + Math.round((s.escapeRateA + s.escapeRateB) * 100) + '% TTK中央値 ' +
        s.timeToKillSec.median + 's / 突進1発=体力の' +
        Math.round(r.combat.chargeDamageFracOfHp[g].median * 100) + '% (p95 ' +
        Math.round(r.combat.chargeDamageFracOfHp[g].p95 * 100) + '%)');
    }
  }
  if (r.escape) {
    lines.push('\n[逃走]');
    for (const name of Object.keys(r.escape)) {
      const s = r.escape[name];
      lines.push('  ' + name + ': 逃走成功 ' + Math.round(s.escapeRate * 100) +
        '% / 捕獲 ' + Math.round(s.caughtRate * 100) + '%');
    }
  }
  if (r.ecosystem) {
    const e = r.ecosystem;
    lines.push('\n[生態系] ' + e.runs + '回 × ' + e.minutesEach + '分');
    lines.push('  最大系統シェア中央値 ' + Math.round(e.maxShare.median * 100) + '% / 絶滅系統中央値 ' +
      e.extinctLineages.median + '/9 / 実効系統数中央値 ' + e.effectiveLineages.median);
    lines.push('  死亡内訳: 戦闘系 ' + Math.round(e.combatDeathShare * 100) + '% / 餓死 ' +
      Math.round(e.starvationDeathShare * 100) + '% / 死亡数中央値 ' + e.totalDeathsPerRun.median);
    lines.push('  支配的系統: ' + e.dominantBuilds.map(d => d.id + '(' + Math.round(d.share * 100) + '%)').join(', '));
  }
  console.log(lines.join('\n'));
}
if (require.main === module) {
  const args = process.argv.slice(2);
  const opts = { sets: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--quick') opts.scale = 0.15;
    else if (a === '--seed') opts.seed = args[++i];
    else if (a === '--scale') opts.scale = Number(args[++i]);
    else if (a === '--only') opts.only = args[++i];
    else if (a === '--json') opts.json = true;
    else if (a === '--set') opts.sets.push(args[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('node tools/balance-sim.js [--quick] [--seed N] [--scale X] ' +
        '[--only survival|combat|escape|ecosystem] [--json] [--set key=value ...]');
      process.exit(0);
    } else throw new Error('未知の引数: ' + a);
  }
  applyOverrides(opts.sets);
  const result = runSim(opts);
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
}
module.exports = { runSim, duel, escapeTrial, survivalRun, ecosystemRun, applyOverrides };
