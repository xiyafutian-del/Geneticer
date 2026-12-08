# Geneticer — dev notes for agents

Online survival roguelike: 2D generated map, 3D low-poly creatures, real-time WebSocket multiplayer.

## Run

```
docker compose -f docker-compose.base44.yml up -d --build
```

- Single Node service (`server/index.js`) serves the static client from `public/` and the WebSocket endpoint at `/ws` on port 3000.
- Dependencies install on container start into the `node_modules` volume; `package-lock.json` is committed.
- `node --watch` restarts the server when `server/*.js` changes; client files are served fresh on request (no bundler).
- Three.js is served from `node_modules/three/build` at `/vendor/three/` and mapped by an import map in `public/index.html`.

## Things that are easy to get wrong

- Heading convention is `0 = +Z`, direction `(sin h, cos h)` — shared by server physics, the vision cones and mesh rotation.
- The vision overlay projects ground points with the live camera, so it stays correct while the camera lerps.
- Vision-blocking radius is `obstacle.vr` (wider than the collision radius `r`, because canopies block sight).
- Client HUD reads its own row from the 20 Hz snapshot: `[id,x,z,h,hp,maxHp,alive,name,hornCode,gen,stomach,cap,score]`.
- Stats are 1–10; `server/stats.js` holds every derived formula and the trade-off upgrade generator.

## Verify

- `curl -s localhost:3000/healthz` → `{"ok":true,...}`
- Open the preview, join, drive with WASD / on-screen buttons, check the two-eye vision and the breeding modal after eating enough grass.
