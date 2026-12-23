// Geneticer メインゲーム
(function () {
  'use strict';
  var C = window.GEN_CONFIG, L = window.GEN_LOGIC, MAP = window.GEN_MAP;
  var fatalEl = document.getElementById('fatal');
  if (typeof THREE === 'undefined') {
    fatalEl.classList.remove('hidden');
    fatalEl.innerHTML = '3D描画ライブラリ（Three.js）を読み込めませんでした。<br>インターネット接続を確認して、ページを再読み込みしてください。';
    return;
  }

  // ---------- URLパラメータ ----------
  var params = new URLSearchParams(location.search);
  var seed = (params.get('seed') || C.defaultSeed).slice(0, 64);
  var room = (params.get('room') || C.defaultRoom).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || C.defaultRoom;
  var playerId = Math.random().toString(36).slice(2, 10);

  // ---------- 基本ユーティリティ ----------
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist2(ax, az, bx, bz) { var dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
  function normAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
  function angleDiff(a, b) { return normAngle(a - b); }
  function turnToward(angle, target, maxStep) {
    var d = angleDiff(target, angle);
    return angle + clamp(d, -maxStep, maxStep);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  var rng = L.mulberry32((Date.now() % 2147483647) ^ L.hashSeed(playerId));
  function rand(a, b) { return a + rng() * (b - a); }
  function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }

  // ---------- マップ ----------
  var map = MAP.generate(seed);
  var HALF = map.half;

  // 障害物の空間グリッド（当たり判定・視界遮蔽用）
  var CELL = 10, obstacleGrid = {};
  map.obstacles.forEach(function (o) {
    var key = Math.floor((o.x + HALF) / CELL) + ',' + Math.floor((o.z + HALF) / CELL);
    (obstacleGrid[key] = obstacleGrid[key] || []).push(o);
  });
  function obstaclesNear(x, z, r) {
    var out = [];
    var x0 = Math.floor((x - r + HALF) / CELL), x1 = Math.floor((x + r + HALF) / CELL);
    var z0 = Math.floor((z - r + HALF) / CELL), z1 = Math.floor((z + r + HALF) / CELL);
    for (var gx = x0; gx <= x1; gx++) for (var gz = z0; gz <= z1; gz++) {
      var cell = obstacleGrid[gx + ',' + gz];
      if (cell) for (var i = 0; i < cell.length; i++) out.push(cell[i]);
    }
    return out;
  }
  function segmentBlocked(x1, z1, x2, z2) {
    var dx = x2 - x1, dz = z2 - z1;
    var len2 = dx * dx + dz * dz;
    if (len2 < 0.01) return false;
    var midx = (x1 + x2) / 2, midz = (z1 + z2) / 2;
    var near = obstaclesNear(midx, midz, Math.sqrt(len2) / 2 + 2);
    for (var i = 0; i < near.length; i++) {
      var o = near[i];
      var t = clamp(((o.x - x1) * dx + (o.z - z1) * dz) / len2, 0, 1);
      if (t < 0.08 || t > 0.96) continue; // 自分・相手のすぐそばの障害物は無視
      var px = x1 + dx * t, pz = z1 + dz * t;
      var rr = o.r * 0.92;
      if (dist2(px, pz, o.x, o.z) < rr * rr) return true;
    }
    return false;
  }

  // ---------- Three.js セットアップ ----------
  var renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  // 影: PCFSoft + 大きめのシャドウマップでガタつき（シャimmer）を抑える
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('gl').appendChild(renderer.domElement);
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5cc);
  scene.fog = new THREE.Fog(0x87b5cc, 70, 150);
  var camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);
  scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x4a6b3a, 0.95));
  var sun = new THREE.DirectionalLight(0xfff2d8, 0.85);
  sun.position.set(40, 70, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // 影カメラはプレイヤー周辺だけを固定範囲で覆う（範囲が動くと影が泳ぐため）
  var SHADOW_EXTENT = 58;
  sun.shadow.camera.left = -SHADOW_EXTENT;
  sun.shadow.camera.right = SHADOW_EXTENT;
  sun.shadow.camera.top = SHADOW_EXTENT;
  sun.shadow.camera.bottom = -SHADOW_EXTENT;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 200;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.55;
  sun.shadow.radius = 4;
  scene.add(sun);
  scene.add(sun.target);
  // 太陽をプレイヤーに追従させる。ただしシャドウマップの1テクセル単位に
  // 位置をスナップして、移動中の影のガタつきを防ぐ
  function updateSun() {
    if (!player) return;
    var texel = (SHADOW_EXTENT * 2) / 2048;
    var sx = Math.round(player.x / texel) * texel;
    var sz = Math.round(player.z / texel) * texel;
    sun.position.set(sx + 40, 70, sz + 25);
    sun.target.position.set(sx, 0, sz);
    sun.target.updateMatrixWorld();
  }

  var groundTex = new THREE.CanvasTexture(map.makeCanvas());
  groundTex.magFilter = THREE.NearestFilter;
  var ground = new THREE.Mesh(
    new THREE.PlaneGeometry(HALF * 2, HALF * 2),
    new THREE.MeshLambertMaterial({ map: groundTex })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  var seaPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 900),
    new THREE.MeshLambertMaterial({ color: 0x1d5f8a })
  );
  seaPlane.rotation.x = -Math.PI / 2;
  seaPlane.position.y = -0.25;
  scene.add(seaPlane);

  // 障害物（インスタンシング）
  function addInstanced(geo, mat, items, place) {
    if (!items.length) return null;
    var mesh = new THREE.InstancedMesh(geo, mat, items.length);
    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    var pos = new THREE.Vector3(), scl = new THREE.Vector3();
    items.forEach(function (o, i) {
      place(o, pos, scl, e);
      q.setFromEuler(e);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  }
  var trees = map.obstacles.filter(function (o) { return o.type === 'tree'; });
  var rocks = map.obstacles.filter(function (o) { return o.type === 'rock'; });
  addInstanced(new THREE.CylinderGeometry(0.22, 0.34, 1.6, 5),
    new THREE.MeshLambertMaterial({ color: 0x6b4a2f, flatShading: true }), trees,
    function (o, pos, scl, e) { pos.set(o.x, 0.8 * o.scale, o.z); scl.set(o.scale, o.scale, o.scale); e.set(0, o.rot, 0); });
  addInstanced(new THREE.ConeGeometry(1.35, 3.2, 7),
    new THREE.MeshLambertMaterial({ color: 0x2f6b2e, flatShading: true }), trees,
    function (o, pos, scl, e) { pos.set(o.x, (1.6 + 1.6) * o.scale, o.z); scl.set(o.scale, o.scale, o.scale); e.set(0, o.rot, 0); });
  addInstanced(new THREE.ConeGeometry(0.9, 2.2, 7),
    new THREE.MeshLambertMaterial({ color: 0x3a7d36, flatShading: true }), trees,
    function (o, pos, scl, e) { pos.set(o.x, (1.6 + 3.1) * o.scale, o.z); scl.set(o.scale, o.scale, o.scale); e.set(0, o.rot + 0.5, 0); });
  addInstanced(new THREE.DodecahedronGeometry(1.05, 0),
    new THREE.MeshLambertMaterial({ color: 0x8a8378, flatShading: true }), rocks,
    function (o, pos, scl, e) { pos.set(o.x, 0.55 * o.scale, o.z); scl.set(o.scale, o.scale * 0.85, o.scale); e.set(0.2, o.rot, 0.1); });

  // ---------- 系統（個体数） ----------
  var lineages = {}; // id -> {id,name,pop,build,color,source}
  var LINEAGE_COLORS = [0xc96f4a, 0x7a9e43, 0x4a7ac9, 0xc94a7a, 0x9e7a43, 0x43a89e, 0x8a5fc0, 0xb8a13a, 0x5a8a5a, 0xc05a3a];
  var colorIdx = 0;
  function addLineage(id, name, build, source, pop) {
    if (lineages[id]) return lineages[id];
    lineages[id] = {
      id: id, name: name, build: build || {}, source: source,
      pop: pop != null ? pop : 3,
      color: LINEAGE_COLORS[colorIdx++ % LINEAGE_COLORS.length]
    };
    return lineages[id];
  }
  function populationsObject() {
    var o = {};
    Object.keys(lineages).forEach(function (id) { o[id] = lineages[id].pop; });
    return o;
  }
  function setPopulations(o) {
    Object.keys(o).forEach(function (id) { if (lineages[id]) lineages[id].pop = o[id]; });
  }
  function recordKill(killerLineageId, victimLineageId) {
    setPopulations(L.applyKill(populationsObject(), killerLineageId, victimLineageId));
  }
  function recordEscape(lineageId) {
    setPopulations(L.applyEscape(populationsObject(), lineageId));
  }

  // 保存済みの「プレイヤーが育てた生き物」のビルド
  function loadSavedBuilds() {
    try {
      var raw = JSON.parse(localStorage.getItem('geneticer_builds') || '[]');
      return Array.isArray(raw) ? raw.filter(function (b) { return b && b.upgrades; }) : [];
    } catch (e) { return []; }
  }
  function saveBuild(name, upgrades, generation) {
    try {
      var builds = loadSavedBuilds();
      builds.unshift({ name: name, upgrades: upgrades, generation: generation, at: Date.now() });
      localStorage.setItem('geneticer_builds', JSON.stringify(builds.slice(0, 6)));
    } catch (e) { /* 保存できなくても続行 */ }
  }

  var AI_NAMES = ['モリノケモノ', 'カワノヌシ', 'ハヤテ', 'ツノマル', 'ドロンコ', 'ヒカリ', 'ヤマオ', 'クサバミ', 'アラシ', 'ユキムシ', 'カゼノコ', 'イシガメ'];
  // モブ系統: プレイヤーが育てた生き物に似た系統 + ランダム育成ルートの系統のみ
  var savedBuilds = loadSavedBuilds();
  savedBuilds.slice(0, 3).forEach(function (b, i) {
    addLineage('saved-' + i, (b.name || 'ななし') + 'の系統', L.sanitizeUpgrades(b.upgrades), '育てた生き物に似た系統', 3);
  });
  var onlineBuilds = []; // オンラインプレイヤーから受けたビルド
  for (var li = Object.keys(lineages).length; li < 9; li++) {
    var picks = 3 + Math.floor(rng() * 7);
    addLineage('wild-' + li, pick(AI_NAMES) + 'の系統', L.randomBuild(rng, picks), 'ランダム育成ルート', 3);
  }

  // ---------- 生き物 ----------
  var creatures = []; // AIモブ
  var remotes = {};   // id -> creature（他プレイヤー）
  var player = null;

  function mutateBuild(build) {
    var up = Object.assign({}, build);
    if (rng() < 0.45) {
      var choices = L.breedingChoices(up, rng, 1);
      if (choices.length) up = L.takeUpgrade(up, choices[0].id) || up;
    } else if (rng() < 0.3) {
      var ids = Object.keys(up);
      if (ids.length) up = L.removeUpgrade(up, pick(ids)) || up;
    }
    return up;
  }

  function makeCreature(opts) {
    var c = {
      id: opts.id, name: opts.name, lineageId: opts.lineageId,
      upgrades: opts.upgrades || {}, color: opts.color,
      x: opts.x, z: opts.z, angle: opts.angle || rand(0, Math.PI * 2),
      speed: 0, knockX: 0, knockZ: 0,
      generation: opts.generation || 1,
      xp: 0, kills: 0, alive: true,
      bleed: { dps: 0, timer: 0, sourceId: null, sourceLineage: null },
      poison: { dps: 0, timer: 0, sourceId: null, sourceLineage: null },
      stunTimer: 0, biteCooldown: 0, chargeCooldown: 0,
      lastAttackerId: null, lastAttackerLineage: null, lastDamageAt: -99,
      fleeingFrom: null, fleeSince: 0, escapeCounted: false,
      trail: [], trailTimer: rand(0, 0.7), ringTimer: rand(0, 1),
      ai: { state: 'wander', tx: opts.x, tz: opts.z, decideAt: 0, targetId: null },
      isPlayer: !!opts.isPlayer, isRemote: !!opts.isRemote,
      targetX: opts.x, targetZ: opts.z, targetAngle: opts.angle || 0,
      lastSeenAt: performance.now(), mesh: null, derived: null,
      hp: 1, food: 1, water: C.waterMax, stamina: 1
    };
    refreshDerived(c, true);
    c.hp = c.derived.hpMax;
    c.food = c.derived.foodMax * 0.8;
    c.water = C.waterMax * 0.85;
    c.stamina = c.derived.staminaMax;
    buildMesh(c);
    return c;
  }
  function refreshDerived(c, full) {
    var old = c.derived;
    c.derived = L.derived(c.upgrades);
    if (old && !full) {
      c.hp = clamp(c.hp, 0, c.derived.hpMax);
      c.food = clamp(c.food, 0, c.derived.foodMax);
      c.stamina = clamp(c.stamina, 0, c.derived.staminaMax);
    }
  }
  function buildMesh(c) {
    if (c.mesh) scene.remove(c.mesh.group);
    c.mesh = window.GEN_CREATURE.buildCreature(THREE, c.upgrades, c.color);
    c.mesh.group.traverse(function (obj) {
      if (obj.isMesh && !(obj.material && obj.material.transparent)) obj.castShadow = true;
    });
    c.mesh.group.position.set(c.x, 0, c.z);
    scene.add(c.mesh.group);
    if (c.isPlayer) applyEyePlacement();
  }
  function strength(c) {
    var d = c.derived;
    return d.hpMax + d.bleedDps * 9 + d.chargeDamage * 2.2 + d.sizeScale * 12 + d.poisonDps * 7;
  }
  function radiusOf(c) { return 0.75 * c.derived.sizeScale; }

  function spawnPoint() {
    var p = map.randomPoint(rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH]);
    return p;
  }
  function pickLineageWeighted() {
    var ids = Object.keys(lineages).filter(function (id) {
      return id.indexOf('player-') !== 0 && id.indexOf('remote-') !== 0 && lineages[id].pop > 0.05;
    });
    if (!ids.length) {
      // 全系統が絶滅したら新しいランダム系統
      var id = 'wild-new-' + Math.floor(rng() * 1e9);
      addLineage(id, pick(AI_NAMES) + 'の系統', L.randomBuild(rng, 5), 'ランダム育成ルート', 3);
      return lineages[id];
    }
    var total = ids.reduce(function (s, id) { return s + Math.pow(lineages[id].pop, C.populationSpawnExponent); }, 0);
    var roll = rng() * total;
    for (var i = 0; i < ids.length; i++) {
      roll -= Math.pow(lineages[ids[i]].pop, C.populationSpawnExponent);
      if (roll <= 0) return lineages[ids[i]];
    }
    return lineages[ids[ids.length - 1]];
  }
  function spawnMob(nearX, nearZ, lineage) {
    lineage = lineage || pickLineageWeighted();
    var p = (nearX != null)
      ? { x: clamp(nearX + rand(-14, 14), -HALF + 4, HALF - 4), z: clamp(nearZ + rand(-14, 14), -HALF + 4, HALF - 4) }
      : spawnPoint();
    if (map.isSea(p.x, p.z)) p = spawnPoint();
    var build = mutateBuild(lineage.build);
    // オンラインで見たビルドに似た個体も混ざる
    if (onlineBuilds.length && rng() < 0.25) build = mutateBuild(pick(onlineBuilds));
    var mob = makeCreature({
      id: 'mob-' + Math.random().toString(36).slice(2, 9),
      name: lineage.name.replace('の系統', ''),
      lineageId: lineage.id, upgrades: build, color: lineage.color,
      x: p.x, z: p.z, generation: 1 + Math.floor(rng() * 4)
    });
    creatures.push(mob);
    return mob;
  }

  // ---------- 食料 ----------
  var foods = [];
  function spawnGrass(item) {
    var p = map.randomPoint(rng, [MAP.BIOME.PLAIN, MAP.BIOME.FOREST, MAP.BIOME.BEACH, MAP.BIOME.MUD]);
    item.x = p.x; item.z = p.z;
    item.energy = item.maxEnergy = rand(C.grassEnergyMin, C.grassEnergyMax);
    item.respawnAt = 0;
  }
  for (var gi = 0; gi < C.grassCount; gi++) {
    var g = { type: 'grass', x: 0, z: 0, energy: 0, maxEnergy: 1, respawnAt: 0, visible: true };
    spawnGrass(g);
    foods.push(g);
  }
  var grassMesh = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.42, 0.85, 5),
    new THREE.MeshLambertMaterial({ color: 0x86c93f, flatShading: true }),
    C.grassCount
  );
  scene.add(grassMesh);
  var meatMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.5, 0),
    new THREE.MeshLambertMaterial({ color: 0xb03a3a, flatShading: true }),
    64
  );
  meatMesh.castShadow = true;
  scene.add(meatMesh);
  function dropMeat(x, z, energy) {
    foods.push({ type: 'meat', x: x, z: z, energy: energy, maxEnergy: energy, expiresAt: elapsed + 120, visible: true });
  }
  function nearestFood(c, maxDist) {
    var best = null, bestD = maxDist * maxDist;
    for (var i = 0; i < foods.length; i++) {
      var f = foods[i];
      if (f.energy <= 0.05) continue;
      var d = dist2(c.x, c.z, f.x, f.z);
      if (d < bestD) { bestD = d; best = f; }
    }
    return best;
  }

  // ---------- プレイヤー ----------
  var eyeSpread = 28, eyeOffset = 0.5;
  // 世代・ビルド・世代履歴・死亡回数を保存する（負けても同じ種で再開するため）
  function loadPlayerState() {
    try {
      return L.normalizePlayerState(JSON.parse(localStorage.getItem('geneticer_player_state') || 'null'));
    } catch (e) { return L.normalizePlayerState(null); }
  }
  var playerState = loadPlayerState();
  var lastDeathReverted = false;
  function savePlayerState() {
    try { localStorage.setItem('geneticer_player_state', JSON.stringify(playerState)); } catch (e) { /* ignore */ }
  }
  function safeSpawnPoint() {
    var best = spawnPoint(), bestScore = -1;
    for (var i = 0; i < 24; i++) {
      var p = spawnPoint();
      var nearest = Infinity;
      creatures.forEach(function (c) {
        var d = dist2(p.x, p.z, c.x, c.z);
        if (d < nearest) nearest = d;
      });
      if (nearest > bestScore) { bestScore = nearest; best = p; }
      if (nearest > 22 * 22) break;
    }
    return best;
  }
  function createPlayer(name) {
    var p = spawnPoint();
    var lineageId = 'player-' + playerId;
    var lineage = addLineage(lineageId, name + 'の系統', playerState.upgrades, 'あなた', 1);
    lineage.color = 0xe08a3c;
    player = makeCreature({
      id: playerId, name: name, lineageId: lineageId, upgrades: playerState.upgrades,
      color: 0xe08a3c, x: p.x, z: p.z, isPlayer: true,
      generation: playerState.generation
    });
    return player;
  }
  function applyEyePlacement() {
    if (player && player.mesh) player.mesh.setEyePlacement(eyeSpread, eyeOffset);
  }

  // ---------- ログ ----------
  var logEl = document.getElementById('log');
  var logLines = [];
  function log(msg) {
    logLines.push({ msg: msg, at: performance.now() });
    if (logLines.length > 5) logLines.shift();
    renderLog();
  }
  function renderLog() {
    var now = performance.now();
    logLines = logLines.filter(function (l) { return now - l.at < 7000; });
    logEl.innerHTML = logLines.map(function (l) { return '<div>' + esc(l.msg) + '</div>'; }).join('');
  }

  // ---------- 生存・戦闘 ----------
  var elapsed = 0;
  var gameState = 'start'; // start | playing | breeding | dead
  var survivalStart = 0;

  function biomeSpeedMul(c) {
    var b = map.biomeAt(c.x, c.z);
    if (b === MAP.BIOME.MUD) {
      // 泥耐性で緩和: 耐性値1で0.45倍、高いほど1に近づく
      return 1 - (1 - C.mudSlowMul) * clamp(c.derived.mudFactor, 0.25, 1.6);
    }
    if (b === MAP.BIOME.RIVER || b === MAP.BIOME.POND) return 0.62;
    if (b === MAP.BIOME.MOUNTAIN) return 0.78;
    if (b === MAP.BIOME.FOREST) return 0.92;
    return 1;
  }

  function moveCreature(c, dt, moveNorm, dashing) {
    var d = c.derived;
    var targetSpeed = d.maxSpeed * moveNorm * biomeSpeedMul(c);
    if (dashing && c.stamina > 0.15) targetSpeed *= C.dashSpeedMul;
    if (c.stunTimer > 0) targetSpeed = 0;
    var accel = 14 + d.turnRate * 5; // 基礎速度2倍に合わせて加速も速く
    c.speed += clamp(targetSpeed - c.speed, -accel * dt, accel * dt);
    // 高速（突進）でも障害物・岸をすり抜けないよう、移動を細かく分割する
    var estSpeed = Math.abs(c.speed) + Math.sqrt(c.knockX * c.knockX + c.knockZ * c.knockZ);
    var steps = Math.max(1, Math.min(12, Math.ceil(estSpeed * dt / 0.35)));
    var sdt = dt / steps;
    for (var step = 0; step < steps; step++) {
      var vx = Math.cos(c.angle) * c.speed + c.knockX;
      var vz = Math.sin(c.angle) * c.speed + c.knockZ;
      c.knockX *= Math.pow(0.02, sdt); c.knockZ *= Math.pow(0.02, sdt);
      var nx = c.x + vx * sdt, nz = c.z + vz * sdt;
      // 海には入れない（岸で滑る）
      if (!map.isSea(nx, nz)) { c.x = nx; c.z = nz; }
      else if (!map.isSea(nx, c.z)) { c.x = nx; }
      else if (!map.isSea(c.x, nz)) { c.z = nz; }
      c.x = clamp(c.x, -HALF + 2, HALF - 2);
      c.z = clamp(c.z, -HALF + 2, HALF - 2);
      // 障害物との衝突
      var near = obstaclesNear(c.x, c.z, 3);
      for (var i = 0; i < near.length; i++) {
        var o = near[i];
        var rr = o.r + radiusOf(c) * 0.8;
        var dd = dist2(c.x, c.z, o.x, o.z);
        if (dd < rr * rr && dd > 0.0001) {
          var dist = Math.sqrt(dd);
          c.x = o.x + (c.x - o.x) / dist * rr;
          c.z = o.z + (c.z - o.z) / dist * rr;
        }
      }
    }
    // 代謝: 移動で食料を消費（代謝レベルが高いほど安い）
    var moveAmount = Math.abs(c.speed) / Math.max(1, d.maxSpeed);
    if (moveAmount > 0.03) {
      c.food -= d.moveFoodCost * moveAmount * (dashing ? C.dashFoodCostMul : 1) * dt;
    }
    c.dashing = !!(dashing && moveNorm > 0.1 && c.speed > d.maxSpeed * 0.7);
    if (c.dashing) c.stamina -= C.dashStaminaDrain * dt;
    // 足跡（嗅覚用）
    c.trailTimer -= dt;
    if (c.trailTimer <= 0 && Math.abs(c.speed) > 1.2) {
      c.trailTimer = 0.7;
      c.trail.push({ x: c.x, z: c.z, at: elapsed });
      if (c.trail.length > 26) c.trail.shift();
    }
    c.ringTimer -= dt;
  }

  function survivalTick(c, dt) {
    var d = c.derived;
    c.water -= C.waterDrainPerSec * dt;
    c.food -= C.baseFoodDrain * dt; // 基礎代謝
    if (c.food <= 0) { c.food = 0; c.hp -= C.starveHpDrain * dt; c.lastAttackerId = c.lastAttackerId || null; }
    if (c.water <= 0) { c.water = 0; c.stamina -= C.thirstStaminaDrain * dt; }
    else if (!c.dashing && c.stamina < d.staminaMax) c.stamina += C.staminaRegen * dt;
    c.stamina = clamp(c.stamina, 0, d.staminaMax);
    c.water = clamp(c.water, 0, C.waterMax);
    c.food = clamp(c.food, 0, d.foodMax);
    // 環境ダメージ（耐性で割る）
    var b = map.biomeAt(c.x, c.z);
    if (b === MAP.BIOME.MOUNTAIN) c.hp -= C.coldDamage * d.coldFactor * dt;
    else if (b === MAP.BIOME.PLAIN || b === MAP.BIOME.BEACH) c.hp -= C.heatDamage * d.heatFactor * dt * C.heatDamageFactor;
    // よく食べ・飲んでいる時だけ少し回復
    if (c.food > d.foodMax * 0.5 && c.water > C.waterMax * 0.5 && c.hp > 0) {
      c.hp = Math.min(d.hpMax, c.hp + C.hpRegen * dt);
    }
    // 出血・毒の継続ダメージ（毒は毒耐性で軽減）
    if (c.bleed.timer > 0) { c.bleed.timer -= dt; applyDamage(c, c.bleed.dps * dt, c.bleed.sourceId, c.bleed.sourceLineage, true); }
    if (c.poison.timer > 0) { c.poison.timer -= dt; applyDamage(c, c.poison.dps * d.poisonFactor * dt, c.poison.sourceId, c.poison.sourceLineage, true); }
    if (c.stunTimer > 0) c.stunTimer -= dt;
    if (c.biteCooldown > 0) c.biteCooldown -= dt;
    if (c.chargeCooldown > 0) c.chargeCooldown -= dt;
    if (c.hp <= 0 && c.alive) die(c);
  }

  function findCreature(id) {
    if (player && player.id === id) return player;
    for (var i = 0; i < creatures.length; i++) if (creatures[i].id === id) return creatures[i];
    return remotes[id] || null;
  }
  function allTargets() {
    var list = creatures.slice();
    if (player && player.alive) list.push(player);
    Object.keys(remotes).forEach(function (id) { list.push(remotes[id]); });
    return list;
  }

  function applyDamage(target, amount, sourceId, sourceLineage, isDot) {
    if (!target.alive || amount <= 0) return;
    target.hp -= amount;
    if (sourceId && sourceId !== target.id) {
      target.lastAttackerId = sourceId;
      target.lastAttackerLineage = sourceLineage;
      target.lastDamageAt = elapsed;
      if (!target.isPlayer && !target.isRemote) {
        var attacker = findCreature(sourceId);
        if (attacker && strength(attacker) > strength(target) * 0.92) {
          target.ai.state = 'flee';
          target.fleeingFrom = sourceId;
          target.fleeSince = elapsed;
          target.escapeCounted = false;
        } else if (attacker) {
          target.ai.state = 'chase';
          target.ai.targetId = sourceId;
        }
      }
      if (target.isPlayer) {
        playerFleeFrom = sourceId;
        playerFleeSince = elapsed;
        playerEscapeCounted = false;
      }
    }
    if (target.hp <= 0 && target.alive) die(target);
  }

  var playerFleeFrom = null, playerFleeSince = 0, playerEscapeCounted = true;

  function die(c) {
    if (!c.alive) return;
    c.alive = false;
    c.hp = 0;
    var killer = c.lastAttackerId ? findCreature(c.lastAttackerId) : null;
    var killerLineage = c.lastAttackerLineage || (killer && killer.lineageId) || null;
    if (killerLineage === c.lineageId) killerLineage = null;
    // 仕様は「倒したら+1 / 倒されたら-1」。餓死・環境死では個体数は減らない
    // （全ての死で-1だと個体数総量が減り続けて系統が崩壊する: balance-simで確認）
    if (killerLineage) recordKill(killerLineage, c.lineageId);
    dropMeat(c.x, c.z, L.meatEnergy(c.upgrades));
    if (killer && !killer.isRemote) {
      killer.kills++;
      killer.xp += C.xpPerKill * killer.derived.xpMultiplier;
      // 倒した系統は個体数が増え、追加スポーンのチャンス
      if (!killer.isPlayer && creatures.length < C.mobCount + 8 && rng() < C.killExtraSpawnChance) {
        spawnMob(killer.x, killer.z, lineages[killer.lineageId]);
      }
    }
    if (c.isPlayer) {
      saveBuild(c.name, c.upgrades, c.generation);
      var transition = L.applyPlayerDeath(playerState);
      playerState = transition.state;
      lastDeathReverted = transition.reverted;
      savePlayerState();
      if (net) net.sendEvent('all', { type: 'kill', killerLineage: killerLineage, victimLineage: c.lineageId, victimName: c.name, eventId: playerId + '-' + Date.now() });
      showDeath(killer);
    } else if (!c.isRemote) {
      scene.remove(c.mesh.group);
      var idx = creatures.indexOf(c);
      if (idx >= 0) creatures.splice(idx, 1);
      setTimeout(function () {
        if (creatures.length < C.mobCount) spawnMob();
      }, 4000 + rng() * 5000);
    }
  }
  function fmtPop(lineageId) {
    var lin = lineages[lineageId];
    return lin ? String(Math.round(lin.pop * 10) / 10) : '?';
  }

  function tryBite(c) {
    if (c.biteCooldown > 0 || c.stunTimer > 0 || !c.alive) return;
    c.biteCooldown = C.biteCooldown;
    c.ringTimer = 0; // 音が出る
    var range = 2.5 * c.derived.sizeScale + 0.6;
    var targets = allTargets();
    // 若干のホーミング前進: 前方の相手へ少し向き直って踏み込む
    var homing = L.biteHoming(c, targets, range + 2.6, 1.05);
    if (homing) {
      c.angle += homing.turn;
      var lx = c.x + Math.cos(homing.angle) * homing.lunge;
      var lz = c.z + Math.sin(homing.angle) * homing.lunge;
      if (!map.isSea(lx, lz)) { c.x = lx; c.z = lz; }
      c.knockX += Math.cos(homing.angle) * 2.4;
      c.knockZ += Math.sin(homing.angle) * 2.4;
      range += 0.7;
    }
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (t === c || !t.alive) continue;
      var d2 = dist2(c.x, c.z, t.x, t.z);
      if (d2 > (range + radiusOf(t)) * (range + radiusOf(t))) continue;
      var ang = Math.atan2(t.z - c.z, t.x - c.x);
      if (Math.abs(angleDiff(ang, c.angle)) > 1.25) continue;
      hitWithBite(c, t);
    }
  }
  function hitWithBite(c, t) {
    if (t.isRemote) {
      if (net) net.sendEvent(t.id, {
        type: 'attack', kind: 'bite', damage: c.derived.bleedDps * C.biteDirectMul,
        bleedDps: c.derived.bleedDps, poisonDps: c.derived.poisonDps,
        fromName: c.name, fromLineage: c.lineageId
      });
      return;
    }
    t.bleed = { dps: Math.max(t.bleed.dps, c.derived.bleedDps), timer: C.bleedDuration, sourceId: c.id, sourceLineage: c.lineageId };
    if (c.derived.poisonDps > 0) {
      t.poison = { dps: Math.max(t.poison.dps, c.derived.poisonDps), timer: C.poisonDuration, sourceId: c.id, sourceLineage: c.lineageId };
    }
    applyDamage(t, c.derived.bleedDps * C.biteDirectMul, c.id, c.lineageId);
  }
  function chargeHit(c, t) {
    if (c.chargeCooldown > 0) return;
    c.chargeCooldown = C.chargeCooldown;
    c.ringTimer = 0;
    var kb = C.chargeKnockbackBase + c.derived.chargeDamage * C.chargeKnockbackPerDamage;
    if (t.isRemote) {
      if (net) net.sendEvent(t.id, {
        type: 'attack', kind: 'charge', damage: c.derived.chargeDamage,
        stun: c.derived.chargeStun, knockAngle: c.angle,
        fromName: c.name, fromLineage: c.lineageId
      });
      return;
    }
    t.knockX += Math.cos(c.angle) * kb;
    t.knockZ += Math.sin(c.angle) * kb;
    if (c.derived.chargeStun) t.stunTimer = Math.max(t.stunTimer, C.stunDuration);
    applyDamage(t, c.derived.chargeDamage, c.id, c.lineageId);
  }
  function checkChargeContacts(c, dashing) {
    if (!dashing || c.speed < c.derived.maxSpeed * 1.05) return;
    var targets = allTargets();
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (t === c || !t.alive) continue;
      var rr = radiusOf(c) + radiusOf(t) + 0.25;
      if (dist2(c.x, c.z, t.x, t.z) < rr * rr) chargeHit(c, t);
    }
  }

  // 食べる・飲む（長押し、消化速度に比例）
  function eatTick(c, dt, preferDrink) {
    var food = nearestFood(c, 2.6 * c.derived.sizeScale + 0.8);
    var canDrink = map.nearWater(c.x, c.z);
    var wantDrink = canDrink && (preferDrink || c.water < 35 || !food);
    if (wantDrink && c.water < C.waterMax) {
      c.water = Math.min(C.waterMax, c.water + C.drinkRate * dt);
      return 'drink';
    }
    if (food && c.food < c.derived.foodMax) {
      var eaten = Math.min(c.derived.digestionRate * dt, food.energy,
        (c.derived.foodMax - c.food) / C.foodGainPerEnergy);
      if (eaten > 0) {
        food.energy -= eaten;
        c.food += eaten * C.foodGainPerEnergy;      // 食料ゲージ大幅回復
        c.water += eaten * C.waterGainPerEnergy;    // 水分少し回復
        c.xp += eaten * C.xpPerEnergy * c.derived.xpMultiplier;
        if (food.energy <= 0.05) {
          if (food.type === 'grass') { food.respawnAt = elapsed + rand(18, 38); }
          else { foods.splice(foods.indexOf(food), 1); }
        }
        return 'eat';
      }
    }
    if (canDrink && c.water < C.waterMax) {
      c.water = Math.min(C.waterMax, c.water + C.drinkRate * dt);
      return 'drink';
    }
    return null;
  }

  // ---------- AI ----------
  var waterPoints = [];
  for (var wy = 0; wy < map.N; wy += 2) for (var wx = 0; wx < map.N; wx += 2) {
    var wb = map.biome[wy * map.N + wx];
    if (wb === MAP.BIOME.RIVER || wb === MAP.BIOME.POND) waterPoints.push(map.tileToWorld(wx, wy));
  }
  function nearestWaterPoint(c) {
    var best = null, bestD = Infinity;
    for (var i = 0; i < waterPoints.length; i++) {
      var d = dist2(c.x, c.z, waterPoints[i].x, waterPoints[i].z);
      if (d < bestD) { bestD = d; best = waterPoints[i]; }
    }
    return best;
  }
  function nearestOther(c, maxDist) {
    var best = null, bestD = maxDist * maxDist;
    var list = creatures.concat(player && player.alive ? [player] : []);
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (t === c || !t.alive) continue;
      var d = dist2(c.x, c.z, t.x, t.z);
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  function aiDecide(c) {
    var ai = c.ai;
    var threat = nearestOther(c, 17);
    if (c.hp < c.derived.hpMax * C.aiFleeHpFrac && threat) {
      ai.state = 'flee'; c.fleeingFrom = threat.id; c.fleeSince = elapsed; c.escapeCounted = false;
      return;
    }
    if (threat && strength(threat) > strength(c) * C.aiFleeStrongerRatio && dist2(c.x, c.z, threat.x, threat.z) < 144) {
      ai.state = 'flee'; c.fleeingFrom = threat.id; c.fleeSince = elapsed; c.escapeCounted = false;
      return;
    }
    // 飲み食いは途中でやめない（少し飲んで離れるのを繰り返すと慢性的にゲージが低くなる）
    if (ai.state === 'drink' && c.water < C.aiDrinkUntil) return;
    if ((ai.state === 'graze' || ai.state === 'eatMeat') &&
        c.food < c.derived.foodMax * C.aiEatUntilFrac && c.water >= C.aiDrinkThreshold) return;
    if (c.water < C.aiDrinkThreshold) { ai.state = 'drink'; return; }
    if (c.food < c.derived.foodMax * C.aiEatFoodFrac) {
      var meat = null;
      for (var i = 0; i < foods.length; i++) {
        if (foods[i].type === 'meat' && foods[i].energy > 0 &&
            dist2(c.x, c.z, foods[i].x, foods[i].z) < 900) { meat = foods[i]; break; }
      }
      ai.state = meat ? 'eatMeat' : 'graze';
      return;
    }
    var prey = nearestOther(c, 20);
    if (prey && strength(prey) < strength(c) * C.aiChaseWeakerRatio && c.food < c.derived.foodMax * C.aiChaseFoodFrac) {
      ai.state = 'chase'; ai.targetId = prey.id;
      return;
    }
    if (ai.state !== 'wander' || rng() < 0.4) {
      ai.state = rng() < 0.45 ? 'graze' : 'wander';
      var p = spawnPoint();
      ai.tx = clamp(c.x + rand(-30, 30), -HALF + 5, HALF - 5);
      ai.tz = clamp(c.z + rand(-30, 30), -HALF + 5, HALF - 5);
      if (map.isSea(ai.tx, ai.tz)) { ai.tx = p.x; ai.tz = p.z; }
    }
  }

  function steerTo(c, tx, tz, dt, speedNorm) {
    var desired = Math.atan2(tz - c.z, tx - c.x);
    c.angle = turnToward(c.angle, desired, c.derived.turnRate * dt);
    var facing = Math.abs(angleDiff(desired, c.angle));
    return speedNorm * clamp(1.15 - facing * 0.55, 0.25, 1);
  }

  function updateAI(c, dt) {
    var ai = c.ai;
    if (elapsed >= ai.decideAt) {
      ai.decideAt = elapsed + rand(0.25, 0.5);
      if (ai.state !== 'flee' || elapsed - c.fleeSince > 2.5) aiDecide(c);
    }
    var moveNorm = 0, dashing = false, eating = false;

    // 逃げ切り判定（個体数は変わらない。2026-12-23に減少を廃止）
    if (ai.state === 'flee' && c.fleeingFrom) {
      var pursuer = findCreature(c.fleeingFrom);
      var escaped = !pursuer || !pursuer.alive ||
        dist2(c.x, c.z, pursuer.x, pursuer.z) > C.escapeDistance * C.escapeDistance ||
        (elapsed - c.fleeSince > C.escapeTime && elapsed - c.lastDamageAt > C.escapeNoDamageTime);
      if (escaped) {
        if (!c.escapeCounted) {
          c.escapeCounted = true;
          recordEscape(c.lineageId);
        }
        ai.state = 'wander';
        c.fleeingFrom = null;
      }
    }

    if (ai.state === 'flee') {
      var threat = c.fleeingFrom ? findCreature(c.fleeingFrom) : nearestOther(c, 20);
      if (threat) {
        var away = Math.atan2(c.z - threat.z, c.x - threat.x);
        moveNorm = steerTo(c, c.x + Math.cos(away) * 20, c.z + Math.sin(away) * 20, dt, 1);
        dashing = c.stamina > c.derived.staminaMax * 0.25;
      } else ai.state = 'wander';
    } else if (ai.state === 'chase') {
      var prey = ai.targetId ? findCreature(ai.targetId) : null;
      if (!prey || !prey.alive || dist2(c.x, c.z, prey.x, prey.z) > 34 * 34) {
        ai.state = 'wander';
      } else {
        moveNorm = steerTo(c, prey.x, prey.z, dt, 1);
        var pd = Math.sqrt(dist2(c.x, c.z, prey.x, prey.z));
        dashing = pd > 4 && pd < 16 && c.stamina > c.derived.staminaMax * 0.35;
        if (pd < 2.6 * c.derived.sizeScale + 0.7) tryBite(c);
      }
    } else if (ai.state === 'drink') {
      var wp = nearestWaterPoint(c);
      if (!wp || c.water > 88) ai.state = 'wander';
      else if (map.nearWater(c.x, c.z)) { eating = true; }
      else moveNorm = steerTo(c, wp.x, wp.z, dt, 0.85);
    } else if (ai.state === 'graze' || ai.state === 'eatMeat') {
      var food = nearestFood(c, 46);
      if (!food || (c.food > c.derived.foodMax * 0.92 && ai.state === 'graze')) {
        ai.state = 'wander';
      } else if (dist2(c.x, c.z, food.x, food.z) < 4.4) {
        eating = true;
        c.angle = turnToward(c.angle, Math.atan2(food.z - c.z, food.x - c.x), c.derived.turnRate * dt);
      } else {
        moveNorm = steerTo(c, food.x, food.z, dt, 0.8);
      }
    } else { // wander
      if (dist2(c.x, c.z, ai.tx, ai.tz) < 9) ai.decideAt = 0;
      else moveNorm = steerTo(c, ai.tx, ai.tz, dt, 0.55);
    }

    moveCreature(c, dt, moveNorm, dashing);
    checkChargeContacts(c, dashing);
    if (eating) eatTick(c, dt, ai.state === 'drink');
    survivalTick(c, dt);

    // AIの繁殖（ランダムな育成ルートを継続）
    if (c.alive && c.xp >= c.derived.breedingCost) {
      c.xp -= c.derived.breedingCost;
      c.generation++;
      var choices = L.breedingChoices(c.upgrades, rng, 3);
      if (choices.length && rng() < 0.88) {
        c.upgrades = L.takeUpgrade(c.upgrades, pick(choices).id) || c.upgrades;
      } else {
        var ids = Object.keys(c.upgrades);
        if (ids.length) c.upgrades = L.removeUpgrade(c.upgrades, pick(ids)) || c.upgrades;
      }
      refreshDerived(c);
      c.hp = Math.min(c.derived.hpMax, c.hp + c.derived.hpMax * 0.3);
      buildMesh(c);
    }
  }

  // ---------- 視界 ----------
  var visionCanvas = document.getElementById('vision');
  var vctx = visionCanvas.getContext('2d');
  function resize() {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    visionCanvas.width = window.innerWidth;
    visionCanvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resize);

  var projV = null;
  function project(x, y, z) {
    if (!projV) projV = new THREE.Vector3();
    projV.set(x, y, z).project(camera);
    return {
      x: (projV.x * 0.5 + 0.5) * window.innerWidth,
      y: (-projV.y * 0.5 + 0.5) * window.innerHeight,
      behind: projV.z > 1
    };
  }
  function eyeAngles() {
    var spread = eyeSpread * Math.PI / 180;
    return [player.angle - spread, player.angle + spread];
  }
  // その位置が何個の目に見えているか（0,1,2）
  function eyeCountFor(x, z) {
    var dx = x - player.x, dz = z - player.z;
    var d = Math.sqrt(dx * dx + dz * dz);
    if (d > player.derived.visionRange) return 0;
    if (d < 1.6) return 2;
    var ang = Math.atan2(dz, dx);
    var eyes = eyeAngles();
    var count = 0;
    for (var i = 0; i < 2; i++) {
      if (Math.abs(angleDiff(ang, eyes[i])) <= Math.PI / 4) count++;
    }
    if (count === 0) return 0;
    if (segmentBlocked(player.x, player.z, x, z)) return 0;
    return count;
  }
  function rayDistance(angle, maxDist) {
    var dx = Math.cos(angle), dz = Math.sin(angle);
    var near = obstaclesNear(player.x + dx * maxDist / 2, player.z + dz * maxDist / 2, maxDist / 2 + 3);
    var best = maxDist;
    for (var i = 0; i < near.length; i++) {
      var o = near[i];
      var ox = o.x - player.x, oz = o.z - player.z;
      var t = ox * dx + oz * dz;
      if (t < 0.5 || t > best) continue;
      var perp2 = ox * ox + oz * oz - t * t;
      var rr = o.r * 1.05;
      if (perp2 < rr * rr) {
        var hit = t - Math.sqrt(rr * rr - perp2);
        if (hit > 0.5 && hit < best) best = hit;
      }
    }
    return best;
  }

  var rings = []; // 聴覚の円環 {x,z,at,stealth}
  function emitRing(c, loud) {
    rings.push({ x: c.x, z: c.z, at: elapsed, stealth: c.derived.stealthValue, loud: !!loud, fromId: c.id });
    if (rings.length > 80) rings.shift();
  }

  function drawVision() {
    var w = window.innerWidth, h = window.innerHeight;
    vctx.clearRect(0, 0, w, h);
    if (!player) return;
    // 視界外を薄暗くする
    vctx.globalCompositeOperation = 'source-over';
    vctx.fillStyle = 'rgba(6, 14, 24, 0.66)';
    vctx.fillRect(0, 0, w, h);
    vctx.globalCompositeOperation = 'destination-out';
    var origin = project(player.x, 1, player.z);
    // 自分の周りは常に見える
    vctx.beginPath();
    vctx.arc(origin.x, origin.y, 46, 0, Math.PI * 2);
    vctx.fill();
    var eyes = eyeAngles();
    var range = player.derived.visionRange;
    eyes.forEach(function (center) {
      vctx.beginPath();
      vctx.moveTo(origin.x, origin.y);
      var rays = 72; // 細かくして視界（影）の縁を滑らかに
      for (var i = 0; i <= rays; i++) {
        var a = center - Math.PI / 4 + (Math.PI / 2) * (i / rays);
        var d = rayDistance(a, range);
        var p = project(player.x + Math.cos(a) * d, 0.6, player.z + Math.sin(a) * d);
        vctx.lineTo(p.x, p.y);
      }
      vctx.closePath();
      vctx.fill();
    });
    vctx.globalCompositeOperation = 'source-over';

    // 嗅覚: 軌跡の可視化（隠密度で割った半径内）
    var smellR = player.derived.smellRadius;
    allTargets().forEach(function (c) {
      if (c === player) return;
      var effR = smellR / Math.max(0.2, c.derived.stealthValue);
      c.trail.forEach(function (pt) {
        var age = elapsed - pt.at;
        if (age > 18) return;
        if (dist2(player.x, player.z, pt.x, pt.z) > effR * effR) return;
        var p = project(pt.x, 0.25, pt.z);
        if (p.behind) return;
        vctx.beginPath();
        vctx.fillStyle = 'rgba(250, 204, 21,' + (0.55 * (1 - age / 18)).toFixed(3) + ')';
        vctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        vctx.fill();
      });
    });
    // 聴覚: 音の円環
    var hearR = player.derived.hearingRadius;
    rings = rings.filter(function (r) { return elapsed - r.at < 1.1; });
    rings.forEach(function (r) {
      if (r.fromId === player.id) return;
      var effR = hearR / Math.max(0.2, r.stealth) * (r.loud ? 1.5 : 1);
      if (dist2(player.x, player.z, r.x, r.z) > effR * effR) return;
      var age = elapsed - r.at;
      var p = project(r.x, 0.4, r.z);
      var p2 = project(r.x + age * 7, 0.4, r.z);
      if (p.behind) return;
      vctx.beginPath();
      vctx.strokeStyle = 'rgba(125, 211, 252,' + (0.8 * (1 - age / 1.1)).toFixed(3) + ')';
      vctx.lineWidth = 2.5;
      vctx.arc(p.x, p.y, Math.max(4, Math.abs(p2.x - p.x)), 0, Math.PI * 2);
      vctx.stroke();
    });
    // 名前と体力バー（見えている生き物だけ）
    allTargets().forEach(function (c) {
      if (c === player || !c.alive || !c.mesh.group.visible) return;
      var p = project(c.x, 2.5 * c.mesh.group.scale.y + 0.5, c.z);
      if (p.behind) return;
      vctx.font = '12px sans-serif';
      vctx.textAlign = 'center';
      vctx.fillStyle = 'rgba(0,0,0,0.55)';
      var label = c.name + ' Lv' + c.generation + (c.isRemote ? ' 🌐' : '');
      vctx.fillText(label, p.x + 1, p.y + 1);
      vctx.fillStyle = c.isRemote ? '#7dd3fc' : '#ffffff';
      vctx.fillText(label, p.x, p.y);
      var bw = 44, frac = clamp(c.hp / c.derived.hpMax, 0, 1);
      vctx.fillStyle = 'rgba(0,0,0,0.55)';
      vctx.fillRect(p.x - bw / 2, p.y + 5, bw, 5);
      vctx.fillStyle = frac > 0.35 ? '#4ade80' : '#e5484d';
      vctx.fillRect(p.x - bw / 2, p.y + 5, bw * frac, 5);
    });
  }

  function updateVisibility() {
    allTargets().forEach(function (c) {
      if (c === player) { c.mesh.group.visible = true; return; }
      var count = eyeCountFor(c.x, c.z);
      c.mesh.group.visible = count > 0;
      // 片目のみ: 初期サイズ / 両目: 本当のサイズ
      var s = count === 2 ? c.derived.sizeScale : 1;
      c.mesh.group.scale.setScalar(s);
    });
    player.mesh.group.scale.setScalar(player.derived.sizeScale);
  }

  // ---------- オンライン ----------
  var net = null, netStatus = 'offline';
  var seenKillEvents = {};
  function setupNet() {
    net = window.GEN_NET.connect({
      room: room, seed: seed, id: playerId,
      onStatus: function (s) {
        netStatus = s;
        updateOnlineLabel();
      },
      onState: function (senderId, data) {
        // 受信データの検証・クランプ
        if (typeof data.x !== 'number' || typeof data.z !== 'number' ||
            !isFinite(data.x) || !isFinite(data.z)) return;
        var x = clamp(data.x, -HALF + 2, HALF - 2);
        var z = clamp(data.z, -HALF + 2, HALF - 2);
        var upgrades = L.sanitizeUpgrades(data.upgrades);
        var name = typeof data.name === 'string' ? data.name.slice(0, 16) : 'ななし';
        var lineageId = 'remote-' + senderId;
        var lineage = addLineage(lineageId, name + 'の系統', upgrades, 'オンラインプレイヤー',
          typeof data.pop === 'number' ? clamp(data.pop, 0, 999) : 1);
        lineage.build = upgrades;
        if (typeof data.pop === 'number') lineage.pop = clamp(data.pop, 0, 999);
        var remote = remotes[senderId];
        if (!remote) {
          remote = makeCreature({
            id: senderId, name: name, lineageId: lineageId, upgrades: upgrades,
            color: 0x4a9ec9, x: x, z: z, isRemote: true,
            generation: clamp(data.generation | 0, 1, 999)
          });
          remotes[senderId] = remote;
          log(name + 'が島に現れた 🌐');
          if (onlineBuilds.length < 12) onlineBuilds.push(upgrades);
        }
        remote.name = name;
        remote.targetX = x; remote.targetZ = z;
        remote.targetAngle = typeof data.angle === 'number' && isFinite(data.angle) ? data.angle : remote.angle;
        remote.generation = clamp(data.generation | 0, 1, 999);
        if (typeof data.hpFrac === 'number') {
          remote.hp = clamp(data.hpFrac, 0, 1) * remote.derived.hpMax;
        }
        if (JSON.stringify(remote.upgrades) !== JSON.stringify(upgrades)) {
          remote.upgrades = upgrades;
          refreshDerived(remote);
          buildMesh(remote);
        }
        remote.lastSeenAt = performance.now();
        updateOnlineLabel();
      },
      onEvent: function (data) {
        if (data.type === 'attack' && player && player.alive && gameState === 'playing') {
          var damage = clamp(typeof data.damage === 'number' ? data.damage : 0, 0, 80);
          var fromLineage = typeof data.fromLineage === 'string' ? data.fromLineage.slice(0, 48) : null;
          if (data.kind === 'bite') {
            player.bleed = { dps: clamp(data.bleedDps || 0, 0, 30), timer: C.bleedDuration, sourceId: data.from, sourceLineage: fromLineage };
            if (data.poisonDps > 0) {
              player.poison = { dps: clamp(data.poisonDps, 0, 30), timer: C.poisonDuration, sourceId: data.from, sourceLineage: fromLineage };
            }
          } else if (data.kind === 'charge') {
            if (data.stun) player.stunTimer = Math.max(player.stunTimer, C.stunDuration);
            if (typeof data.knockAngle === 'number') {
              player.knockX += Math.cos(data.knockAngle) * 8;
              player.knockZ += Math.sin(data.knockAngle) * 8;
            }
          }
          applyDamage(player, damage, data.from, fromLineage);
        } else if (data.type === 'kill' && data.eventId && !seenKillEvents[data.eventId]) {
          seenKillEvents[data.eventId] = true;
          recordKill(
            typeof data.killerLineage === 'string' ? data.killerLineage : null,
            typeof data.victimLineage === 'string' ? data.victimLineage : null);
        }
      }
    });
  }
  function updateOnlineLabel() {
    var el = document.getElementById('hud-online');
    var count = Object.keys(remotes).length + 1;
    if (netStatus === 'online') {
      el.textContent = '🌐 オンライン ' + count + '人（room: ' + room + '）';
      el.className = 'online';
    } else if (netStatus === 'connecting') {
      el.textContent = '接続中…';
      el.className = '';
    } else {
      el.textContent = 'オフライン（AIモブと遊べます）';
      el.className = 'offline';
    }
    var ss = document.getElementById('start-status');
    if (ss) ss.textContent = '島シード: ' + seed + ' / ルーム: ' + room +
      '（URLに ?seed=好きな文字&room=部屋名 を付けると別の島・部屋になります）';
  }
  var publishTimer = 0;
  function publishState(dt) {
    publishTimer -= dt;
    if (publishTimer > 0 || !net || !player) return;
    publishTimer = 1 / C.netPublishHz;
    net.publishState({
      name: player.name, x: Math.round(player.x * 100) / 100, z: Math.round(player.z * 100) / 100,
      angle: Math.round(player.angle * 1000) / 1000,
      hpFrac: clamp(player.hp / player.derived.hpMax, 0, 1),
      upgrades: player.upgrades, generation: player.generation,
      pop: lineages[player.lineageId] ? lineages[player.lineageId].pop : 1
    });
  }

  // ---------- 入力 ----------
  var keys = {};
  var joy = { active: false, x: 0, y: 0 };
  var touch = { bite: false, dash: false, eat: false };
  window.addEventListener('keydown', function (e) {
    keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(e.code) >= 0) e.preventDefault();
    if (e.code === 'KeyB' && gameState === 'playing') openBreed();
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });

  var joystickEl = document.getElementById('joystick');
  var knobEl = document.getElementById('joystick-knob');
  function joyMove(e) {
    var rect = joystickEl.getBoundingClientRect();
    var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    var dx = e.clientX - cx, dy = e.clientY - cy;
    var len = Math.sqrt(dx * dx + dy * dy), max = rect.width / 2;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    joy.x = dx / max; joy.y = dy / max;
    knobEl.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
  }
  joystickEl.addEventListener('pointerdown', function (e) {
    joy.active = true;
    joystickEl.setPointerCapture(e.pointerId);
    joyMove(e);
  });
  joystickEl.addEventListener('pointermove', function (e) { if (joy.active) joyMove(e); });
  function joyEnd() {
    joy.active = false; joy.x = 0; joy.y = 0;
    knobEl.style.transform = 'translate(-50%, -50%)';
  }
  joystickEl.addEventListener('pointerup', joyEnd);
  joystickEl.addEventListener('pointercancel', joyEnd);
  function bindHold(id, prop) {
    var el = document.getElementById(id);
    el.addEventListener('pointerdown', function (e) { e.preventDefault(); touch[prop] = true; });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
      el.addEventListener(ev, function () { touch[prop] = false; });
    });
  }
  bindHold('tb-bite', 'bite');
  bindHold('tb-dash', 'dash');
  bindHold('tb-eat', 'eat');
  document.getElementById('tb-breed').addEventListener('click', function () {
    if (gameState === 'playing') openBreed();
  });

  function updatePlayer(dt) {
    var d = player.derived;
    var moveNorm = 0;
    var joyLen = Math.sqrt(joy.x * joy.x + joy.y * joy.y);
    if (joy.active && joyLen > 0.18) {
      var desired = Math.atan2(joy.y, joy.x); // 画面上 = -z
      player.angle = turnToward(player.angle, desired, d.turnRate * dt);
      moveNorm = clamp(joyLen, 0, 1);
    } else {
      if (keys.KeyA || keys.ArrowLeft) player.angle -= d.turnRate * dt;
      if (keys.KeyD || keys.ArrowRight) player.angle += d.turnRate * dt;
      if (keys.KeyW || keys.ArrowUp) moveNorm = 1;
      if (keys.KeyS || keys.ArrowDown) moveNorm = -0.45;
    }
    var dashing = (keys.ShiftLeft || keys.ShiftRight || touch.dash) && moveNorm > 0.1;
    moveCreature(player, dt, moveNorm, dashing);
    checkChargeContacts(player, dashing);
    if (keys.Space || keys.KeyJ || touch.bite) tryBite(player);
    if (keys.KeyE || touch.eat) eatTick(player, dt);
    survivalTick(player, dt);

    // プレイヤーの逃げ切り判定
    if (playerFleeFrom && !playerEscapeCounted) {
      var pursuer = findCreature(playerFleeFrom);
      if (!pursuer || !pursuer.alive ||
          dist2(player.x, player.z, pursuer.x, pursuer.z) > C.escapeDistance * C.escapeDistance ||
          (elapsed - playerFleeSince > C.escapeTime && elapsed - player.lastDamageAt > C.escapeNoDamageTime)) {
        playerEscapeCounted = true;
        recordEscape(player.lineageId);
        playerFleeFrom = null;
      }
    }
  }

  // ---------- UI ----------
  function $(id) { return document.getElementById(id); }
  function syncEyeUI() {
    $('eye-spread').value = eyeSpread;
    $('start-eye-spread').value = eyeSpread;
    $('eye-spread-val').textContent = eyeSpread;
    $('start-eye-spread-val').textContent = eyeSpread;
    applyEyePlacement();
  }
  $('eye-spread').addEventListener('input', function (e) { eyeSpread = +e.target.value; syncEyeUI(); });
  $('start-eye-spread').addEventListener('input', function (e) { eyeSpread = +e.target.value; syncEyeUI(); });

  function togglePanel(id) {
    ['panel-eye', 'panel-stats', 'panel-pop'].forEach(function (p) {
      if (p === id) $(p).classList.toggle('hidden');
      else $(p).classList.add('hidden');
    });
    renderPanels();
  }
  $('btn-eye').addEventListener('click', function () { togglePanel('panel-eye'); });
  $('btn-stats').addEventListener('click', function () { togglePanel('panel-stats'); });
  $('btn-pop').addEventListener('click', function () { togglePanel('panel-pop'); });

  function renderPanels() {
    if (!player) return;
    var d = player.derived;
    var rows = L.STATS.map(function (s) {
      return '<tr><td>' + s.name + (s.note ? '（' + s.note + '）' : '') + '</td><td>Lv' +
        d.levels[s.key] + '</td><td>' + d.values[s.key].toFixed(2) + '</td></tr>';
    }).join('');
    var upList = Object.keys(player.upgrades).map(function (id) {
      return L.UPGRADE_BY_ID[id].name + '×' + player.upgrades[id];
    }).join('、') || 'なし';
    $('panel-stats').innerHTML = '<h3>能力値（定数×1.2^レベル）</h3><table>' + rows + '</table>' +
      '<p class="panel-note">強化: ' + esc(upList) + '<br>毒攻撃 ' + d.poisonDps.toFixed(1) +
      '/s / 視野 ' + d.visionRange.toFixed(0) + ' / 繁殖コスト ' + d.breedingCost.toFixed(1) + '</p>';
    var sorted = Object.keys(lineages).map(function (id) { return lineages[id]; })
      .sort(function (a, b) { return b.pop - a.pop; });
    $('panel-pop').innerHTML = '<h3>系統の個体数</h3><table>' + sorted.map(function (lin) {
      var mark = player && lin.id === player.lineageId ? ' ★あなた' : '';
      return '<tr><td>' + esc(lin.name) + mark + '<br><span style="opacity:.7">' + esc(lin.source) +
        '</span></td><td>' + (Math.round(lin.pop * 10) / 10) + '</td></tr>';
    }).join('') + '</table><p class="panel-note">倒すと+1、倒されると-1。逃げ切っても個体数は変わりません。個体数が多い系統ほどモブが増えます。</p>';
  }

  function updateHUD() {
    if (!player) return;
    var d = player.derived;
    function setGauge(id, numId, val, max) {
      $(id).style.width = clamp(val / max * 100, 0, 100) + '%';
      $(numId).textContent = Math.ceil(val) + ' / ' + Math.ceil(max);
    }
    setGauge('g-hp', 'g-hp-num', player.hp, d.hpMax);
    setGauge('g-food', 'g-food-num', player.food, d.foodMax);
    setGauge('g-water', 'g-water-num', player.water, C.waterMax);
    setGauge('g-stamina', 'g-stamina-num', player.stamina, d.staminaMax);
    setGauge('g-breed', 'g-breed-num', Math.min(player.xp, d.breedingCost), d.breedingCost);
    $('hud-gen').textContent = '第' + player.generation + '世代・死亡' + playerState.deaths + '/3';
    $('hud-biome').textContent = MAP.BIOME_NAME[map.biomeAt(player.x, player.z)];
    $('tb-breed').classList.toggle('hidden', player.xp < d.breedingCost);
    // プロンプト
    var prompt = '';
    if (gameState === 'playing') {
      if (player.xp >= d.breedingCost) prompt = '繁殖できる！ Bキー / 繁殖ボタン';
      else {
        var food = nearestFood(player, 2.6 * d.sizeScale + 0.8);
        if (map.nearWater(player.x, player.z) && (player.water < 35 || !food)) prompt = 'E長押し: 水を飲む';
        else if (food) prompt = 'E長押し: ' + (food.type === 'meat' ? '肉' : '草') + 'を食べる（エネルギー ' + Math.ceil(food.energy) + '）';
        else if (map.nearWater(player.x, player.z)) prompt = 'E長押し: 水を飲む';
        else if (player.food <= 0) prompt = '⚠ 食料が空！体力が減っている';
        else if (player.water <= 0) prompt = '⚠ 水分が空！スタミナが減っている';
      }
    }
    $('prompt').textContent = prompt;
    $('prompt').classList.toggle('hidden', !prompt);
  }

  var minimapCtx = $('minimap').getContext('2d');
  var mapCanvas = map.makeCanvas();
  function drawMinimap() {
    if (!player) return;
    var s = 112;
    minimapCtx.drawImage(mapCanvas, 0, 0, s, s);
    function dot(x, z, color, r) {
      minimapCtx.fillStyle = color;
      minimapCtx.beginPath();
      minimapCtx.arc((x + HALF) / (HALF * 2) * s, (z + HALF) / (HALF * 2) * s, r, 0, Math.PI * 2);
      minimapCtx.fill();
    }
    creatures.forEach(function (c) { if (c.mesh.group.visible) dot(c.x, c.z, '#e5484d', 2.5); });
    Object.keys(remotes).forEach(function (id) {
      var r = remotes[id];
      if (r.mesh.group.visible) dot(r.x, r.z, '#7dd3fc', 3);
    });
    dot(player.x, player.z, '#ffffff', 3.5);
  }

  // ---------- 繁殖 ----------
  function openBreed() {
    if (!player || player.xp < player.derived.breedingCost) return;
    gameState = 'breeding';
    $('breed-sub').textContent = '第' + player.generation + '世代 → 第' + (player.generation + 1) +
      '世代。全ての強化はトレードオフで、各3回まで。能力が1を下回る強化は選べません。';
    var choices = L.breedingChoices(player.upgrades, rng, 3);
    $('breed-choices').innerHTML = choices.length ? '' : '<p>取れる強化がありません。取り消しを選んでください。</p>';
    choices.forEach(function (u) {
      var btn = document.createElement('button');
      btn.className = 'breed-card';
      btn.innerHTML = '<b>' + esc(u.name) + '</b>（現在 ' + L.stacksOf(player.upgrades, u.id) + ' / 3）' +
        '<span class="desc">' + esc(L.upgradeDescription(u)) + '</span>';
      btn.addEventListener('click', function () { chooseBreed(u.id, false); });
      $('breed-choices').appendChild(btn);
    });
    var removeWrap = $('breed-remove');
    removeWrap.innerHTML = '';
    var ids = Object.keys(player.upgrades);
    $('breed-remove-wrap').style.display = ids.length ? '' : 'none';
    ids.forEach(function (id) {
      var btn = document.createElement('button');
      btn.textContent = L.UPGRADE_BY_ID[id].name + '×' + player.upgrades[id] + ' を取り消す';
      btn.addEventListener('click', function () { chooseBreed(id, true); });
      removeWrap.appendChild(btn);
    });
    $('breed-modal').classList.remove('hidden');
  }
  function chooseBreed(id, isRemove) {
    var next = isRemove ? L.removeUpgrade(player.upgrades, id) : L.takeUpgrade(player.upgrades, id);
    if (!next) return;
    player.xp -= player.derived.breedingCost;
    playerState = L.recordBreeding(playerState, next);
    player.upgrades = playerState.upgrades;
    player.generation = playerState.generation;
    savePlayerState();
    refreshDerived(player);
    player.hp = Math.min(player.derived.hpMax, player.hp + player.derived.hpMax * 0.35);
    buildMesh(player);
    saveBuild(player.name, player.upgrades, player.generation);
    closeBreed();
  }
  function closeBreed() {
    $('breed-modal').classList.add('hidden');
    if (gameState === 'breeding') gameState = 'playing';
  }
  $('btn-breed-later').addEventListener('click', closeBreed);

  // ---------- 死亡・再開 ----------
  // 負けても元と同じ種・同じ世代で再開。同じ世代で3回死んだら1世代前に戻る。
  function showDeath(killer) {
    gameState = 'dead';
    var mins = Math.floor((elapsed - survivalStart) / 60);
    var secs = Math.floor((elapsed - survivalStart) % 60);
    var note = lastDeathReverted
      ? '同じ世代で3回死んだので、第' + playerState.generation + '世代に戻って再開します。'
      : '同じ種・同じ世代（第' + playerState.generation + '世代）で再開できます。死亡 ' +
        playerState.deaths + '/3（3回で1世代前に戻ります）';
    $('death-info').innerHTML =
      (killer ? esc(killer.name) + 'に倒された。<br>' : '力尽きた。<br>') +
      '第' + player.generation + '世代 / 生存 ' + mins + '分' + secs + '秒 / 倒した数 ' + player.kills +
      '<br>系統の個体数: ' + fmtPop(player.lineageId) + '<br>' + note;
    $('btn-restart').textContent = lastDeathReverted
      ? '第' + playerState.generation + '世代に戻って再開'
      : '同じ種で再開';
    $('death-screen').classList.remove('hidden');
  }
  $('btn-restart').addEventListener('click', function () {
    $('death-screen').classList.add('hidden');
    var p = safeSpawnPoint();
    player.upgrades = playerState.upgrades;
    player.generation = playerState.generation;
    refreshDerived(player, true);
    player.x = p.x; player.z = p.z;
    player.angle = rand(0, Math.PI * 2);
    player.speed = 0; player.knockX = 0; player.knockZ = 0;
    player.hp = player.derived.hpMax;
    player.food = player.derived.foodMax * 0.8;
    player.water = C.waterMax * 0.85;
    player.stamina = player.derived.staminaMax;
    if (lastDeathReverted) player.xp = 0;
    player.bleed = { dps: 0, timer: 0, sourceId: null, sourceLineage: null };
    player.poison = { dps: 0, timer: 0, sourceId: null, sourceLineage: null };
    player.stunTimer = 0;
    player.lastAttackerId = null;
    player.lastAttackerLineage = null;
    playerFleeFrom = null;
    playerEscapeCounted = true;
    player.alive = true;
    if (lineages[player.lineageId]) lineages[player.lineageId].build = player.upgrades;
    buildMesh(player);
    survivalStart = elapsed;
    gameState = 'playing';
    if (lastDeathReverted) log('第' + player.generation + '世代に戻った');
    lastDeathReverted = false;
  });

  // ---------- 食料の描画更新 ----------
  var dummyM = null;
  function updateFoodMeshes() {
    if (!dummyM) dummyM = new THREE.Object3D();
    var grassItems = foods.filter(function (f) { return f.type === 'grass'; });
    grassItems.forEach(function (f, i) {
      var visible = f.energy > 0.05 && eyeCountFor(f.x, f.z) > 0;
      var s = visible ? 0.5 + 0.7 * (f.energy / f.maxEnergy) : 0.0001;
      dummyM.position.set(f.x, 0.4 * s, f.z);
      dummyM.scale.setScalar(s);
      dummyM.rotation.set(0, f.x * 3.7, 0);
      dummyM.updateMatrix();
      grassMesh.setMatrixAt(i, dummyM.matrix);
    });
    grassMesh.instanceMatrix.needsUpdate = true;
    var meats = foods.filter(function (f) { return f.type === 'meat' && f.energy > 0.05; }).slice(0, 64);
    for (var i = 0; i < 64; i++) {
      var f2 = meats[i];
      if (f2 && eyeCountFor(f2.x, f2.z) > 0) {
        var s2 = 0.6 + Math.min(1.4, f2.energy / 60);
        dummyM.position.set(f2.x, 0.35 * s2, f2.z);
        dummyM.scale.setScalar(s2);
      } else {
        dummyM.position.set(0, -10, 0);
        dummyM.scale.setScalar(0.0001);
      }
      dummyM.rotation.set(0, i * 1.3, 0);
      dummyM.updateMatrix();
      meatMesh.setMatrixAt(i, dummyM.matrix);
    }
    meatMesh.instanceMatrix.needsUpdate = true;
  }
  function updateFoods(dt) {
    for (var i = foods.length - 1; i >= 0; i--) {
      var f = foods[i];
      if (f.type === 'grass' && f.energy <= 0.05 && f.respawnAt && elapsed >= f.respawnAt) spawnGrass(f);
      if (f.type === 'meat' && f.expiresAt && elapsed > f.expiresAt) foods.splice(i, 1);
    }
  }

  // ---------- メインループ ----------
  var lastTime = performance.now();
  var hudTimer = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (gameState === 'playing') {
      elapsed += dt;
      updatePlayer(dt);
      creatures.slice().forEach(function (c) { if (c.alive) updateAI(c, dt); });
      // 生き物同士の押し合い
      var list = allTargets();
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var a = list[i], b = list[j];
          if (a.isRemote || b.isRemote) continue;
          var rr = radiusOf(a) + radiusOf(b);
          var d2 = dist2(a.x, a.z, b.x, b.z);
          if (d2 < rr * rr && d2 > 0.0001) {
            var dist = Math.sqrt(d2), push = (rr - dist) / 2;
            var ux = (b.x - a.x) / dist, uz = (b.z - a.z) / dist;
            if (!a.isPlayer) { a.x -= ux * push; a.z -= uz * push; }
            if (!b.isPlayer) { b.x += ux * push; b.z += uz * push; }
          }
        }
      }
      updateFoods(dt);
      publishState(dt);
      // 音の円環の発生（移動音）
      list.forEach(function (c) {
        if (c.ringTimer <= 0 && Math.abs(c.speed) > c.derived.maxSpeed * 0.55) {
          c.ringTimer = 1.15;
          emitRing(c, false);
        } else if (c.ringTimer <= 0 && c.biteCooldown > 0.45) {
          c.ringTimer = 0.6;
          emitRing(c, true);
        }
      });
    } else if (gameState === 'breeding' || gameState === 'dead') {
      publishState(dt); // 選択中・死亡後もオンライン表示を維持
    }
    // リモートプレイヤーの補間とタイムアウト
    Object.keys(remotes).forEach(function (id) {
      var r = remotes[id];
      if (now - r.lastSeenAt > 6000) {
        scene.remove(r.mesh.group);
        delete remotes[id];
        updateOnlineLabel();
        return;
      }
      r.x += (r.targetX - r.x) * Math.min(1, dt * 8);
      r.z += (r.targetZ - r.z) * Math.min(1, dt * 8);
      r.angle = turnToward(r.angle, r.targetAngle, dt * 6);
      r.speed = Math.sqrt(dist2(r.x, r.z, r.targetX, r.targetZ)) * 2;
      r.trailTimer -= dt;
      if (r.trailTimer <= 0 && r.speed > 0.8) {
        r.trailTimer = 0.7;
        r.trail.push({ x: r.x, z: r.z, at: elapsed });
        if (r.trail.length > 26) r.trail.shift();
      }
    });

    // メッシュ同期
    if (player) {
      allTargets().forEach(function (c) {
        c.mesh.group.position.set(c.x, 0, c.z);
        c.mesh.group.rotation.y = -c.angle;
        var speedNorm = clamp(Math.abs(c.speed) / Math.max(1, c.derived.maxSpeed), 0, 1.6);
        c.mesh.animate(dt, c.alive ? speedNorm : 0, elapsed);
      });
      // カメラ追従（斜め上から、フレームレートに依存しない指数減衰で滑らかに）
      var camTargetX = player.x, camTargetZ = player.z;
      var camK = 1 - Math.exp(-dt * 5);
      camera.position.x += (camTargetX - camera.position.x) * camK;
      camera.position.z += (camTargetZ + 19 - camera.position.z) * camK;
      camera.position.y = 33;
      camera.lookAt(camera.position.x, 0, camera.position.z - 19 + 2.5);
    }
    updateSun();
    updateVisibility();
    updateFoodMeshes();
    renderer.render(scene, camera);
    drawVision();
    hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.22;
      updateHUD();
      drawMinimap();
      renderLog();
      if (!$('panel-stats').classList.contains('hidden') ||
          !$('panel-pop').classList.contains('hidden')) renderPanels();
    }
  }

  // ---------- 初期化 ----------
  var storedName = '';
  try { storedName = localStorage.getItem('geneticer_name') || ''; } catch (e) { /* ignore */ }
  if (storedName) $('player-name').value = storedName;
  createPlayer(storedName || 'ななしの生き物');
  for (var mi = 0; mi < C.mobCount; mi++) spawnMob();
  camera.position.set(player.x, 33, player.z + 19);
  resize();
  syncEyeUI();
  setupNet();
  updateOnlineLabel();
  requestAnimationFrame(frame);

  $('btn-start').addEventListener('click', function () {
    var name = $('player-name').value.trim().slice(0, 16) || 'ななしの生き物';
    player.name = name;
    if (lineages[player.lineageId]) lineages[player.lineageId].name = name + 'の系統';
    try { localStorage.setItem('geneticer_name', name); } catch (e) { /* ignore */ }
    $('start-screen').classList.add('hidden');
    $('hud').classList.remove('hidden');
    gameState = 'playing';
    survivalStart = elapsed;
  });
})();
