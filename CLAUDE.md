# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install
npm start                          # node server.js — listens on PORT (default 3000)
npm run build                      # regenerates public/js/missions/manifest.json
docker compose up -d --build       # builds the image and starts the app
docker compose logs -f amongus
```

There is no test suite, linter, bundler, or transpiler. The client is plain ES modules served straight from `public/`, so a browser refresh is the whole edit-reload cycle; only server-side changes need a restart.

**The dev machine has no Node, npm or Docker on PATH.** Verification happens over SSH on the owner's Raspberry Pi (`~/kindasus`, container `reallife-amongus`, public at `https://amogus.alexeido.com` via their Cloudflare Tunnel). Gotchas that cost real time:

- `docker compose up -d` runs the **built image**, not the synced source. After syncing code you must `docker compose build`, or run a throwaway container with the source bind-mounted (`docker run -v ~/kindasus:/app -w /app node:20-alpine node server.js`) for fast iteration.
- Socket.IO acks never fire when a handler doesn't exist, so an integration test awaiting one hangs forever. Always wrap test `emit` in a timeout.
- **The SSH tunnel drops on anything long.** A build or a test run held open over `ssh` dies mid-way ("Broken pipe") and leaves orphaned containers holding the source mount. Write the work to a script and launch it with `setsid nohup … >/dev/null 2>&1 &`, appending a sentinel line to a log, then poll the log from separate short SSH calls. `timeout N docker run` only kills the *client*: the container survives, so clean up with `docker rm -f $(docker ps -aq --filter ancestor=node:20-alpine)` before re-running.
- Integration tests connect to an **already-running** server on `localhost:3000` — they don't start one. Inside a throwaway container, launch `node server.js &` and wait for the port before running them, and mount them under `/app` so `require` resolves `node_modules` (`socket.io-client` is a dev-only extra: `npm install --no-save socket.io-client`).

Camera and Web NFC need a **secure context**: over `http://192.168.x.x` `navigator.mediaDevices` is `undefined` (a `TypeError`, not a permission prompt). Always test through the HTTPS tunnel URL.

## Architecture

Single Express + Socket.IO process holding **all state in memory** (`rooms` Map in [src/rooms.js](src/rooms.js)). Restarting destroys every in-progress game. No database; only uploaded map images persist, in `public/uploads/`.

### The two views define the whole client contract

- `lobbyView(room, forAdmin)` — broadcast per-recipient, **not** to the room, precisely so the admin variant can carry secrets. Mission `config`, physical codes, `sabotageDefs` and (during `RUNNING`) who is still `alive` go **only to the admin**. Leaking any of them lets a player read the answers from devtools.
- `playerView(room, player)` — sent only to that player's own socket: role, their own missions, impostor allies, and `sabotageOptions` for impostors.

### Physical codes (`src/tokens.js`)

One registry per room, `token -> { kind, refId }`, with `kind` in `PLAYER | MISSION_SPOT | SABOTAGE_POINT | ALARM`. `bindToken` rejects a code already owned by something else, which is what gives the admin "that QR is already on mission X". A token is whatever a scan produced: arbitrary QR text, or an NFC tag's `serialNumber` (nothing is written to tags).

There is **no station entity**. A mission owns a list of **spots**, each with its own code and map position — the code hangs off `MISSION_SPOT`, never off the mission, because the same mission can exist in several places and each place needs its own QR. Sabotages own a list of points that work the same way. The legacy `MISSION` kind survives only in `unbindRef` cleanup; `admin:bindPoint` **rejects** any kind outside the three real ones, because binding to a kind the scan path never resolves would burn the code silently until game night.

Missions and spots must **round-trip their ids** through `admin:configure`, or the codes unbind on the next save.

### Scanning

Everything physical goes through one socket event, `scan:submit`, with an explicit `intent` (`BIND | KILL | REPORT | MISSION_START | MISSION_END | SABOTAGE`) and an **ack carrying a human-readable reason**. Client side, `scan.js` picks NFC or camera-QR from `room.scanMode` and always returns a plain string. There is deliberately **no automatic fallback from NFC to QR**: in an NFC game the tokens are tag serials, so a QR could never match.

`public/js/camera.js` is a single-owner registry — nobody else may call `getUserMedia`. Two live streams means `NotReadableError` on Android and a black frame on iOS.

### Map coordinates

Stored as two flat numbers, `config.mapX` / `config.mapY`, normalized to `[0,1]`. This is deliberate: the `admin:configure` sanitizer passes numbers through but **silently drops nested objects and booleans** — a `{x,y}` would vanish, which is also why flags are stored as the number `1`.

Pins are positioned in percent inside `.map-stage`, and **zoom scales the stage, not the `<img>`**, so pins stay anchored with no JS recalculation.

