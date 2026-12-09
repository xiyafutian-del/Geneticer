// Three.js scene: ground, instanced trees/rocks/food, creature models, camera follow.
import * as THREE from 'three';
import { buildCreature, setEyeOffset } from './models.js';

const PLAYER_COLORS = [0xd9c7a3, 0x9ec5c0, 0xc9a6c4, 0xb8c78a, 0xd8b08a, 0x9aa9d1];
// Must match the order of SPECIES in server/species.js.
const RIVAL_COLORS = [0xd9665a, 0x6f9fd8, 0x7fc98a];

function grassTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#2b4227';
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const l = 0.72 + Math.random() * 0.55;
    x.fillStyle = `rgba(${Math.round(54 * l)},${Math.round(92 * l)},${Math.round(52 * l)},0.85)`;
    x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  x.strokeStyle = 'rgba(220,255,220,0.05)';
  x.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const p = i * 64;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 256); x.moveTo(0, p); x.lineTo(256, p); x.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(26, 26);
  tex.anisotropy = 4;
  return tex;
}

export class SceneView {
  constructor(canvas, world) {
    this.world = world;
    this.entities = new Map();
    this.meEntity = null;
    this.time = 0;
    this.colorIndex = 0;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1218);
    this.scene.fog = new THREE.Fog(0x0a1218, 34, 80);

    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 400);
    this.camera.position.set(0, 21, -13);
    this.camLook = new THREE.Vector3(0, 0, 2);
    this.camGoal = new THREE.Vector3(0, 21, -13);
    this.lookGoal = new THREE.Vector3(0, 0, 2);
    this.camHeading = null;

    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x22301c, 1.0);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d2, 1.15);
    sun.position.set(26, 44, 18);
    this.scene.add(sun);

    this.buildGround();
    this.buildObstacles();
    this.buildFood();

    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  buildGround() {
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 420);
    this.camera.position.set(0, 21, -13);
    this.camLook = new THREE.Vector3(0, 0, 2);

    const tex = grassTexture();
    tex.repeat.set(34, 34);
    tex.anisotropy = 4;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(340, 340),
      new THREE.MeshLambertMaterial({ map: tex })
    );
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);
  }

  buildObstacles() {
    const trees = this.world.obstacles.filter((o) => o.type === 'tree');
    const rocks = this.world.obstacles.filter((o) => o.type === 'rock');
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const euler = new THREE.Euler();
    const color = new THREE.Color();

    if (trees.length) {
      const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 1, 6);
      trunkGeo.translate(0, 0.5, 0);
      const trunk = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshLambertMaterial({ color: 0x5a4130, flatShading: true }),
        trees.length
      );
      const coneGeo = new THREE.ConeGeometry(1, 1, 7);
      coneGeo.translate(0, 0.5, 0);
      const leavesMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
      const lower = new THREE.InstancedMesh(coneGeo, leavesMat, trees.length);
      const upper = new THREE.InstancedMesh(coneGeo, leavesMat, trees.length);

      trees.forEach((o, i) => {
        euler.set(0, o.rot, 0);
        q.setFromEuler(euler);

        pos.set(o.x, 0, o.z);
        scl.set(o.s, o.h * 0.5, o.s);
        m.compose(pos, q, scl);
        trunk.setMatrixAt(i, m);

        pos.set(o.x, o.h * 0.42, o.z);
        scl.set(o.s * 1.65, o.h * 0.5, o.s * 1.65);
        m.compose(pos, q, scl);
        lower.setMatrixAt(i, m);
        color.setHSL(0.29 + (i % 7) * 0.004, 0.36, 0.24 + (i % 5) * 0.012);
        lower.setColorAt(i, color);

        pos.set(o.x, o.h * 0.74, o.z);
        scl.set(o.s * 1.1, o.h * 0.42, o.s * 1.1);
        m.compose(pos, q, scl);
        upper.setMatrixAt(i, m);
        color.setHSL(0.28, 0.34, 0.3 + (i % 4) * 0.015);
        upper.setColorAt(i, color);
      });

      trunk.instanceMatrix.needsUpdate = true;
      lower.instanceMatrix.needsUpdate = true;
      upper.instanceMatrix.needsUpdate = true;
      if (lower.instanceColor) lower.instanceColor.needsUpdate = true;
      if (upper.instanceColor) upper.instanceColor.needsUpdate = true;
      this.scene.add(trunk, lower, upper);
    }

    if (rocks.length) {
      const geo = new THREE.IcosahedronGeometry(1, 0);
      const mesh = new THREE.InstancedMesh(
        geo,
        new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
        rocks.length
      );
      rocks.forEach((o, i) => {
        euler.set((i % 5) * 0.13, o.rot, (i % 3) * 0.11);
        q.setFromEuler(euler);
        pos.set(o.x, o.h * 0.28, o.z);
        scl.set(o.s * 1.15, o.h * 0.55, o.s * 1.05);
        m.compose(pos, q, scl);
        mesh.setMatrixAt(i, m);
        color.setHSL(0.58, 0.06, 0.36 + (i % 6) * 0.02);
        mesh.setColorAt(i, color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.scene.add(mesh);
    }
  }

  buildFood() {
    const food = this.world.food;
    const geo = new THREE.ConeGeometry(0.17, 0.66, 4);
    geo.translate(0, 0.33, 0);
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      food.length
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3(1, 1, 1);
    const color = new THREE.Color();
    this.foodMatrices = [];

    food.forEach((f, i) => {
      const scale = 0.8 + ((i * 37) % 10) / 22;
      pos.set(f.x, 0, f.z);
      scl.set(scale, scale, scale);
      m.compose(pos, q, scl);
      this.foodMatrices[i] = m.clone();
      mesh.setMatrixAt(i, m);
      color.set(f.k ? 0xc9d96a : 0x5aa54e);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.foodMesh = mesh;
    this.foodCount = food.length;
    this.scene.add(mesh);
  }

  setFoodVisible(index, visible) {
    const zero = new THREE.Matrix4().makeScale(0.0001, 0.0001, 0.0001);
    this.foodMesh.setMatrixAt(index, visible ? this.foodMatrices[index] : zero);
    this.foodMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- entities ----------
  createEntity(id, kind, opts) {
    const model = buildCreature(opts);
    const ent = {
      id, kind, ...model,
      x: opts.x ?? 0, z: opts.z ?? 0, h: opts.heading ?? 0,
      tx: opts.x ?? 0, tz: opts.z ?? 0, th: opts.heading ?? 0,
      alive: true, hornCode: opts.horns ?? 0, speed: 0,
    };
    ent.group.position.set(ent.x, 0, ent.z);
    this.scene.add(ent.group);
    this.entities.set(id, ent);
    return ent;
  }

  rebuildEntity(ent, opts) {
    this.scene.remove(ent.group);
    ent.group.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      if (child.material && child.material.map) child.material.map.dispose();
    });
    const model = buildCreature({ ...opts, x: ent.x, z: ent.z, heading: ent.h });
    Object.assign(ent, model);
    ent.group.position.set(ent.x, 0, ent.z);
    ent.group.rotation.y = ent.h;
    this.scene.add(ent.group);
  }

  syncPlayers(rows, meId) {
    const seen = new Set();
    for (const row of rows) {
      const [id, x, z, h, hp, maxHp, alive, name, horn] = row;
      seen.add(id);
      let ent = this.entities.get(id);
      const isMe = id === meId;
      if (!ent) {
        const color = isMe ? 0xf0e3c8 : PLAYER_COLORS[this.colorIndex++ % PLAYER_COLORS.length];
        ent = this.createEntity(id, 'player', {
          color, horns: horn, name, isMe, x, z, heading: h, size: 1,
        });
        if (isMe) this.meEntity = ent;
      } else if (ent.hornCode !== horn) {
        this.rebuildEntity(ent, {
          color: isMe ? 0xf0e3c8 : ent.group.children[0].material.color.getHex(),
          horns: horn, name, isMe, size: 1,
        });
        ent.hornCode = horn;
      }
      ent.tx = x; ent.tz = z; ent.th = h;
      ent.alive = !!alive;
      ent.maxHp = maxHp;
    }
    for (const [id, ent] of this.entities) {
      if (ent.kind === 'player' && !seen.has(id)) {
        this.scene.remove(ent.group);
        this.entities.delete(id);
        if (ent === this.meEntity) this.meEntity = null;
      }
    }
  }

  syncNpcs(rows) {
    const seen = new Set();
    for (const row of rows) {
      const [id, type, x, z, h, sp = 0, horn = 0] = row;
      seen.add(id);
      const rival = type === 1;
      let ent = this.entities.get(id);
      if (!ent) {
        ent = this.createEntity(id, 'npc', {
          color: rival ? RIVAL_COLORS[sp % RIVAL_COLORS.length] : 0xdccba8,
          horns: rival ? horn : 0,
          name: null,
          isMe: false,
          x, z, heading: h,
          size: rival ? 1 : 0.78,
        });
        ent.species = rival ? 'rival' : 'rabbit';
      }
      ent.tx = x; ent.tz = z; ent.th = h;
    }
    for (const [id, ent] of this.entities) {
      if (ent.kind === 'npc' && !seen.has(id)) {
        this.scene.remove(ent.group);
        this.entities.delete(id);
      }
    }
  }

  update(dt, me) {
    this.time += dt;
    const k = 1 - Math.exp(-11 * dt);

    for (const ent of this.entities.values()) {
      const px = ent.x, pz = ent.z;
      ent.x += (ent.tx - ent.x) * k;
      ent.z += (ent.tz - ent.z) * k;
      let dh = ent.th - ent.h;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      ent.h += dh * k;

      const moved = Math.hypot(ent.x - px, ent.z - pz) / Math.max(dt, 0.001);
      ent.speed += (moved - ent.speed) * Math.min(1, dt * 6);

      ent.group.position.set(ent.x, 0, ent.z);
      ent.group.rotation.y = ent.h;
      ent.group.visible = ent.alive;

      const swing = Math.min(1, ent.speed / 5);
      for (const leg of ent.legs) {
        leg.rotation.x = Math.sin(this.time * 10 + leg.userData.phase) * 0.5 * swing;
      }
    }

    if (me) {
      this.meEntity = this.entities.get(me.id) || this.meEntity;
    }
    const focus = this.meEntity;
    if (focus) {
      // Chase camera locked behind the creature: forward is always up-screen, so
      // turning swings the whole map around the player.
      if (this.camHeading === null) this.camHeading = focus.h;
      let dh = focus.h - this.camHeading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      this.camHeading += dh * (1 - Math.exp(-12 * dt));

      const dirX = Math.sin(this.camHeading);
      const dirZ = Math.cos(this.camHeading);
      this.camera.position.x += (focus.x - dirX * 13 - this.camera.position.x) * k;
      this.camera.position.z += (focus.z - dirZ * 13 - this.camera.position.z) * k;
      this.camera.position.y += (21 - this.camera.position.y) * k;
      this.camLook.x += (focus.x + dirX * 2 - this.camLook.x) * k;
      this.camLook.z += (focus.z + dirZ * 2 - this.camLook.z) * k;
      this.camera.lookAt(this.camLook);
    }
  }

  creatureTargets() {
    const list = [];
    for (const ent of this.entities.values()) {
      if (!ent.alive) continue;
      list.push({
        id: ent.id,
        x: ent.x,
        z: ent.z,
        radius: ent.kind === 'npc' ? 0.8 : 1.0,
        isMe: ent === this.meEntity,
      });
    }
    return list;
  }

  applyVisibility(vis) {
    const me = this.meEntity;
    for (const [id, state] of vis) {
      const ent = this.entities.get(id);
      if (!ent || ent === me || !ent.alive) continue;
      if (state === 'none') {
        ent.group.visible = false;
        continue;
      }
      ent.group.visible = true;
      if (state === 'one' && me) {
        // Monocular: distance cannot be judged, so the animal keeps its initial size.
        const d = Math.hypot(ent.x - me.x, ent.z - me.z);
        ent.group.scale.setScalar(ent.baseScale * Math.max(0.7, Math.min(2.6, d / 16)));
      } else {
        ent.group.scale.setScalar(ent.baseScale);
      }
    }
  }

  applyEyeOffset(offset) {
    if (this.meEntity) setEyeOffset(this.meEntity, offset);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
