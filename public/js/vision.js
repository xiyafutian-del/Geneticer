// Two-eye vision: 90° per eye, occluded by trees and rocks, dimmed outside.
import * as THREE from 'three';

export const HALF = Math.PI / 4; // half of a 90° cone
export const RANGE = 26;

const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

function rayHit(ox, oz, dx, dz, range, obstacles) {
  let best = range;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    const cx = o.x - ox, cz = o.z - oz;
    const t = cx * dx + cz * dz;
    if (t <= 0 || t >= best) continue;
    const px = cx - t * dx, pz = cz - t * dz;
    const r = o.vr || o.r;
    const d2 = px * px + pz * pz;
    if (d2 > r * r) continue;
    const hit = t - Math.sqrt(r * r - d2);
    if (hit > 0 && hit < best) best = hit;
  }
  return best;
}

export class Vision {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mask = document.createElement('canvas');
    this.mctx = this.mask.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.v = new THREE.Vector3();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    for (const c of [this.canvas, this.mask]) {
      c.width = Math.max(1, Math.floor(this.w * this.dpr));
      c.height = Math.max(1, Math.floor(this.h * this.dpr));
    }
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.mctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** @returns {Map<string,'none'|'one'|'both'>} */
  update({ me, eyeOffset, obstacles, creatures, camera }) {
    // Project with this frame's camera, not the one used by the previous render.
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

    const rightX = Math.cos(me.heading);
    const rightZ = -Math.sin(me.heading);
    const eyeA = { x: me.x + rightX * eyeOffset, z: me.z + rightZ * eyeOffset };
    const eyeB = { x: me.x - rightX * eyeOffset, z: me.z - rightZ * eyeOffset };

    const near = [];
    for (const o of obstacles) {
      const dx = o.x - me.x, dz = o.z - me.z;
      if (dx * dx + dz * dz < (26 + 4) * (26 + 4)) near.push(o);
    }

    const polyA = this.polygon(eyeA, me.heading, near);
    const polyB = this.polygon(eyeB, me.heading, near);

    const vis = new Map();
    for (const c of creatures) {
      const a = this.sees(eyeA, me.heading, c, near);
      const b = this.sees(eyeB, me.heading, c, near);
      vis.set(c.id, a && b ? 'both' : a || b ? 'one' : 'none');
    }

    this.draw(polyA, polyB, camera);
    return vis;
  }

  polygon(eye, heading, obstacles) {
    const rels = [];
    for (let i = 0; i <= 28; i++) rels.push(-HALF + (i / 28) * HALF * 2);
    for (const o of obstacles) {
      const dx = o.x - eye.x, dz = o.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.01) continue;
      const a = Math.atan2(dx, dz);
      const spread = Math.asin(Math.min(0.995, (o.vr || o.r) / d));
      for (const s of [-spread, spread]) {
        const rel = angDiff(a + s, heading);
        if (Math.abs(rel) <= HALF - 0.003) rels.push(rel);
      }
    }
    rels.sort((a, b) => a - b);

    const pts = [[eye.x, eye.z]];
    for (const rel of rels) {
      const ang = heading + rel;
      const dx = Math.sin(ang), dz = Math.cos(ang);
      const t = rayHit(eye.x, eye.z, dx, dz, 26, obstacles);
      pts.push([eye.x + dx * t, eye.z + dz * t]);
    }
    return pts;
  }

  sees(eye, heading, c, obstacles) {
    const dx = c.x - eye.x, dz = c.z - eye.z;
    const d = Math.hypot(dx, dz);
    if (d > 26 || d < 0.05) return false;
    const rel = angDiff(Math.atan2(dx, dz), heading);
    const pad = Math.min(0.12, Math.atan2(c.radius || 0.7, d));
    if (Math.abs(rel) > HALF + pad) return false;
    const reach = Math.max(0.2, d - 0.45);
    return rayHit(eye.x, eye.z, dx / d, dz / d, reach, obstacles) >= reach;
  }

  screenPoint(x, z, camera, out) {
    this.v.set(x, 0.08, z).project(camera);
    out[0] = (this.v.x * 0.5 + 0.5) * this.w;
    out[1] = (-this.v.y * 0.5 + 0.5) * this.h;
    return out;
  }

  path(ctx, poly, camera) {
    const p = [0, 0];
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      this.screenPoint(poly[i][0], poly[i][1], camera, p);
      if (i === 0) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.closePath();
  }

  draw(polyA, polyB, camera) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.fillStyle = 'rgba(2, 6, 10, 0.86)';
    ctx.fillRect(0, 0, this.w, this.h);

    // Punch the two eye cones out of the dim layer (opaque source = full erase).
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    this.path(ctx, polyA, camera);
    ctx.fill();
    this.path(ctx, polyB, camera);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    this.tint(polyA, polyB, camera);
    this.tint(polyB, polyA, camera);
  }

  // Areas seen by exactly one eye get a cool tint: distance is not readable there.
  tint(poly, other, camera) {
    const m = this.mctx;
    m.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    m.clearRect(0, 0, this.w, this.h);
    m.fillStyle = 'rgba(46, 104, 148, 0.34)';
    this.path(m, poly, camera);
    m.fill();
    m.globalCompositeOperation = 'destination-out';
    m.fillStyle = '#000';
    this.path(m, other, camera);
    m.fill();
    m.globalCompositeOperation = 'source-over';
    this.ctx.drawImage(this.mask, 0, 0, this.w, this.h);
  }
}