### Missions

Runtime plugins: `missions/loader.js` fetches `manifest.json`, dynamically imports each module and falls back to the base `MissionModule` on failure. Three families:

- **Minigames** (`WIRING REACTOR KEYPAD DIAL SWIPE GYRO HOLD ASTEROIDS SPOT TRACE`) — the puzzle is **generated and validated server-side** in `src/minigames.js`; the per-player instance lives in `playerMission.metadata`, so the client never holds the answer.
- **Photo, verified by a vision model** (`PHOTO`, `DRAW`, `AI`) — listed in `PHOTO_TYPES` in `src/vision.js`. `AI` is the free-form one: the admin writes, in their own words, what to photograph and what to check (`config.aiPrompt`), and the prompt tells the model to judge **only** that. `aiPrompt` needs its own branch in the `admin:configure` sanitizer — the generic path truncates strings to 50 chars.
- `GENERIC` — trust.

`defaultMissions()` ships **exactly one of each type**, each with the type's own description from `describe()` in `src/minigames.js` and one spot. `assignCards` then hands every player a random subset.

Adding a type: create `missions/missions/<type>.js` with `static type` and `static metadata` (including `desc`, which is what auto-fills the description field when the admin picks the type), add it to `manifest.json`, and register a generator in `src/mission-generators.js` + `src/cards.js` if it needs per-player data. The admin dropdown is driven by `missionLoader.getAvailableTypes()`, so nothing else needs touching. `scripts/generate-manifest.js` derives ids from `static type`, not the filename.

**Mission ids must round-trip.** The editor sends `id` back and the server preserves anything matching the uuid pattern. If that breaks, every physical code silently unbinds on the next save.

### Admin panel (`public/js/screens/admin/`)

`draft.js` holds a **draft buffer**, and it is not optional: `lobby:update` arrives whenever a player joins and `render()` replaces `#app.innerHTML` wholesale, so without it the admin loses whatever they were typing. `beforeUnmount` snapshots the DOM into the draft; `mergeServerFacts` re-adopts server-owned fields (tokens, map URL) by id.

The same section descriptors render as either a step-by-step wizard or an accordion. `renderMissionCard` is the single source of the mission markup — it used to be triplicated across the render/add/import paths and the three copies had already diverged.

### Photo verification (`src/vision.js`)

OpenAI-compatible `/v1/chat/completions` with an `image_url` data URI. Configured for DeepSeek (`deepseek-v4-flash-vision-exp`); `deepseek-v4-flash` returns 400 "This model does not support image".

**These are reasoning models**: they spend `reasoning_tokens` before emitting anything visible, so a low `max_tokens` yields an empty response. An empty or truncated reply is raised as an error, never treated as a rejected photo — otherwise a correct photo gets refused mid-party. Tune with `VISION_MAX_TOKENS` (default 1500).

There is **no `dotenv`**: env vars must go in the `environment:` block of `docker-compose.yml` (which substitutes from `.env`) or the shell.

### Sabotages

Admin-configured `room.sabotageDefs`, each a list of points with their own QR and map position, in one of two modes:

- `INDEPENDIENTE` — every point must be resolved before the timer; one person may do them all.
- `SIMULTANEO` — points must be scanned by **distinct** people within `windowSec`. A point stays re-claimable in this mode; blocking re-scans makes it impossible for two people to ever coincide.

An unresolved sabotage ends the game for the impostors, so activation is refused unless enough points actually have codes bound.

## Conventions and gotchas

- All user-facing strings are **Spanish**.
- No build step: browser-native ESM with explicit `.js` extensions, no bare specifiers.
- All HTML is string-templated — run user-supplied values through `escapeHtml`.
- Prefer classes over inline `style=`; the admin panel used to carry 45 inline styles with classes used only as JS selectors.
- Mobile-first: minimum 44px tap targets. `button { width: 100% }` is the default, so any horizontal button row needs `width:auto` — that default silently turned a 7-tab bar into 350px of stacked buttons.
- Elements holding a `MediaStream` or a live form must never live inside `#app` without a teardown/snapshot hook.

## Documentation in the repo

- [README.md](README.md) — player-facing setup and Cloudflare Tunnel instructions. Its event table predates the scanning rework.
- [AGENTS.md](AGENTS.md) — append-only changelog from earlier agents; line numbers have drifted badly.
- [documentacion/](documentacion/) — `ROADMAP_AND_ARCHITECTURE.md` proposes React + TypeScript + Prisma + PostgreSQL, none of which is used, and `IMPLEMENTATION_GUIDE.md` describes files that do not exist. **Both are obsolete**; `amongus_porimplementar.txt` is the only one still worth reading, as the owner's original wish list.
