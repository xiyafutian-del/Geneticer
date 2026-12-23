// Geneticer 島マップ生成（シード付き: 同じシード = 全員同じ島）
(function (root) {
  'use strict';
  var L = root.GEN_LOGIC;
  var C = root.GEN_CONFIG;

  var BIOME = { SEA: 0, BEACH: 1, PLAIN: 2, FOREST: 3, MOUNTAIN: 4, RIVER: 5, POND: 6, MUD: 7 };
  var BIOME_NAME = ['海', '浜辺', '平原', '森', '山', '川', '池', '泥'];
  var BIOME_COLOR = ['#1d5f8a', '#e3d29b', '#7fae4c', '#3f7a38', '#8a8378', '#2e7fb8', '#2e7fb8', '#6b5636'];

  function makeNoise(rng, cells) {
    var grid = [];
    for (var i = 0; i <= cells; i++) {
      grid.push([]);
      for (var j = 0; j <= cells; j++) grid[i].push(rng());
    }
    function smooth(t) { return t * t * (3 - 2 * t); }
    return function (x, y) { // x,y: 0..1
      var gx = Math.min(cells - 0.001, Math.max(0, x * cells));
      var gy = Math.min(cells - 0.001, Math.max(0, y * cells));
      var ix = Math.floor(gx), iy = Math.floor(gy);
      var fx = smooth(gx - ix), fy = smooth(gy - iy);
      var a = grid[iy][ix], b = grid[iy][ix + 1], c = grid[iy + 1][ix], d = grid[iy + 1][ix + 1];
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
  }

  function generate(seedStr) {
    var N = C.mapTiles, TS = C.tileSize, HALF = (N * TS) / 2;
    var rng = L.mulberry32(L.hashSeed(seedStr));
    var elevNoise1 = makeNoise(rng, 6), elevNoise2 = makeNoise(rng, 14);
    var moistNoise = makeNoise(rng, 8);
    var elev = new Float32Array(N * N);
    var biome = new Uint8Array(N * N);

    for (var ty = 0; ty < N; ty++) {
      for (var tx = 0; tx < N; tx++) {
        var u = tx / (N - 1), v = ty / (N - 1);
        var dx = u - 0.5, dy = v - 0.5;
        var dist = Math.sqrt(dx * dx + dy * dy) * 2; // 0中心〜1.41角
        var e = elevNoise1(u, v) * 0.72 + elevNoise2(u, v) * 0.28;
        e = e * 1.35 - Math.pow(Math.max(0, dist - 0.25), 1.7) * 1.05; // 島の形（周りは海）
        elev[ty * N + tx] = e;
        var moist = moistNoise(u, v);
        var b;
        if (e < 0.30) b = BIOME.SEA;
        else if (e < 0.36) b = BIOME.BEACH;
        else if (e > 0.82) b = BIOME.MOUNTAIN;
        else if (moist > 0.55) b = BIOME.FOREST;
        else b = BIOME.PLAIN;
        biome[ty * N + tx] = b;
      }
    }

    function idx(tx, ty) { return ty * N + tx; }
    function inBounds(tx, ty) { return tx >= 0 && ty >= 0 && tx < N && ty < N; }

    // 川: 内陸の高所から海へ向かって掘る
    var startTx = N >> 1, startTy = N >> 1, bestE = -1;
    for (var i = 0; i < 400; i++) {
      var rx = Math.floor(N * 0.3 + rng() * N * 0.4), ry = Math.floor(N * 0.3 + rng() * N * 0.4);
      if (elev[idx(rx, ry)] > bestE && elev[idx(rx, ry)] < 0.95) {
        bestE = elev[idx(rx, ry)]; startTx = rx; startTy = ry;
      }
    }
    var cx = startTx, cy = startTy;
    var dirx = cx < N / 2 ? -1 : 1, diry = (rng() - 0.5) * 1.4;
    for (var step = 0; step < N * 3; step++) {
      if (!inBounds(cx, cy)) break;
      if (biome[idx(cx, cy)] === BIOME.SEA && step > 6) break;
      biome[idx(cx, cy)] = BIOME.RIVER;
      // 両岸は泥
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var nx = cx + d[0], ny = cy + d[1];
        if (inBounds(nx, ny) && biome[idx(nx, ny)] !== BIOME.SEA && biome[idx(nx, ny)] !== BIOME.RIVER) {
          if (rng() < 0.75) biome[idx(nx, ny)] = BIOME.MUD;
        }
      });
      diry += (rng() - 0.5) * 0.7;
      diry = Math.max(-1.2, Math.min(1.2, diry));
      if (rng() < Math.abs(dirx) / (Math.abs(dirx) + Math.abs(diry))) cx += dirx;
      else cy += diry > 0 ? 1 : -1;
    }

    // 池: 低地に2〜3個
    var ponds = 2 + Math.floor(rng() * 2);
    for (var p = 0; p < ponds; p++) {
      for (var tries = 0; tries < 200; tries++) {
        var px = 14 + Math.floor(rng() * (N - 28)), py = 14 + Math.floor(rng() * (N - 28));
        var pb = biome[idx(px, py)];
        if (pb === BIOME.PLAIN || pb === BIOME.FOREST) {
          var r = 2 + Math.floor(rng() * 3);
          for (var oy = -r; oy <= r; oy++) for (var ox = -r; ox <= r; ox++) {
            if (ox * ox + oy * oy <= r * r && inBounds(px + ox, py + oy)) {
              biome[idx(px + ox, py + oy)] = BIOME.POND;
            }
          }
          // 周囲に泥の輪
          for (var oy2 = -r - 1; oy2 <= r + 1; oy2++) for (var ox2 = -r - 1; ox2 <= r + 1; ox2++) {
            var d2 = ox2 * ox2 + oy2 * oy2;
            if (d2 > r * r && d2 <= (r + 1) * (r + 1) && inBounds(px + ox2, py + oy2) &&
                biome[idx(px + ox2, py + oy2)] !== BIOME.SEA) {
              biome[idx(px + ox2, py + oy2)] = BIOME.MUD;
            }
          }
          break;
        }
      }
    }

    function tileToWorld(tx, ty) {
      return { x: (tx + 0.5) * TS - HALF, z: (ty + 0.5) * TS - HALF };
    }
    function worldToTile(x, z) {
      return {
        tx: Math.max(0, Math.min(N - 1, Math.floor((x + HALF) / TS))),
        ty: Math.max(0, Math.min(N - 1, Math.floor((z + HALF) / TS)))
      };
    }
    function biomeAt(x, z) {
      var t = worldToTile(x, z);
      return biome[idx(t.tx, t.ty)];
    }
    function isWater(x, z) {
      var b = biomeAt(x, z);
      return b === BIOME.RIVER || b === BIOME.POND;
    }
    function nearWater(x, z) {
      return isWater(x, z) || isWater(x + TS, z) || isWater(x - TS, z) ||
             isWater(x, z + TS) || isWater(x, z - TS);
    }
    function isSea(x, z) { return biomeAt(x, z) === BIOME.SEA; }

    // 障害物（木・岩）: 視界を遮り、当たり判定を持つ
    // 2026-12-23調整: マップ面積4倍に対して出現率を約1/4に下げ、
    // 最低間隔も空けて密度を大幅に減らした（森・山のまとまりは残る）
    var obstacles = [];
    var obstacleCells = {}; // 最低間隔チェック用の空間ハッシュ
    var MIN_GAP = 3.4;
    function tooClose(x, z) {
      var gx = Math.floor(x / MIN_GAP), gz = Math.floor(z / MIN_GAP);
      for (var ax = gx - 1; ax <= gx + 1; ax++) for (var az = gz - 1; az <= gz + 1; az++) {
        var cell = obstacleCells[ax + ',' + az];
        if (!cell) continue;
        for (var ci = 0; ci < cell.length; ci++) {
          var dx = cell[ci].x - x, dz = cell[ci].z - z;
          if (dx * dx + dz * dz < MIN_GAP * MIN_GAP) return true;
        }
      }
      return false;
    }
    for (var oy3 = 0; oy3 < N; oy3++) {
      for (var ox3 = 0; ox3 < N; ox3++) {
        var bb = biome[idx(ox3, oy3)];
        var roll = rng();
        var type = null;
        if (bb === BIOME.FOREST && roll < 0.07) type = 'tree';
        else if (bb === BIOME.PLAIN && roll < 0.01) type = 'tree';
        else if (bb === BIOME.MOUNTAIN && roll < 0.06) type = 'rock';
        else if ((bb === BIOME.PLAIN || bb === BIOME.BEACH) && roll < 0.005) type = 'rock';
        if (!type) continue;
        var w = tileToWorld(ox3, oy3);
        var ox = w.x + (rng() - 0.5) * TS * 0.7;
        var oz = w.z + (rng() - 0.5) * TS * 0.7;
        if (tooClose(ox, oz)) continue;
        var obstacle = {
          x: ox,
          z: oz,
          r: type === 'tree' ? 0.55 : 0.95,
          type: type,
          scale: 0.8 + rng() * 0.7,
          rot: rng() * Math.PI * 2
        };
        obstacles.push(obstacle);
        var cellKey = Math.floor(ox / MIN_GAP) + ',' + Math.floor(oz / MIN_GAP);
        (obstacleCells[cellKey] = obstacleCells[cellKey] || []).push(obstacle);
      }
    }

    function randomPoint(rng2, allowed) {
      for (var t = 0; t < 300; t++) {
        var x = (rng2() * 2 - 1) * (HALF - 4);
        var z = (rng2() * 2 - 1) * (HALF - 4);
        if (allowed.indexOf(biomeAt(x, z)) >= 0) return { x: x, z: z };
      }
      // フォールバック: グリッドを走査して必ず陸地を返す
      for (var ty2 = 0; ty2 < N; ty2++) for (var tx2 = 0; tx2 < N; tx2++) {
        if (allowed.indexOf(biome[idx(tx2, ty2)]) >= 0) return tileToWorld(tx2, ty2);
      }
      return { x: 0, z: 0 };
    }

    // 地面テクスチャ用キャンバス
    function makeCanvas() {
      var canvas = document.createElement('canvas');
      canvas.width = N; canvas.height = N;
      var ctx = canvas.getContext('2d');
      var shadeRng = L.mulberry32(L.hashSeed(seedStr + ':shade'));
      for (var y = 0; y < N; y++) {
        for (var x = 0; x < N; x++) {
          ctx.fillStyle = BIOME_COLOR[biome[idx(x, y)]];
          ctx.fillRect(x, y, 1, 1);
          if (shadeRng() < 0.3) {
            ctx.fillStyle = 'rgba(0,0,0,0.08)';
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
      return canvas;
    }

    return {
      seed: seedStr, N: N, tileSize: TS, half: HALF,
      biome: biome, elev: elev, obstacles: obstacles,
      biomeAt: biomeAt, isWater: isWater, nearWater: nearWater, isSea: isSea,
      tileToWorld: tileToWorld, worldToTile: worldToTile,
      randomPoint: randomPoint, makeCanvas: makeCanvas
    };
  }

  root.GEN_MAP = { BIOME: BIOME, BIOME_NAME: BIOME_NAME, BIOME_COLOR: BIOME_COLOR, generate: generate };
})(typeof window !== 'undefined' ? window : globalThis);
