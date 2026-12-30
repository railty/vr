# VR Arcade Lobby

Multi-room WebXR portal combining independent IWSDK apps under a single Cloudflare origin:

- `/` — **Lobby** (`lobby/`), reads `lobby/rooms.json`
- `/proj2/` — **Whac-A-Mole VR** (`proj2/`)
- `/hand/` — **Hand Joint Visualizer** (`hand/`)

## Local Build

```bash
npm run build
```

This builds each room listed in `lobby/rooms.json` and assembles everything into `site-dist/`.

## Add a New Room

1. Create a new folder (e.g. `my-room/`) with `base: './'` in `vite.config.ts`.
2. Add an entry to `lobby/rooms.json` with `"id": "my-room"` and `"path": "./my-room/"`.
3. Run `npm run build` — it automatically copies `my-room/dist/` to `site-dist/my-room/`.

## Deploy on Cloudflare (Workers Builds Auto-Deploy)

Connect your GitHub repository in the Cloudflare Dashboard:

- **Build command:** `npm run build:ci`
- **Build output directory:** `site-dist`
- **Node.js version:** `20.19+` or `22.12+`
