// Bootstrap: network, input, render loop.
import { Net } from './net.js';
import { SceneView } from './scene.js';
import { Vision } from './vision.js';
import { HUD } from './ui.js';

const net = new Net();
const hud = new HUD();
const canvas = document.getElementById('game');
const visionCanvas = document.getElementById('vision');

const state = {
  meId: null,
  world: null,
  you: null,
  meRow: null,
  online: 1,
  eyeOffset: 0.6,
  joined: false,
  joining: false,
  joinTimer: 0,
};

let view = null;
let vision = null;
window.__geneticer = state;
state.net = net;
let last = performance.now();
let lastSend = 0;
let lastSig = '';

const keys = new Set();
const touch = { left: false, right: false, fwd: false, back: false };

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

for (const btn of document.querySelectorAll('#touch .tbtn')) {
  const act = btn.dataset.act;
  const on = (e) => { e.preventDefault(); touch[act] = true; btn.classList.add('on'); };
  const off = (e) => { e.preventDefault(); touch[act] = false; btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
}

// ---------- eye slider ----------
const eyeRange = document.getElementById('eyeRange');
eyeRange.addEventListener('input', () => {
  state.eyeOffset = Number(eyeRange.value);
  hud.setEyeValue(state.eyeOffset);
});
hud.setEyeValue(state.eyeOffset);

// ---------- join ----------
const joinBtn = document.getElementById('joinBtn');
const startEl = document.getElementById('start');

function setJoinLabel(text, disabled) {
  joinBtn.textContent = text;
  joinBtn.disabled = !!disabled;
}

function join() {
  if (state.joined || state.joining) return;
  const name = document.getElementById('nameInput').value.trim() || '生物';
  state.joining = true;
  setJoinLabel('接続中…', true);
  clearTimeout(state.joinTimer);
  state.joinTimer = setTimeout(() => {
    if (!state.joined) { state.joining = false; setJoinLabel('参加する', false); }
  }, 6000);
  net.connect();
  net.send({ t: 'join', name });
}

joinBtn.addEventListener('click', join);
document.getElementById('nameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') join();
});

// ---------- network ----------
net.on('init', (msg) => {
  state.joined = true;
  state.joining = false;
  clearTimeout(state.joinTimer);
  setJoinLabel('参加する', false);
  state.meId = msg.id;
  state.world = msg.world;
  state.you = msg.you;

  if (!view) {
    view = new SceneView(canvas, msg.world);
    vision = new Vision(visionCanvas);
    state.view = view;
    requestAnimationFrame(frame);
  }
  hud.setSelf(msg.you);
  hud.hideDead();
  startEl.querySelector('.lead').textContent = '2Dマップ × 3Dポリゴン。食べて、逃げて、繁殖して強くなる。';
  startEl.classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
});

net.on('s', (snap) => {
  if (!view) return;
  view.syncPlayers(snap.p, state.meId);
  view.syncNpcs(snap.n);
  state.online = snap.p.length;

  const row = snap.p.find((r) => r[0] === state.meId);
  if (row) {
    state.meRow = {
      hp: row[4], maxHp: row[5], alive: row[6],
      x: row[1], z: row[2], h: row[3],
      stomach: row[10], cap: row[11], score: row[12],
    };
    if (row[6]) hud.hideDead();
  }
  if (snap.eat) for (const i of snap.eat) view.setFoodVisible(i, false);
  if (snap.grow) for (const i of snap.grow) view.setFoodVisible(i, true);
});

net.on('self', (msg) => {
  state.you = msg.you;
  hud.setSelf(msg.you);
  hud.hideDead();
});

net.on('breed', (msg) => {
  hud.showBreed(msg.options, (id) => net.send({ t: 'breed', id }));
});

net.on('dead', (msg) => {
  hud.showDead(msg.score, msg.gen);
});

net.on('close', () => {
  state.joined = false;
  state.joining = false;
  clearTimeout(state.joinTimer);
  setJoinLabel('参加する', false);
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('breed').classList.add('hidden');
  document.getElementById('dead').classList.add('hidden');
  startEl.classList.remove('hidden');
  startEl.querySelector('.lead').textContent = '接続が切れました。もう一度「参加する」を押してください。';
});

// ---------- input ----------
function readInput() {
  const fwd = keys.has('w') || keys.has('arrowup') || touch.fwd;
  const back = keys.has('s') || keys.has('arrowdown') || touch.back;
  const left = keys.has('a') || keys.has('arrowleft') || touch.left;
  const right = keys.has('d') || keys.has('arrowright') || touch.right;
  // Heading grows toward +X, which the chase camera shows on screen-left,
  // so pressing right has to send a negative steer.
  return {
    throttle: (fwd ? 1 : 0) - (back ? 0.6 : 0),
    steer: (left ? 1 : 0) - (right ? 1 : 0),
  };
}

// ---------- loop ----------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!view || !vision) return;

  // Send the moment the input changes so a keypress reaches the server on the
  // next frame; the slower repeat keeps idle tabs alive.
  const input = readInput();
  const sig = `${input.throttle}|${input.steer}`;
  if (net.open && (sig !== lastSig || now - lastSend > 250)) {
    lastSig = sig;
    lastSend = now;
    net.send({ t: 'input', ...input });
  }

  view.update(dt, { id: state.meId });
  view.applyEyeOffset(state.eyeOffset);

  const me = view.meEntity;
  if (me && me.alive) {
    const vis = vision.update({
      me: { x: me.x, z: me.z, heading: me.h },
      eyeOffset: state.eyeOffset,
      obstacles: state.world.obstacles,
      creatures: view.creatureTargets(),
      camera: view.camera,
    });
    view.applyVisibility(vis);
  }

  hud.update(state.meRow, state.online);
  view.render();
}
