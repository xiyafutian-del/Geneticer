// Low-poly creature models built from boxes and cones.
import * as THREE from 'three';

const HORN_BY_CODE = ['none', 'deer', 'cow', 'rhino'];

function lambert(color) {
  return new THREE.MeshLambertMaterial({ color, flatShading: true });
}

function nameSprite(text, isMe) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = '600 30px "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isMe ? '#9ff7c6' : 'rgba(232,238,242,0.92)';
  ctx.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(2.8, 0.7, 1);
  sprite.position.set(0, 2.25, 0);
  sprite.renderOrder = 20;
  return sprite;
}

function addHorns(group, horns, hornMat) {
  if (horns === 'deer') {
    for (const sx of [-1, 1]) {
      const antler = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.72, 5), hornMat);
      antler.position.set(sx * 0.2, 1.45, 0.66);
      antler.rotation.z = -sx * 0.3;
      antler.rotation.x = -0.2;
      group.add(antler);
      const branch = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.34, 4), hornMat);
      branch.position.set(sx * 0.33, 1.66, 0.7);
      branch.rotation.z = -sx * 1.05;
      group.add(branch);
    }
  } else if (horns === 'cow') {
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.46, 6), hornMat);
      horn.position.set(sx * 0.36, 1.22, 0.8);
      horn.rotation.z = -sx * 1.15;
      group.add(horn);
    }
  } else if (horns === 'rhino') {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.62, 6), hornMat);
    horn.position.set(0, 1.0, 1.36);
    horn.rotation.x = Math.PI * 0.5;
    group.add(horn);
  }
}

/**
 * Low-poly quadruped. Returns the group plus parts needed for animation.
 */
export function buildCreature(opts = {}) {
  const {
    color = 0xe4d5b7,
    horns = 0,
    name = null,
    isMe = false,
    size = 1,
  } = opts;

  const hornName = typeof horns === 'number' ? HORN_BY_CODE[horns] || 'none' : horns;
  const group = new THREE.Group();
  const bodyMat = lambert(color);
  const headMat = lambert(new THREE.Color(color).multiplyScalar(0.88).getHex());
  const darkMat = lambert(0x2f3140);
  const hornMat = lambert(0xe3d8bf);

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.64, 1.5), bodyMat);
  body.position.y = 0.74;
  group.add(body);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.58, 0.66), headMat);
  head.position.set(0, 1.0, 0.86);
  group.add(head);

  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.34), darkMat);
  snout.position.set(0, -0.08, 0.46);
  head.add(snout);

  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.1), headMat);
    ear.position.set(sx * 0.24, 0.36, 0.0);
    ear.rotation.z = -sx * 0.18;
    head.add(ear);
  }

  // eyes — symmetric, repositioned live by the eye-offset slider
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), lambert(0xf7f4ea));
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshLambertMaterial({ color: 0x14181d }));
    pupil.position.set(0, 0.01, 0.07);
    eye.add(white, pupil);
    eye.position.set(sx * 0.6, 1.26, 0.92);
    eye.userData.side = sx;
    group.add(eye);
    eyes.push(eye);
  }

  const legs = [];
  const legGeo = new THREE.BoxGeometry(0.17, 0.62, 0.17);
  legGeo.translate(0, -0.31, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, darkMat);
      leg.position.set(sx * 0.31, 0.62, sz * 0.52);
      leg.userData.phase = (sx > 0 ? 0 : Math.PI) + (sz > 0 ? 0 : Math.PI);
      group.add(leg);
      legs.push(leg);
    }
  }

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.46), headMat);
  tail.position.set(0, 0.95, -0.85);
  group.add(tail);

  addHorns(group, hornName, hornMat, darkMat);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.95, 18),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  if (name) group.add(nameSprite(name, isMe));

  if (isMe) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.05, 1.22, 28),
      new THREE.MeshBasicMaterial({ color: 0x6ee7a8, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    group.add(ring);
  }

  group.scale.setScalar(size);

  return { group, legs, eyes, baseScale: size };
}

/** Move the two eyes symmetrically outward by `offset` (world units). */
export function setEyeOffset(creature, offset) {
  for (const eye of creature.eyes) {
    eye.position.x = eye.userData.side * (0.16 + offset * 0.55);
  }
}
