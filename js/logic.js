// Geneticer 純粋ロジック（ブラウザ / Node 両対応）
// 能力値・強化・個体数・食料エネルギーの計算。描画や通信には依存しない。
(function (root) {
  'use strict';
  var CONFIG = root.GEN_CONFIG;
  if (!CONFIG && typeof require !== 'undefined') {
    try { CONFIG = require('./config.js'); } catch (e) { /* fallthrough */ }
  }
  if (!CONFIG) throw new Error('GEN_CONFIG が読み込まれていません（config.js を先に読む）');

  var STATS = [
    { key: 'accel',      name: '加速度',     note: '旋回速度' },
    { key: 'maxSpeed',   name: '最高速度',   note: '' },
    { key: 'charge',     name: '突進力',     note: '' },
    { key: 'bleed',      name: '出血攻撃力', note: '噛み付き・引っ掻き' },
    { key: 'hp',         name: '体力',       note: '' },
    { key: 'digestion',  name: '消化速度',   note: '食べる速さ' },
    { key: 'stomach',    name: '胃袋容量',   note: '食料ゲージ最大' },
    { key: 'stamina',    name: 'スタミナ',   note: '' },
    { key: 'metabolism', name: '代謝',       note: '高いほど燃費が良い' },
    { key: 'breeding',   name: '繁殖',       note: '高いほど繁殖コストが安い' },
    { key: 'heatRes',    name: '暑さ耐性',   note: '' },
    { key: 'coldRes',    name: '寒さ耐性',   note: '' },
    { key: 'mudRes',     name: '泥耐性',     note: '' },
    { key: 'poisonRes',  name: '毒耐性',     note: '' },
    { key: 'smell',      name: '嗅覚',       note: '動物の軌跡が見える' },
    { key: 'hearing',    name: '聴覚',       note: '音が円環で見える' },
    { key: 'stealth',    name: '隠密度',     note: '嗅覚・聴覚への耐性' }
  ];
  var STAT_NAME = {};
  STATS.forEach(function (s) { STAT_NAME[s.key] = s.name; });

  // 強化19種。effects: 能力レベルへの増減（↑=+1, ↑↑=+2, ↓=-1, ↓↓=-2）
  // special: 能力値リスト外の派生効果（毒攻撃・視野・レベルアップしやすさ・スタン）
  var UPGRADES = [
    { id: 'legs',       name: '脚力',       effects: { maxSpeed: 1, stamina: -1 } },
    { id: 'tail',       name: 'しっぽ',     effects: { accel: 1, hp: -1 } },
    { id: 'fangs',      name: '牙',         effects: { digestion: 1, bleed: 1, breeding: -1 } },
    { id: 'curvedHorn', name: '曲がったツノ', effects: { charge: 1, breeding: -1 } },
    { id: 'straightHorn', name: '真っ直ぐなツノ', effects: { bleed: 1, breeding: -1 } },
    { id: 'wideHorn',   name: '広がったツノ', effects: { breeding: -1 }, special: 'stun', specialText: '突進にスタン追加' },
    { id: 'scales',     name: '硬い鱗',     effects: { hp: 1, poisonRes: 1, maxSpeed: -1, accel: -1 } },
    { id: 'thickSkin',  name: '厚い皮膚',   effects: { hp: 1, metabolism: -1 } },
    { id: 'fur',        name: '毛皮',       effects: { hp: 1, coldRes: 1, mudRes: -1, heatRes: -1 } },
    { id: 'bodySize',   name: '体格',       effects: { hp: 2, maxSpeed: -1, accel: -1 } },
    { id: 'stomachUp',  name: '胃袋',       effects: { stomach: 1, poisonRes: 1, stamina: -1 } },
    { id: 'poison',     name: '毒',         effects: { poisonRes: 1, breeding: -2, metabolism: -1 }, special: 'poisonAttack', specialText: '毒攻撃↑↑' },
    { id: 'adaptation', name: '適応',       effects: { hp: -1 }, special: 'xpUp', specialText: 'レベルアップしやすさ↑' },
    { id: 'hooves',     name: '蹄',         effects: { stamina: 1, stealth: 1, maxSpeed: -1, digestion: -1 } },
    { id: 'sweat',      name: '発汗器官',   effects: { metabolism: 1, heatRes: 1, coldRes: -1 } },
    { id: 'pheromone',  name: 'フェロモン', effects: { breeding: 1, stealth: -1 } },
    { id: 'eyes',       name: '目',         effects: { metabolism: -1 }, special: 'visionUp', specialText: '視野↑' },
    { id: 'nose',       name: '鼻',         effects: { smell: 1, poisonRes: -1 } },
    { id: 'ears',       name: '耳',         effects: { hearing: 1, accel: -1 } }
  ];
  var UPGRADE_BY_ID = {};
  UPGRADES.forEach(function (u) { UPGRADE_BY_ID[u.id] = u; });

  function statValue(key, level) {
    return CONFIG.statConstants[key] * Math.pow(CONFIG.levelGrowth, level);
  }

  // upgrades: { upgradeId: stacks } → 能力レベル { statKey: level }
  function computeLevels(upgrades) {
    var levels = {};
    STATS.forEach(function (s) { levels[s.key] = CONFIG.baseLevel; });
    Object.keys(upgrades || {}).forEach(function (id) {
      var u = UPGRADE_BY_ID[id];
      if (!u) return;
      var stacks = Math.max(0, Math.min(CONFIG.maxStacks, upgrades[id] | 0));
      Object.keys(u.effects).forEach(function (k) {
        levels[k] += u.effects[k] * stacks;
      });
    });
    return levels;
  }

  function stacksOf(upgrades, id) {
    return Math.max(0, Math.min(CONFIG.maxStacks, (upgrades && upgrades[id]) | 0));
  }

  // 強化を取れるか: 3回まで、かつ結果の全能力レベルが1以上
  function canTake(upgrades, id) {
    var u = UPGRADE_BY_ID[id];
    if (!u) return { ok: false, reason: 'unknown' };
    if (stacksOf(upgrades, id) >= CONFIG.maxStacks) return { ok: false, reason: 'maxStacks' };
    var next = Object.assign({}, upgrades);
    next[id] = stacksOf(upgrades, id) + 1;
    var levels = computeLevels(next);
    for (var i = 0; i < STATS.length; i++) {
      if (levels[STATS[i].key] < CONFIG.minLevel) {
        return { ok: false, reason: 'belowMin', stat: STATS[i].key };
      }
    }
    return { ok: true };
  }

  function takeUpgrade(upgrades, id) {
    if (!canTake(upgrades, id).ok) return null;
    var next = Object.assign({}, upgrades);
    next[id] = stacksOf(upgrades, id) + 1;
    return next;
  }

  function removeUpgrade(upgrades, id) {
    if (stacksOf(upgrades, id) <= 0) return null;
    var next = Object.assign({}, upgrades);
    next[id] = stacksOf(upgrades, id) - 1;
    if (next[id] <= 0) delete next[id];
    return next;
  }

  // 派生値一式（ゲーム側はこれだけ見る）
  function derived(upgrades) {
    var levels = computeLevels(upgrades);
    var values = {};
    STATS.forEach(function (s) { values[s.key] = statValue(s.key, levels[s.key]); });
    var poisonStacks = stacksOf(upgrades, 'poison');
    var eyeStacks = stacksOf(upgrades, 'eyes');
    var adaptStacks = stacksOf(upgrades, 'adaptation');
    var sizeStacks = stacksOf(upgrades, 'bodySize');
    return {
      levels: levels,
      values: values,
      turnRate: values.accel,
      maxSpeed: values.maxSpeed,
      chargeDamage: values.charge,
      bleedDps: values.bleed,
      hpMax: values.hp,
      digestionRate: values.digestion,
      foodMax: values.stomach,
      staminaMax: values.stamina,
      // 代謝レベルが高いほど移動の食料消費が少ない
      moveFoodCost: CONFIG.metabolismCostBase / values.metabolism,
      // 繁殖レベルが高いほど繁殖コストが安い
      breedingCost: CONFIG.breedingCostBase / values.breeding,
      heatFactor: 1 / values.heatRes,
      coldFactor: 1 / values.coldRes,
      mudFactor: 1 / values.mudRes,
      poisonFactor: 1 / values.poisonRes,
      smellRadius: values.smell,
      hearingRadius: values.hearing,
      stealthValue: values.stealth,
      // 派生効果
      poisonDps: poisonStacks > 0 ? CONFIG.poisonDpsPerStack * poisonStacks : 0,
      visionRange: 27 + 4 * eyeStacks,
      xpMultiplier: 1 + 0.4 * adaptStacks,
      chargeStun: stacksOf(upgrades, 'wideHorn') > 0,
      sizeScale: 1 + 0.25 * sizeStacks
    };
  }

  // 肉のエネルギー: 体格（大きさ）と筋肉（脚力）に比例
  function meatEnergy(upgrades) {
    var sizeStacks = stacksOf(upgrades, 'bodySize');
    var legStacks = stacksOf(upgrades, 'legs');
    var levels = computeLevels(upgrades);
    return Math.round(CONFIG.meatEnergyBase * (1 + CONFIG.meatSizeMul * sizeStacks) * (1 + CONFIG.meatLegMul * legStacks) * Math.pow(1.2, levels.hp - CONFIG.baseLevel));
  }

  // ---- 個体数（系統ごと） ----
  // 倒した系統 +1 / 倒された系統 -1。
  // 逃げ切りによる減少（旧 -0.3）は2026-12-23に廃止: 逃げ切っても個体数は変わらない。
  function applyKill(populations, killerId, victimId) {
    var next = Object.assign({}, populations);
    if (killerId) next[killerId] = (next[killerId] || 0) + 1;
    if (victimId) next[victimId] = Math.max(0, (next[victimId] || 0) - 1);
    return next;
  }
  function applyEscape(populations, escaperId) {
    // 廃止済みのため個体数は変更しない（呼び出し側互換のため残す）
    return Object.assign({}, populations);
  }

  // ---- プレイヤーの世代・死亡管理 ----
  // state: { generation, upgrades, history: [{generation, upgrades}], deaths }
  // 負けても同じ種・同じ世代で再開。同じ世代で3回死んだら1世代前に戻る。
  function cloneUpgrades(upgrades) { return Object.assign({}, upgrades || {}); }
  function normalizePlayerState(raw) {
    var state = { generation: 1, upgrades: {}, history: [], deaths: 0 };
    if (!raw || typeof raw !== 'object') return state;
    state.generation = Math.max(1, Math.min(999, raw.generation | 0 || 1));
    state.upgrades = sanitizeUpgrades(raw.upgrades);
    state.deaths = Math.max(0, Math.min(2, raw.deaths | 0));
    if (Array.isArray(raw.history)) {
      state.history = raw.history.slice(-50).filter(function (h) {
        return h && typeof h === 'object';
      }).map(function (h) {
        return {
          generation: Math.max(1, Math.min(999, h.generation | 0 || 1)),
          upgrades: sanitizeUpgrades(h.upgrades)
        };
      });
    }
    return state;
  }
  // 繁殖: 現在の世代を履歴に積んで次世代へ（死亡回数はリセット）
  function recordBreeding(state, nextUpgrades) {
    var s = normalizePlayerState(state);
    return {
      generation: s.generation + 1,
      upgrades: cloneUpgrades(nextUpgrades),
      history: s.history.concat([{ generation: s.generation, upgrades: cloneUpgrades(s.upgrades) }]),
      deaths: 0
    };
  }
  // 死亡: 1・2回目は同じ世代のまま、3回目で1世代前に戻る（履歴が無ければ第1世代のまま）
  function applyPlayerDeath(state) {
    var s = normalizePlayerState(state);
    var deaths = s.deaths + 1;
    if (deaths < 3) {
      return { state: { generation: s.generation, upgrades: s.upgrades, history: s.history, deaths: deaths }, reverted: false };
    }
    if (s.history.length) {
      var prev = s.history[s.history.length - 1];
      return {
        state: {
          generation: prev.generation,
          upgrades: cloneUpgrades(prev.upgrades),
          history: s.history.slice(0, -1),
          deaths: 0
        },
        reverted: true
      };
    }
    return { state: { generation: s.generation, upgrades: s.upgrades, history: s.history, deaths: 0 }, reverted: false };
  }

  // ---- 噛み付きのホーミング前進 ----
  // 前方コーン内の最も近い相手へ、少しだけ向き直って踏み込むための計算。
  // attacker/targets: {x, z, angle?}。戻り値 null か {target, angle, turn, lunge}
  function biteHoming(attacker, targets, range, coneRad) {
    var best = null, bestDist = Infinity, bestAngle = 0;
    (targets || []).forEach(function (t) {
      if (!t || t === attacker || t.alive === false) return;
      var dx = t.x - attacker.x, dz = t.z - attacker.z;
      var dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 0.001 || dist > range) return;
      var angle = Math.atan2(dz, dx);
      var diff = angle - attacker.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > coneRad) return;
      if (dist < bestDist) { best = t; bestDist = dist; bestAngle = angle; }
    });
    if (!best) return null;
    var turn = bestAngle - attacker.angle;
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    return {
      target: best,
      angle: bestAngle,
      distance: bestDist,
      // 向き直りは上限まで（自動照準にはしない）
      turn: Math.max(-CONFIG.biteHomingTurnMax, Math.min(CONFIG.biteHomingTurnMax, turn)),
      // 踏み込み量: 距離に比例、上限あり
      lunge: Math.min(CONFIG.biteHomingLungeMax, bestDist * CONFIG.biteHomingLungeMul)
    };
  }

  // ---- RNG（シード付き、同じシード = 同じマップ） ----
  function hashSeed(str) {
    var h = 2166136261;
    str = String(str);
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ランダムな育成ルート: 取れる強化をランダムに picks 回選ぶ
  function randomBuild(rng, picks) {
    var upgrades = {};
    for (var i = 0; i < picks; i++) {
      var candidates = UPGRADES.filter(function (u) { return canTake(upgrades, u.id).ok; });
      if (!candidates.length) break;
      var pick = candidates[Math.floor(rng() * candidates.length)];
      upgrades = takeUpgrade(upgrades, pick.id);
    }
    return upgrades;
  }

  // 繁殖時の3択候補（取れるものだけ）
  function breedingChoices(upgrades, rng, count) {
    var candidates = UPGRADES.filter(function (u) { return canTake(upgrades, u.id).ok; });
    var choices = [];
    var pool = candidates.slice();
    while (choices.length < (count || 3) && pool.length) {
      var idx = Math.floor(rng() * pool.length);
      choices.push(pool.splice(idx, 1)[0]);
    }
    return choices;
  }

  function upgradeDescription(u) {
    var parts = [];
    if (u.specialText) parts.push(u.specialText);
    Object.keys(u.effects).forEach(function (k) {
      var d = u.effects[k];
      var arrows = d > 0 ? '↑'.repeat(d) : '↓'.repeat(-d);
      parts.push(STAT_NAME[k] + arrows);
    });
    return parts.join(' / ');
  }

  // ネットワークから受けた強化データを検証・クランプする
  function sanitizeUpgrades(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    UPGRADES.forEach(function (u) {
      var v = raw[u.id];
      if (typeof v === 'number' && isFinite(v)) {
        var s = Math.max(0, Math.min(CONFIG.maxStacks, Math.floor(v)));
        if (s > 0) out[u.id] = s;
      }
    });
    // 能力が1未満になる組み合わせは、後ろの強化から落として安全側に倒す
    var levels = computeLevels(out);
    var guard = 0;
    while (STATS.some(function (s) { return levels[s.key] < CONFIG.minLevel; }) && guard++ < 60) {
      var ids = Object.keys(out);
      if (!ids.length) break;
      var last = ids[ids.length - 1];
      out[last] -= 1;
      if (out[last] <= 0) delete out[last];
      levels = computeLevels(out);
    }
    return out;
  }

  var api = {
    CONFIG: CONFIG,
    STATS: STATS,
    STAT_NAME: STAT_NAME,
    UPGRADES: UPGRADES,
    UPGRADE_BY_ID: UPGRADE_BY_ID,
    statValue: statValue,
    computeLevels: computeLevels,
    stacksOf: stacksOf,
    canTake: canTake,
    takeUpgrade: takeUpgrade,
    removeUpgrade: removeUpgrade,
    derived: derived,
    meatEnergy: meatEnergy,
    applyKill: applyKill,
    applyEscape: applyEscape,
    normalizePlayerState: normalizePlayerState,
    recordBreeding: recordBreeding,
    applyPlayerDeath: applyPlayerDeath,
    biteHoming: biteHoming,
    hashSeed: hashSeed,
    mulberry32: mulberry32,
    randomBuild: randomBuild,
    breedingChoices: breedingChoices,
    upgradeDescription: upgradeDescription,
    sanitizeUpgrades: sanitizeUpgrades
  };
  root.GEN_LOGIC = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
