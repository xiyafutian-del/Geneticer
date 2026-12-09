import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { generateWorld } from './world.js';
import { Game } from './game.js';

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.resolve(import.meta.dirname, '..');

const app = express();
app.disable('x-powered-by');
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules/three/build'), { maxAge: '1h' }));
app.use(express.static(path.join(ROOT, 'public')));

const world = generateWorld(Number(process.env.WORLD_SEED || 20251208));
const game = new Game(world);

app.get('/healthz', (req, res) => {
  res.json({
    ok: true,
    players: game.players.size,
    npcs: game.npcs.length,
    food: game.food.length,
    species: game.species.map((sp) => ({ name: sp.name, pop: sp.pop })),
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

game.onSnapshot = (snap) => {
  const payload = JSON.stringify(snap);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
};

wss.on('connection', (ws) => {
  let player = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (player) player.lastSeen = Date.now();

    if (msg.t === 'join') {
      if (!player) player = game.addPlayer(msg.name, ws);
      ws.send(JSON.stringify({
        t: 'init',
        id: player.id,
        world: game.worldLite(),
        you: game.selfState(player),
      }));
    } else if (msg.t === 'input' && player) {
      const th = Number(msg.throttle);
      const st = Number(msg.steer);
      player.input.throttle = Number.isFinite(th) ? Math.max(-1, Math.min(1, th)) : 0;
      player.input.steer = Number.isFinite(st) ? Math.max(-1, Math.min(1, st)) : 0;
    } else if (msg.t === 'breed' && player) {
      game.chooseBreed(player, msg.id);
    }
  });

  ws.on('close', () => {
    if (player) game.removePlayer(player.id);
  });
});

game.start();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Geneticer server listening on :${PORT} (seed ${world.seed}, ${world.obstacles.length} obstacles)`);
});
