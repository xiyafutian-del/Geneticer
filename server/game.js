// Authoritative-ish world simulation: players, wildlife, food, charge combat, breeding.
import { baseStats, derived, makeOptions } from './stats.js';
import { SPECIES, rollRival } from './species.js';

const TICK = 0.05;
const HORN_CODE = { none: 0, deer: 1, cow: 2, rhino: 3 };

const NPC_DEF = {
  rabbit: { hp: 14, speed: 6.4, radius: 0.6 },
};

const RIVAL_RADIUS = 0.95;
const RIVAL_STAMINA = 100;
const RIVAL_CAP = 21;
const RIVAL_PREY_RANGE = 14;

const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export class Game {
  constructor(world) {
    this.world = world;
    this.players = new Map();
    this.npcs = [];
    this.food = world.food.map((f) => ({ ...f, alive: true, timer: 0 }));
    this.t = 0;
    this.nextId = 1;
    this.onSnapshot = null;
    this.eaten = [];
    this.regrown = [];
    this.deadRivals = [];
    this.spawnT = 0;
    // Each lineage keeps a target population: kills raise it, deaths and failed hunts lower it.
    this.species = SPECIES.map((sp) => ({ ...sp, pop: sp.base }));
    for (let i = 0; i < 18; i++) this.addNpc('rabbit');
    for (const sp of this.species) {
      for (let i = 0; i < sp.pop; i++) this.addRival(sp.id);
    }
  }

  start() {
    this.timer = setInterval(() => this.tick(), TICK * 1000);
  }

  tick() {
    const dt = TICK;
    this.t += dt;
    this.dropIdlePlayers();
    for (const p of this.players.values()) this.tickPlayer(p, dt);
    for (const n of this.npcs) this.tickNpc(n, dt);
    this.resolveCombat();
    this.pruneRivals();
    this.tickPopulation(dt);
    this.tickFood(dt);
    this.broadcast();
  }

  // ---------- setup ----------
  addNpc(type) {
    const half = this.world.size / 2 - 10;
    const def = NPC_DEF[type];
    this.npcs.push({
      id: 'n' + this.nextId++,
      type,
      x: (Math.random() * 2 - 1) * half,
      z: (Math.random() * 2 - 1) * half,
      heading: Math.random() * 6.283,
      speed: 0,
      hp: def.hp,
      maxHp: def.hp,
      alive: true,
      cool: 0,
      respawn: 0,
      wander: Math.random() * 6.283,
      wanderT: 0,
      bleedT: 0,
      bleedDps: 0,
    });
  }

  addRival(spId) {
    const { name, stats, generation } = rollRival(spId);
    const d = derived(stats);
    const half = this.world.size / 2 - 10;
    let x = 0, z = 0;
    for (let i = 0; i < 8; i++) {
      x = (Math.random() * 2 - 1) * half;
      z = (Math.random() * 2 - 1) * half;
      if (!this.nearestPlayer({ x, z }, 16)) break;
    }
    const n = {
      id: 'n' + this.nextId++,
      type: 'rival',
      sp: spId,
      name,
      generation,
      x, z,
      heading: Math.random() * 6.283,
      speed: 0,
      stats,
      derived: d,
      hp: d.maxHp,
      maxHp: d.maxHp,
      stamina: RIVAL_STAMINA,
      maxStamina: RIVAL_STAMINA,
      hunting: false,
      failed: false,
      cool: 0,
      alive: true,
      bleedT: 0,
      bleedDps: 0,
      kills: 0,
      wander: Math.random() * 6.283,
      wanderT: 0,
    };
    this.npcs.push(n);
    return n;
  }

  addPlayer(name, ws) {
    const stats = baseStats();
    const d = derived(stats);
    const a = Math.random() * Math.PI * 2;
    const r = 3 + Math.random() * 9;
    const p = {
      id: 'p' + this.nextId++,
      name: String(name || '生物').replace(/[<>&"]/g, '').slice(0, 12) || '生物',
      isPlayer: true,
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      heading: Math.random() * 6.283,
      speed: 0,
      stats,
      derived: d,
      hp: d.maxHp,
      stomach: 0,
      alive: true,
      respawn: 0,
      input: { throttle: 0, steer: 0 },
      steer: 0,
      breeding: null,
      hits: new Map(),
      kills: 0,
      deaths: 0,
      score: 0,
      generation: 1,
      bleedT: 0,
      bleedDps: 0,
      lastSeen: Date.now(),
      ws,
    };
    this.players.set(p.id, p);
    return p;
  }

  removePlayer(id) {
    this.players.delete(id);
  }

  // A tab that stops sending input for 25s is gone (reload, sleep, closed socket).
  dropIdlePlayers() {
    const now = Date.now();
    for (const [id, p] of [...this.players]) {
      if (now - p.lastSeen > 25000) {
        this.players.delete(id);
        if (p.ws) p.ws.close();
      }
    }
  }

  // ---------- players ----------
  tickPlayer(p, dt) {
    if (!p.alive) {
      p.respawn -= dt;
      if (p.respawn <= 0) this.respawn(p);
      return;
    }
    if (p.bleedT > 0) {
      p.bleedT -= dt;
      p.hp -= p.bleedDps * dt;
      if (p.hp <= 0) { this.kill(p); return; }
    }
    if (p.breeding) { p.speed *= 0.82; return; }

    const d = p.derived;
    // Ease steering toward the requested direction: taps turn a little, holding
    // turns fully, without snapping the whole map around.
    p.steer += Math.max(-12 * dt, Math.min(12 * dt, p.input.steer - p.steer));
    p.heading += p.steer * d.turnRate * dt;
    const target = p.input.throttle * d.maxSpeed;
    const rate = target > p.speed ? 9.5 : 15;
    p.speed += Math.max(-rate * dt, Math.min(rate * dt, target - p.speed));
    p.x += Math.sin(p.heading) * p.speed * dt;
    p.z += Math.cos(p.heading) * p.speed * dt;
    this.collide(p, 0.95);

    if (p.stomach > 0) {
      const used = Math.min(p.stomach, d.digestRate * dt);
      p.stomach -= used;
      p.hp = Math.min(d.maxHp, p.hp + used * 1.2);
      p.score += used * 0.5;
    }
    this.eatFood(p);

    if (!p.breeding && p.stomach >= d.cap - 0.02 && p.hp > d.maxHp * 0.3) this.openBreeding(p);
  }

  collide(c, radius) {
    const obs = this.world.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      const dx = c.x - o.x, dz = c.z - o.z;
      const rr = o.r + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = rr - d;
        c.x += (dx / d) * push;
        c.z += (dz / d) * push;
        c.speed *= 0.86;
      }
    }
    const lim = this.world.size / 2 - 2;
    c.x = Math.max(-lim, Math.min(lim, c.x));
    c.z = Math.max(-lim, Math.min(lim, c.z));
  }

  eatFood(p) {
    for (let i = 0; i < this.food.length; i++) {
      const f = this.food[i];
      if (!f.alive) continue;
      const dx = f.x - p.x, dz = f.z - p.z;
      if (dx * dx + dz * dz > 1.7) continue;
      f.alive = false;
      f.timer = 16;
      p.stomach = Math.min(p.derived.cap, p.stomach + 4);
      p.score += 2;
      this.eaten.push(i);
    }
  }

  tickFood(dt) {
    for (let i = 0; i < this.food.length; i++) {
      const f = this.food[i];
      if (f.alive) continue;
      f.timer -= dt;
      if (f.timer <= 0) {
        f.alive = true;
        this.regrown.push(i);
      }
    }
  }

  // ---------- wildlife ----------
  tickNpc(n, dt) {
    if (!n.alive) {
      n.respawn -= dt;
      if (n.respawn <= 0) {
        const half = this.world.size / 2 - 10;
        n.x = (Math.random() * 2 - 1) * half;
        n.z = (Math.random() * 2 - 1) * half;
        n.hp = n.maxHp;
        n.alive = true;
        n.speed = 0;
        n.bleedT = 0;
      }
      return;
    }
    if (n.bleedT > 0) {
      n.bleedT -= dt;
      n.hp -= n.bleedDps * dt;
      if (n.hp <= 0) { this.killNpc(n, null); return; }
    }
    n.cool -= dt;

    if (n.type === 'rival') {
      this.tickRival(n, dt);
      return;
    }

    // Rabbits flee the closest threat, player or rival alike.
    const def = NPC_DEF.rabbit;
    const foe = this.nearestThreat(n, 10);
    if (foe) {
      this.steerToward(n, foe, 3.2, dt, true);
      n.speed = def.speed;
    } else {
      this.wander(n, def.speed * 0.35, dt);
    }

    n.x += Math.sin(n.heading) * n.speed * dt;
    n.z += Math.cos(n.heading) * n.speed * dt;
    this.collide(n, def.radius);
  }

  // ---------- rival lineages ----------
  tickRival(n, dt) {
    n.cool -= dt;
    const prey = this.findPrey(n);

    if (prey && n.stamina > 0) {
      if (!n.hunting) { n.hunting = true; n.failed = false; }
      n.stamina = Math.max(0, n.stamina - 8 * dt);
      this.steerToward(n, prey, 2.1, dt);
      // Never faster than a base player: rivals can pressure you, not outrun you.
      n.speed = Math.min(8.2, n.derived.maxSpeed * 0.95);

      const d = Math.hypot(prey.x - n.x, prey.z - n.z);
      if (d < 1.8 && n.cool <= 0) {
        const dmg = n.derived.chargeDmg * n.derived.hornMult * 0.55;
        if (prey.stats) this.hurt(prey, dmg, n.derived.bleedDps * 0.5, 2.5, n);
        else this.hurtNpc(prey, dmg, 0, 0, n);
        n.cool = 1.2;
        if (!prey.alive) this.rivalKill(n, prey);
      }

      // Chased itself out of stamina and caught nothing: the lineage shrinks.
      if (n.stamina <= 0 && !n.failed) {
        n.failed = true;
        n.hunting = false;
        this.growSpecies(n.sp, -1);
      }
    } else {
      n.hunting = false;
      n.failed = false;
      n.stamina = Math.min(n.maxStamina, n.stamina + 14 * dt);
      this.wander(n, n.derived.maxSpeed * 0.3, dt);
    }

    n.x += Math.sin(n.heading) * n.speed * dt;
    n.z += Math.cos(n.heading) * n.speed * dt;
    this.collide(n, RIVAL_RADIUS);
  }

  rivalKill(n, prey) {
    n.kills += 1;
    n.hp = Math.min(n.maxHp, n.hp + 10);
    n.stamina = n.maxStamina;
    this.growSpecies(n.sp, prey.stats ? 2 : 1);
  }

  findPrey(n) {
    let best = null, bd = RIVAL_PREY_RANGE * RIVAL_PREY_RANGE;
    for (const p of this.players.values()) {
      if (!p.alive || p.breeding) continue;
      const d2 = (p.x - n.x) ** 2 + (p.z - n.z) ** 2;
      if (d2 < bd) { bd = d2; best = p; }
    }
    for (const r of this.npcs) {
      if (!r.alive || r.type !== 'rabbit') continue;
      const d2 = (r.x - n.x) ** 2 + (r.z - n.z) ** 2;
      if (d2 < bd) { bd = d2; best = r; }
    }
    return best;
  }

  nearestThreat(c, range) {
    let best = this.nearestPlayer(c, range);
    let bd = best ? (best.x - c.x) ** 2 + (best.z - c.z) ** 2 : range * range;
    for (const n of this.npcs) {
      if (!n.alive || n.type !== 'rival') continue;
      const d2 = (n.x - c.x) ** 2 + (n.z - c.z) ** 2;
      if (d2 < bd) { bd = d2; best = n; }
    }
    return best;
  }

  // ---------- lineage population ----------
  countRivals() {
    let c = 0;
    for (const n of this.npcs) if (n.alive && n.type === 'rival') c++;
    return c;
  }

  growSpecies(spId, delta) {
    const sp = this.species[spId];
    if (!sp) return;
    // A lineage can grow thin but never dies out completely.
    sp.pop = Math.max(1, Math.min(sp.max, sp.pop + delta));
  }

  pruneRivals() {
    if (!this.deadRivals.length) return;
    this.npcs = this.npcs.filter((n) => !(n.type === 'rival' && !n.alive));
    this.deadRivals.length = 0;
  }

  farthestRival(spId) {
    let best = null, bd = -1;
    for (const n of this.npcs) {
      if (!n.alive || n.type !== 'rival' || n.sp !== spId) continue;
      const near = this.nearestPlayer(n, 400);
      const d = near ? (near.x - n.x) ** 2 + (near.z - n.z) ** 2 : 1e9;
      if (d > bd) { bd = d; best = n; }
    }
    return best;
  }

  tickPopulation(dt) {
    this.spawnT -= dt;
    if (this.spawnT > 0) return;
    this.spawnT = 1.5;
    let total = this.countRivals();
    for (const sp of this.species) {
      let alive = 0;
      for (const n of this.npcs) if (n.alive && n.type === 'rival' && n.sp === sp.id) alive++;
      while (alive < sp.pop && total < RIVAL_CAP) {
        this.addRival(sp.id);
        alive++;
        total++;
      }
      // Lineage shrank: the member farthest from any player slips away.
      while (alive > sp.pop) {
        const victim = this.farthestRival(sp.id);
        if (!victim) break;
        victim.alive = false;
        this.deadRivals.push(victim);
        alive--;
        total--;
      }
    }
  }

  steerToward(n, target, turn, dt, away = false) {
    const want = Math.atan2(target.x - n.x, target.z - n.z) + (away ? Math.PI : 0);
    const diff = angDiff(want, n.heading);
    n.heading += Math.max(-turn * dt, Math.min(turn * dt, diff));
  }

  wander(n, speed, dt) {
    n.wanderT -= dt;
    if (n.wanderT <= 0) {
      n.wanderT = 1.5 + Math.random() * 2.5;
      n.wander = Math.random() * 6.283;
    }
    n.heading += angDiff(n.wander, n.heading) * Math.min(1, dt * 1.5);
    n.speed = speed;
  }

  nearestPlayer(c, range) {
    let best = null, bd = range * range;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = p; }
    }
    return best;
  }

  // ---------- combat ----------
  resolveCombat() {
    const players = [...this.players.values()].filter((p) => p.alive && !p.breeding);
    const npcs = this.npcs.filter((n) => n.alive);

    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i], b = players[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.9 || d < 0.0001) continue;
        this.chargeHit(a, b);
        this.chargeHit(b, a);
        const push = (1.9 - d) / 2;
        a.x -= (dx / d) * push; a.z -= (dz / d) * push;
        b.x += (dx / d) * push; b.z += (dz / d) * push;
      }
    }

    for (const p of players) {
      for (const n of npcs) {
        const dx = n.x - p.x, dz = n.z - p.z;
        const d = Math.hypot(dx, dz);
        const reach = n.type === 'rival' ? 1.95 : 1.7;
        if (d > reach || d < 0.0001) continue;
        const ratio = p.speed / p.derived.maxSpeed;
        if (ratio > 0.45 && this.hitReady(p, n.id)) {
          const dmg = p.derived.chargeDmg * p.derived.hornMult * (0.45 + 0.55 * ratio);
          this.hurtNpc(n, dmg, p.derived.bleedDps * 0.6, 3, p);
          p.speed *= 0.55;
        }
        const push = (1.7 - d) * 0.5;
        n.x += (dx / d) * push;
        n.z += (dz / d) * push;
        p.x -= (dx / d) * push * 0.5;
        p.z -= (dz / d) * push * 0.5;
      }
    }
  }

  chargeHit(a, b) {
    if (a.speed < a.derived.maxSpeed * 0.5 || !this.hitReady(a, b.id)) return;
    const ratio = a.speed / a.derived.maxSpeed;
    const dmg = a.derived.chargeDmg * a.derived.hornMult * (0.4 + 0.6 * ratio);
    this.hurt(b, dmg, a.derived.bleedDps * 0.7, 3.5, a);
    a.speed *= 0.5;
  }

  hitReady(a, targetId) {
    const until = a.hits.get(targetId) || 0;
    if (this.t < until) return false;
    a.hits.set(targetId, this.t + 0.75);
    return true;
  }

  hurt(target, amount, bleedDps, bleedT, attacker) {
    if (!target.alive) return;
    target.hp -= amount;
    if (bleedDps > 0) {
      target.bleedDps = Math.max(target.bleedDps || 0, bleedDps);
      target.bleedT = Math.max(target.bleedT || 0, bleedT);
    }
    if (target.hp <= 0) {
      this.kill(target);
      if (attacker && attacker.isPlayer) { attacker.kills += 1; attacker.score += 60; }
    }
  }

  hurtNpc(n, amount, bleedDps, bleedT, attacker) {
    if (!n.alive) return;
    n.hp -= amount;
    if (bleedDps > 0) {
      n.bleedDps = Math.max(n.bleedDps || 0, bleedDps);
      n.bleedT = Math.max(n.bleedT || 0, bleedT);
    }
    if (n.hp <= 0) this.killNpc(n, attacker);
  }

  killNpc(n, attacker) {
    n.alive = false;
    if (n.type === 'rival') {
      // A rival killed: its lineage loses one, and it is gone for good.
      this.deadRivals.push(n);
      this.growSpecies(n.sp, -1);
      if (attacker && attacker.isPlayer) {
        attacker.kills += 1;
        attacker.score += 45;
        attacker.stomach = Math.min(attacker.derived.cap, attacker.stomach + 3);
        attacker.hp = Math.min(attacker.derived.maxHp, attacker.hp + 4);
      }
      return;
    }
    n.respawn = 9;
    if (attacker && attacker.isPlayer) {
      attacker.kills += 1;
      attacker.score += 20;
      attacker.stomach = Math.min(attacker.derived.cap, attacker.stomach + 4.5);
      attacker.hp = Math.min(attacker.derived.maxHp, attacker.hp + 4);
    }
  }

  kill(p) {
    p.alive = false;
    p.hp = 0;
    p.respawn = 4;
    p.breeding = null;
    p.speed = 0;
    p.deaths += 1;
    if (p.ws) p.ws.send(JSON.stringify({ t: 'dead', score: Math.round(p.score), gen: p.generation }));
  }

  respawn(p) {
    const stats = baseStats();
    const d = derived(stats);
    const a = Math.random() * Math.PI * 2;
    const r = 3 + Math.random() * 8;
    p.stats = stats;
    p.derived = d;
    p.hp = d.maxHp;
    p.stomach = 0;
    p.speed = 0;
    p.steer = 0;
    p.alive = true;
    p.breeding = null;
    p.bleedT = 0;
    p.bleedDps = 0;
    p.score = 0;
    p.kills = 0;
    p.generation = 1;
    p.x = Math.cos(a) * r;
    p.z = Math.sin(a) * r;
    p.hits = new Map();
    if (p.ws) p.ws.send(JSON.stringify({ t: 'self', you: this.selfState(p) }));
  }

  // ---------- breeding ----------
  openBreeding(p) {
    p.breeding = makeOptions();
    p.stomach = p.derived.cap;
    if (p.ws) p.ws.send(JSON.stringify({ t: 'breed', options: p.breeding }));
  }

  chooseBreed(p, optionId) {
    if (!p.breeding) return;
    const opt = p.breeding.find((o) => o.id === optionId);
    if (!opt) return;
    if (opt.up) p.stats[opt.up.k] = Math.max(1, Math.min(10, p.stats[opt.up.k] + opt.up.d));
    if (opt.down) p.stats[opt.down.k] = Math.max(1, Math.min(10, p.stats[opt.down.k] - opt.down.d));
    if (opt.horns) p.stats.horns = opt.horns;
    p.derived = derived(p.stats);
    p.hp = Math.min(p.derived.maxHp, p.hp + 12);
    p.stomach = 0;
    p.breeding = null;
    p.score += 30;
    p.generation += 1;
    if (p.ws) p.ws.send(JSON.stringify({ t: 'self', you: this.selfState(p) }));
  }

  // ---------- output ----------
  selfState(p) {
    return {
      id: p.id,
      name: p.name,
      hp: Math.max(0, Math.round(p.hp)),
      maxHp: Math.round(p.derived.maxHp),
      stomach: Math.round(p.stomach * 10) / 10,
      cap: Math.round(p.derived.cap * 10) / 10,
      stats: { ...p.stats },
      score: Math.round(p.score),
      kills: p.kills,
      generation: p.generation,
      alive: p.alive,
    };
  }

  worldLite() {
    return {
      size: this.world.size,
      obstacles: this.world.obstacles.map((o) => ({
        x: Math.round(o.x * 100) / 100,
        z: Math.round(o.z * 100) / 100,
        type: o.type,
        r: o.r,
        vr: o.vr,
        h: Math.round(o.h * 100) / 100,
        s: Math.round(o.s * 100) / 100,
        rot: Math.round(o.rot * 100) / 100,
      })),
      food: this.food.map((f) => ({
        x: Math.round(f.x * 10) / 10,
        z: Math.round(f.z * 10) / 10,
        k: f.k,
      })),
    };
  }

  broadcast() {
    const p = [];
    for (const pl of this.players.values()) {
      p.push([
        pl.id,
        Math.round(pl.x * 100) / 100,
        Math.round(pl.z * 100) / 100,
        Math.round(pl.heading * 100) / 100,
        Math.round(pl.hp),
        Math.round(pl.derived.maxHp),
        pl.alive ? 1 : 0,
        pl.name,
        HORN_CODE[pl.stats.horns] || 0,
        pl.generation,
        Math.round(pl.stomach * 10) / 10,
        Math.round(pl.derived.cap * 10) / 10,
        Math.round(pl.score),
      ]);
    }
    const n = [];
    for (const c of this.npcs) {
      if (!c.alive) continue;
      n.push([
        c.id,
        c.type === 'rival' ? 1 : 0,
        Math.round(c.x * 100) / 100,
        Math.round(c.z * 100) / 100,
        Math.round(c.heading * 100) / 100,
        c.sp || 0,
        c.type === 'rival' ? HORN_CODE[c.stats.horns] || 0 : 0,
      ]);
    }
    const snap = { t: 's', p, n };
    if (this.eaten.length) { snap.eat = this.eaten; this.eaten = []; }
    if (this.regrown.length) { snap.grow = this.regrown; this.regrown = []; }
    if (this.onSnapshot) this.onSnapshot(snap);
  }
}
