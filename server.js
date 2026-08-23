const path = require("path");
const http = require("http");
const express = require("express");
const multer = require("multer");
const { Server } = require("socket.io");
const { v4: uuid } = require("uuid");

const {
  createRoom,
  getRoom,
  addPlayer,
  assignCards,
  joinUrl,
  adminUrl,
  lobbyView,
  playerView,
  rooms,
} = require("./src/rooms");
const { defaultMissions, defaultSabotages } = require("./src/cards");
const {
  normalizeToken,
  bindToken,
  resolveToken,
  generateToken,
  unbindRef,
} = require("./src/tokens");
const { verifyPhoto, isPhotoMission } = require("./src/vision");
const { isMinigame, validateMinigame } = require("./src/minigames");
const win = require("./src/win");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json());

// Nada de cache en el cliente. Cloudflare, por defecto, marca los estaticos con
// `max-age=14400`: un movil se quedaba 4 HORAS ejecutando el JS viejo despues
// de desplegar, y el bug arreglado seguia ahi. En una app de fiesta que se toca
// entre partidas, revalidar siempre sale mucho mas barato que eso.
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  next();
});

const publicDir = path.join(__dirname, "public");
// `index: false` es imprescindible: por defecto express.static sirve el
// index.html crudo en "/" y se adelanta a la ruta que incrusta la version,
// dejando el marcador {{B}} sin sustituir en el HTML.
const staticOpts = { etag: false, lastModified: false, cacheControl: false, index: false };

// Identificador de arranque. Los assets se sirven ADEMAS bajo /b/<BUILD>/...,
// y como la version va en la RUTA (no en la query), los imports relativos entre
// modulos la heredan solos: /b/123/js/app.js importa ./screens/lobby.js y pide
// /b/123/js/screens/lobby.js. Asi ninguna cache, ni del navegador ni de un
// proxy, puede servir una mezcla de codigo viejo y nuevo despues de desplegar.
const BUILD = String(Date.now());

app.use("/b/:build", express.static(publicDir, staticOpts));
app.use(express.static(publicDir, staticOpts));

// Ensure uploads dir exists and serve it.
const uploadsDir = path.join(__dirname, "public", "uploads");
require("fs").mkdirSync(uploadsDir, { recursive: true });
app.use("/uploads", express.static(uploadsDir));

// Un plano fotografiado con el movil es JPEG, no PNG, y suele pasar de 5 MB.
const MAP_TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, !!MAP_TYPES[file.mimetype]),
});

// ---- HTTP routes ----

// El index se genera con la version incrustada. Va siempre sin cache, asi que
// es el ancla desde la que se refresca todo lo demas.
let indexTemplate = null;
function indexHtml() {
  if (indexTemplate === null) {
    indexTemplate = require("fs").readFileSync(path.join(publicDir, "index.html"), "utf8");
  }
  return indexTemplate.replace(/\{\{B\}\}/g, BUILD);
}
const sendIndex = (req, res) => res.type("html").send(indexHtml());

app.get("/", sendIndex);
app.get("/r/:code", sendIndex);

// Map upload (admin). Validates code + adminToken, returns the public URL.
app.post("/api/upload", upload.single("map"), (req, res) => {
  const fs = require("fs");
  if (!req.file) {
    return res.status(400).json({
      error: "Imagen no válida. Tiene que ser PNG, JPG o WEBP y pesar menos de 12 MB.",
    });
  }
  const room = getRoom(req.query.code);
  if (!room || room.adminToken !== req.query.adminToken) {
    // El fichero ya esta en disco cuando llega la comprobacion: si no se borra,
    // cada intento no autorizado deja basura en uploads para siempre.
    try {
      fs.unlinkSync(req.file.path);
    } catch (e) {}
    return res.status(403).json({ error: "No autorizado." });
  }
  const finalName = req.file.filename + (MAP_TYPES[req.file.mimetype] || ".png");
  fs.renameSync(req.file.path, path.join(uploadsDir, finalName));
  const url = `/uploads/${finalName}`;
  room.mapImageUrl = url;
  emitLobby(room);
  res.json({ mapImageUrl: url });
});

// Foto de una mision: se verifica con el modelo de vision y, si pasa, se marca
// la mision como hecha por el camino normal.
const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype)),
});

app.post("/api/photo", photoUpload.single("photo"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No se ha recibido ninguna imagen." });
  const room = getRoom(req.body.code);
  if (!room || room.status !== "RUNNING")
    return res.status(400).json({ error: "La partida no esta en marcha." });

  const player = Array.from(room.players.values()).find(
    (p) => p.sessionToken === req.body.sessionToken
  );
  if (!player) return res.status(403).json({ error: "No estas en esta partida." });
  if (!player.alive && player.role !== "CREW")
    return res.status(403).json({ error: "Estas fuera de la partida." });

  const pm = player.missions.find((m) => m.missionId === req.body.missionId);
  if (!pm) return res.status(404).json({ error: "Esa mision no es tuya." });
  const mission = room.missions.find((m) => m.id === pm.missionId);
  if (!mission) return res.status(404).json({ error: "Mision desconocida." });

  const cfg = mission.config || {};
  if (bloqueadoPorSabotaje(room))
    return res.status(400).json({ error: SABOTAJE_ACTIVO });
  if (cfg.requireStart && !pm.startedAt)
    return res.status(400).json({ error: "Primero escanea al llegar a la estacion." });

  try {
    const verdict = await verifyPhoto({
      imageBase64: req.file.buffer.toString("base64"),
      mimeType: req.file.mimetype,
      mission,
      assignedObject: (pm.metadata && pm.metadata.assignedObject) || "",
    });
    if (!verdict.ok) {
      return res.json({ ok: false, reason: verdict.reason || "No cuela. Intentalo otra vez." });
    }
    // Si la mision exige escaneo de salida, la foto no la cierra por si sola.
    pm.solved = true;
    if (!cfg.requireEnd) {
      pm.status = "DONE";
      emitProgress(room, player);
      recomputeWin(room);
    }
    emitPlayer(room, player);
    return res.json({ ok: true, reason: verdict.reason || "", pendingScan: !!cfg.requireEnd });
  } catch (e) {
    const msg =
      e.code === "NO_API_KEY"
        ? "El servidor no tiene configurada la clave de la API de vision."
        : "No se ha podido verificar la foto: " + (e.message || "error desconocido");
    return res.status(502).json({ error: msg });
  }
});

// ---- Helpers ----

const UUID_RE = /^[0-9a-f-]{36}$/i;
const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);

function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

// Camino inverso del registro: que codigo esta vinculado a esto.
function tokenFor(room, kind, refId) {
  for (const [token, entry] of room.tokens) {
    if (entry.kind === kind && entry.refId === refId) return token;
  }
  return null;
}

// Coordenada normalizada del mapa: fuera de [0,1] no significa nada.
function coord(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, Math.round(n * 10000) / 10000));
}

// Con un sabotaje activo la partida se para: todo el mundo a resolverlo. Es lo
// que hace que un sabotaje sea urgente de verdad y no algo que se ignora.
const SABOTAJE_ACTIVO = "Hay un sabotaje activo. Resuélvelo antes de seguir.";
function bloqueadoPorSabotaje(room) {
  return room.sabotages.length > 0;
}

// Dos vistas: el anfitrion ve quien sigue vivo, el resto no.
function emitLobby(room) {
  const pub = lobbyView(room, false);
  const adm = lobbyView(room, true);
  for (const p of room.players.values()) {
    if (p.socketId) io.to(p.socketId).emit("lobby:update", p.isAdmin ? adm : pub);
  }
}

function emitPlayer(room, player) {
  if (player.socketId) io.to(player.socketId).emit("room:state", playerView(room, player));
}

function emitProgress(room, player) {
  io.to(room.code).emit("task:progress", {
    playerId: player.id,
    name: player.name,
    done: player.missions.filter((x) => x.status === "DONE").length,
    total: player.missions.length,
  });
}

function emitRoomState(room) {
  for (const p of room.players.values()) {
    if (p.socketId) {
      io.to(p.socketId).emit("room:state", playerView(room, p));
    }
  }
  emitLobby(room);
}

// Arranca la reunion. `victim` es el cadaver encontrado, o null si es una
// reunion de urgencia. Al reunirse se revelan TODOS los cuerpos.
function startMeeting(room, reporter, victim) {
  if (room.status !== "RUNNING") return;
  const revealed = [];
  for (const p of room.players.values()) {
    if (!p.alive && !p.bodyReported) {
      p.bodyReported = true;
      revealed.push(p.name);
    }
  }
  room.status = "MEETING";
  room.meeting = {
    reporterId: reporter ? reporter.id : null,
    votes: new Map(),
    endsAt: null,
    phase: "gather",
  };
  const alive = Array.from(room.players.values())
    .filter((p) => p.alive)
    .map((p) => ({ id: p.id, name: p.name }));
  io.to(room.code).emit("meeting:start", {
    alivePlayers: alive,
    phase: "gather",
    endsAt: null,
    reporterName: reporter ? reporter.name : null,
    foundName: victim ? victim.name : null,
    revealed,
  });
  emitRoomState(room);
}

function endGame(room, result) {
  room.status = "ENDED";
  room.winner = result.team;
  room.winnerReason = result.reason;
  room.endedAt = Date.now();
  room.meeting = null;
  room.sabotages = [];
  io.to(room.code).emit("game:won", { team: result.team, reason: result.reason });
  if (result.team === "CREW") io.to(room.code).emit("game:alarm", {});
  emitLobby(room);
}

function recomputeWin(room) {
  const result = win.checkWin(room);
  if (result) {
    if (room.status !== "ENDED") endGame(room, result);
    return true;
  }
  return false;
}

function startMeetingTimer(room) {
  if (room._meetingTimer) clearTimeout(room._meetingTimer);
  room._meetingTimer = setTimeout(() => {
    if (room.status === "MEETING") resolveMeeting(room);
  }, room.meetingSec * 1000);
}

function resolveMeeting(room) {
  if (room.status !== "MEETING" || !room.meeting) return;
  const aliveCount = Array.from(room.players.values()).filter((p) => p.alive).length;
  const votes = room.meeting.votes; // Map<sessionToken, targetId|null>
  const counts = {};
  let skipped = 0;
  for (const targetId of votes.values()) {
    if (targetId == null) skipped++;
    else counts[targetId] = (counts[targetId] || 0) + 1;
  }
  // Highest vote count; ties => nobody eliminated.
  let topId = null;
  let topCount = 0;
  let tie = false;
  for (const [id, c] of Object.entries(counts)) {
    if (c > topCount) {
      topCount = c;
      topId = id;
      tie = false;
    } else if (c === topCount) {
      tie = true;
    }
  }
  // Elimination requires a strict majority of >40% of alive players.
  const threshold = aliveCount * 0.4;
  const eliminated = topId && !tie && topCount > threshold ? room.players.get(topId) : null;
  const wasImpostor = eliminated ? eliminated.role === "IMPOSTOR" : false;

  if (eliminated) {
    eliminated.alive = false; // fully out (if impostor) or ghost (if crew)
  }

  room.meeting = null;
  room.status = "RUNNING";
  if (room._meetingTimer) clearTimeout(room._meetingTimer);

  io.to(room.code).emit("meeting:resolve", {
    eliminatedId: eliminated ? eliminated.id : null,
    eliminatedName: eliminated ? eliminated.name : null,
    wasImpostor,
    counts,
    skipped,
    tie: !eliminated,
  });

  if (!recomputeWin(room)) emitRoomState(room);
}

// ---- Socket handlers ----

io.on("connection", (socket) => {
  socket.on("room:create", (payload, ack) => {
    const room = createRoom();
    const host = addPlayer(room, payload && payload.hostName, true);
    host.socketId = socket.id;
    host.connected = true;
    socket.join(room.code);
    const jUrl = joinUrl(room, socket.request);
    const aUrl = adminUrl(room, socket.request);
    ack &&
      ack({
        code: room.code,
        adminToken: room.adminToken,
        joinUrl: jUrl,
        adminUrl: aUrl,
        sessionToken: host.sessionToken,
        isAdmin: true,
        playerId: host.id,
      });
    emitLobby(room);
    emitRoomState(room); // so the host renders the lobby, not the player screen
  });

  socket.on("room:join", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room) return ack && ack({ error: "Sala no encontrada." });

    let player = null;
    if (payload.sessionToken) {
      player = Array.from(room.players.values()).find(
        (p) => p.sessionToken === payload.sessionToken
      );
    }
    if (!player) {
      if (room.status !== "LOBBY") {
        return ack && ack({ error: "La partida ya empezó. No se admiten nuevos jugadores." });
      }
      player = addPlayer(room, payload.name, false);
    }
    player.socketId = socket.id;
    player.connected = true;
    const code = room.code;
    socket.join(code);

    ack &&
      ack({
        code: room.code,
        sessionToken: player.sessionToken,
        playerId: player.id,
        joinUrl: joinUrl(room, socket.request),
        adminUrl: adminUrl(room, socket.request),
        isAdmin: player.isAdmin,
        adminToken: player.isAdmin ? room.adminToken : undefined,
      });
    emitLobby(room);
    emitRoomState(room);
  });

  socket.on("admin:configure", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return ack && ack({ error: "No autorizado." });
    if (room.status !== "LOBBY") return ack && ack({ error: "La partida ya empezó." });

if (Array.isArray(payload.missions)) {
       const prevIds = new Set(room.missions.map((m) => m.id));
       const missions = payload.missions
         .map((m) => {
           const mission = {
             // El id DEBE viajar de ida y vuelta: si se regenera, el codigo QR
             // vinculado a esta mision se queda huerfano en cada guardado.
             id: isUuid(m.id) ? m.id : uuid(),
             name: String(m.name || "").slice(0, 60),
             zone: String(m.zone || "").slice(0, 40),
             desc: String(m.desc || "").slice(0, 200),
             type: String(m.type || "GENERIC").slice(0, 20),
             interactive: m.interactive === true,
             config: {}
           };
           
           // Generic config passthrough with sanitization
           if (m.config && typeof m.config === 'object') {
             for (const [key, value] of Object.entries(m.config)) {
               if (typeof value === 'string') {
                 mission.config[key] = value.slice(0, 50);
               } else if (Array.isArray(value)) {
                 mission.config[key] = value.map(v => typeof v === 'string' ? v.slice(0, 30) : v).slice(0, 20);
               } else if (typeof value === 'number') {
                 mission.config[key] = value;
               }
             }
           }
           // El prompt de la mision de IA es un texto largo: el paso generico
           // lo cortaria a 50 caracteres y se quedaria sin instrucciones.
           if (m.config && typeof m.config.aiPrompt === "string") {
             mission.config.aiPrompt = m.config.aiPrompt.slice(0, 600);
           }

           // Las ubicaciones van FUERA de config, saneadas a mano: el paso
           // generico deja colar objetos anidados por accidente y no valida nada.
           mission.spots = (Array.isArray(m.spots) ? m.spots : [])
             .map((s) => ({
               id: isUuid(s && s.id) ? s.id : uuid(),
               name: String((s && s.name) || "").slice(0, 40),
               mapX: coord(s && s.mapX),
               mapY: coord(s && s.mapY),
             }))
             .slice(0, 8);
           // Toda mision tiene al menos una ubicacion, aunque este sin ubicar.
           if (mission.spots.length === 0) {
             mission.spots = [{ id: uuid(), name: mission.zone || "", mapX: null, mapY: null }];
           }

           return mission;
         })
         .filter((m) => m.name.trim())
         .slice(0, 20);
       if (missions.length >= 1) {
         const prevSpots = new Set();
         for (const m of room.missions) {
           for (const s of m.spots || []) prevSpots.add(s.id);
         }
         room.missions = missions;
         // Una mision o ubicacion borrada suelta su codigo, que queda libre.
         const keep = new Set(missions.map((m) => m.id));
         for (const id of prevIds) {
           if (!keep.has(id)) unbindRef(room, "MISSION", id);
         }
         const keepSpots = new Set(missions.flatMap((m) => (m.spots || []).map((s) => s.id)));
         for (const id of prevSpots) {
           if (!keepSpots.has(id)) unbindRef(room, "MISSION_SPOT", id);
         }
       }
     }
    if (typeof payload.missionsPerPlayer === "number") {
      room.missionsPerPlayer = clampNum(payload.missionsPerPlayer, 1, 20, 5);
    }
    if (typeof payload.numImpostors === "number") {
      // Sin tope artificial de 2: el unico limite real es dejar tripulantes.
      const max = Math.max(1, room.players.size - 1);
      room.numImpostors = Math.max(1, Math.min(payload.numImpostors, max));
    }
    if (typeof payload.meetingSec === "number") {
      room.meetingSec = Math.max(10, Math.min(600, payload.meetingSec));
    }
    if (typeof payload.killCooldownSec === "number") {
      room.killCooldownSec = Math.max(0, Math.min(600, payload.killCooldownSec));
    }
    if (payload.timeLimitSec != null) {
      room.timeLimitSec =
        payload.timeLimitSec === 0 || payload.timeLimitSec === ""
          ? null
          : Math.max(60, Math.min(7200, Number(payload.timeLimitSec)));
    }
    if (typeof payload.startCooldownSec === "number") {
      room.startCooldownSec = Math.max(0, Math.min(600, payload.startCooldownSec));
    }
    if (payload.scanMode === "QR" || payload.scanMode === "NFC") {
      room.scanMode = payload.scanMode;
    }
    if (Array.isArray(payload.sabotages)) {
      const prevPoints = new Set();
      for (const s of room.sabotageDefs || []) {
        for (const p of s.points || []) prevPoints.add(p.id);
      }
      const keptPoints = new Set();

      room.sabotageDefs = payload.sabotages
        .map((s) => {
          const points = (Array.isArray(s.points) ? s.points : [])
            .map((p) => {
              const id = isUuid(p.id) ? p.id : uuid();
              keptPoints.add(id);
              return {
                id,
                name: String(p.name || "").slice(0, 40),
                mapX: numOrNull(p.mapX),
                mapY: numOrNull(p.mapY),
              };
            })
            .filter((p) => p.name.trim())
            .slice(0, 8);
          return {
            id: isUuid(s.id) ? s.id : uuid(),
            name: String(s.name || "").slice(0, 40),
            mode: s.mode === "SIMULTANEO" ? "SIMULTANEO" : "INDEPENDIENTE",
            durationSec: clampNum(s.durationSec, 30, 1800, 240),
            cooldownSec: clampNum(s.cooldownSec, 0, 3600, 240),
            windowSec: clampNum(s.windowSec, 2, 120, 10),
            enabled: s.enabled !== false,
            points,
          };
        })
        .filter((s) => s.name.trim())
        .slice(0, 10);

      // Los codigos de los puntos que ya no existen se sueltan.
      for (const id of prevPoints) {
        if (!keptPoints.has(id)) unbindRef(room, "SABOTAGE_POINT", id);
      }
    }
    if (payload.alarmPoint && typeof payload.alarmPoint === "object") {
      room.alarmPoint = {
        mapX: coord(payload.alarmPoint.mapX),
        mapY: coord(payload.alarmPoint.mapY),
      };
    }
    if (typeof payload.alarmCooldownSec === "number") {
      room.alarmCooldownSec = clampNum(payload.alarmCooldownSec, 0, 900, 60);
    }
    if (payload.mapImageUrl) room.mapImageUrl = payload.mapImageUrl;

    ack && ack({ ok: true });
    emitLobby(room);
  });

  socket.on("admin:start", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return ack && ack({ error: "No autorizado." });
    if (room.status !== "LOBBY") return ack && ack({ error: "Ya empezada." });
    // Allow single player for testing if admin presses start twice quickly (within 5 seconds)
    const isSinglePlayerTest = room.players.size === 1 && room._testStartAllowed;
    if (room.players.size < 3 && !isSinglePlayerTest)
      return ack && ack({ error: "Se necesitan al menos 3 jugadores." });
    
    // Clear test flag
    delete room._testStartAllowed;

    assignCards(room);
    room.status = "RUNNING";
    room.startedAt = Date.now();
    if (room.timeLimitSec) room.timeLimitEndsAt = Date.now() + room.timeLimitSec * 1000;

    // Enfriamiento inicial: antes se podia matar en el segundo 1 de la partida.
    const firstKillAt = Date.now() + (room.startCooldownSec || 0) * 1000;
    for (const p of room.players.values()) {
      p.bodyReported = false;
      if (p.role === "IMPOSTOR") p.killCooldownUntil = firstKillAt;
    }

    // Private game:started to each socket.
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit("game:started", playerView(room, p));
    }
    emitLobby(room);
    ack && ack({ ok: true });
  });

  // Enable single-player test mode (second click on start button)
  socket.on("admin:test-start", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return;
    if (room.players.size === 1) {
      room._testStartAllowed = true;
      ack && ack({ ok: true });
    }
  });

  socket.on("task:toggle", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.status !== "RUNNING") return;
    const player = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!player) return;
    // Ghosts (dead crew) can still mark tasks; only fully-out players (dead
    // impostors) are blocked. Alive players are always allowed.
    if (!player.alive && player.role !== "CREW") return;
    if (bloqueadoPorSabotaje(room)) return;
    const m = player.missions.find((x) => x.missionId === payload.missionId);
    if (!m) return;
    // Si la mision exige presentarse en una estacion, no vale marcarla desde el sofa.
    const mission = room.missions.find((x) => x.id === m.missionId);
    const cfg = (mission && mission.config) || {};
    if (cfg.requireStart && !m.startedAt) return;
    if (cfg.requireEnd) return; // se completa escaneando al salir
    m.status = m.status === "DONE" ? "PENDING" : "DONE";
    if (player.socketId) io.to(player.socketId).emit("room:state", playerView(room, player));
    // progress to admin
    io.to(room.code).emit("task:progress", {
      playerId: player.id,
      name: player.name,
      done: player.missions.filter((x) => x.status === "DONE").length,
      total: player.missions.length,
    });
    recomputeWin(room);
  });

  // Escaneo fisico: un unico costurón para todo lo que se toca con QR/NFC.
  // Responde SIEMPRE por ack con un motivo legible; los handlers viejos fallaban
  // con un return mudo y el jugador no se enteraba de nada.
  socket.on("scan:submit", (payload, ack) => {
    const reply = (res) => ack && ack(res);
    const room = getRoom(payload && payload.code);
    if (!room) return reply({ error: "Sala no encontrada." });

    const player = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!player) return reply({ error: "No estas en esta partida." });

    const intent = String((payload && payload.intent) || "").toUpperCase();
    const raw = normalizeToken(payload && payload.token);
    if (!raw) return reply({ error: "Codigo vacio." });

    // Vincular una pulsera fisica a uno mismo. Se permite en el lobby.
    if (intent === "BIND") {
      if (room.status !== "LOBBY")
        return reply({ error: "Solo puedes vincular tu codigo antes de empezar." });
      const res = bindToken(room, raw, "PLAYER", player.id);
      if (res.error) return reply({ error: res.error });
      player.tagToken = res.token;
      emitRoomState(room);
      return reply({ ok: true, action: "BIND", message: "Codigo vinculado." });
    }

    if (room.status !== "RUNNING")
      return reply({ error: "Ahora mismo no se puede escanear." });

    const target = resolveToken(room, raw);

    if (intent === "KILL") {
      if (player.role !== "IMPOSTOR" || !player.alive)
        return reply({ error: "No puedes eliminar a nadie." });
      const now = Date.now();
      if (now < player.killCooldownUntil) {
        const left = Math.ceil((player.killCooldownUntil - now) / 1000);
        return reply({ error: `Enfriamiento activo: ${left}s.` });
      }
      if (!target || target.kind !== "PLAYER")
        return reply({ error: "Ese codigo no es de ningun jugador." });
      const victim = room.players.get(target.refId);
      if (!victim) return reply({ error: "Ese jugador ya no esta en la partida." });
      if (victim.id === player.id) return reply({ error: "Ese eres tu." });
      if (victim.role === "IMPOSTOR")
        return reply({ error: "Ese es tu companero impostor." });
      if (!victim.alive) return reply({ error: "Ya estaba muerto." });

      victim.alive = false;
      victim.bodyReported = false; // queda como cadaver sin descubrir
      player.killCooldownUntil = now + room.killCooldownSec * 1000;

      // Sin anuncio a la sala: solo se entera la victima (y el anfitrion).
      if (victim.socketId)
        io.to(victim.socketId).emit("you:killed", { by: null });
      if (victim.socketId)
        io.to(victim.socketId).emit("room:state", playerView(room, victim));
      if (player.socketId)
        io.to(player.socketId).emit("room:state", playerView(room, player));
      emitLobby(room);
      recomputeWin(room);
      return reply({ ok: true, action: "KILL", message: `${victim.name} eliminado.` });
    }

    // Un mismo boton para las dos cosas: el servidor distingue por el codigo
    // escaneado si es un cadaver o el boton de alarma de la pared.
    if (intent === "REPORT" || intent === "ALARM") {
      if (!player.alive) return reply({ error: "Los muertos no reportan." });

      if (target && target.kind === "ALARM") {
        if (bloqueadoPorSabotaje(room))
          return reply({ error: "No se puede convocar reunión con un sabotaje activo." });
        const ahora = Date.now();
        if (ahora < room.alarmUntil) {
          const s = Math.ceil((room.alarmUntil - ahora) / 1000);
          return reply({ error: `El botón de alarma se recarga en ${s}s.` });
        }
        room.alarmUntil = ahora + (room.alarmCooldownSec || 0) * 1000;
        startMeeting(room, player, null);
        return reply({ ok: true, action: "ALARM", message: "¡Reunión de urgencia!" });
      }

      if (!target || target.kind !== "PLAYER")
        return reply({ error: "Ese codigo no es de ningun jugador ni del botón de alarma." });
      const victim = room.players.get(target.refId);
      if (!victim) return reply({ error: "Ese jugador ya no esta en la partida." });
      if (victim.alive) return reply({ error: `${victim.name} esta vivo.` });
      if (victim.bodyReported) return reply({ error: "Ese cuerpo ya se habia encontrado." });

      startMeeting(room, player, victim);
      return reply({ ok: true, action: "REPORT", message: `Has encontrado a ${victim.name}.` });
    }

    if (intent === "MISSION_START" || intent === "MISSION_END") {
      if (bloqueadoPorSabotaje(room)) return reply({ error: SABOTAJE_ACTIVO });
      const pm = player.missions.find((m) => m.missionId === payload.missionId);
      if (!pm) return reply({ error: "Esa mision no es tuya." });
      const mission = room.missions.find((m) => m.id === payload.missionId);
      if (!mission) return reply({ error: "Mision desconocida." });
      // Cada mision puede estar en varios sitios; a cada jugador se le asigna
      // UNO, y solo ese vale: si no, bastaria con ir al mas cercano.
      if (!target || target.kind !== "MISSION_SPOT")
        return reply({ error: "Ese codigo no es de ninguna mision." });
      if (!pm.spotId)
        return reply({ error: "Esta mision no tiene ubicacion asignada." });
      if (target.refId !== pm.spotId) {
        const miSpot = (mission.spots || []).find((s) => s.id === pm.spotId);
        const suyo = (mission.spots || []).some((s) => s.id === target.refId);
        return reply({
          error: suyo
            ? `Esa es otra ubicación de la misma misión. A ti te toca ${
                (miSpot && miSpot.name) || "la tuya"
              }.`
            : "Ese no es el codigo de esta mision.",
        });
      }

      if (intent === "MISSION_START") {
        pm.startedAt = Date.now();
        emitPlayer(room, player);
        return reply({ ok: true, action: "MISSION_START", message: "Estacion registrada." });
      }

      if (!pm.startedAt)
        return reply({ error: "Primero escanea al llegar a la estacion." });
      if (pm.status === "DONE") return reply({ ok: true, action: "MISSION_END" });
      // Escanear al salir no vale como atajo: la prueba hay que haberla hecho.
      if (isMinigame(mission.type) && !pm.solved)
        return reply({ error: "Primero resuelve la prueba en el movil." });
      if (isPhotoMission(mission.type) && !pm.solved)
        return reply({ error: "Primero haz la foto y que la den por buena." });
      pm.status = "DONE";
      emitPlayer(room, player);
      emitProgress(room, player);
      recomputeWin(room);
      return reply({ ok: true, action: "MISSION_END", message: "Mision completada." });
    }

    if (intent === "SABOTAGE") {
      if (!player.alive) return reply({ error: "Los muertos no reparan nada." });
      if (!target || target.kind !== "SABOTAGE_POINT")
        return reply({ error: "Ese codigo no es de ningun punto de sabotaje." });
      const res = resolveSabotageScan(room, player, target);
      if (res.error) return reply({ error: res.error });
      if (res.resolved) clearSabotage(room, true);
      emitRoomState(room);
      return reply({ ok: true, action: "SABOTAGE", message: res.message });
    }

    return reply({ error: "Escaneo no reconocido." });
  });

  // El jugador ha resuelto el minijuego en su movil. El servidor comprueba la
  // solucion contra el puzle que el mismo genero: el cliente no decide solo.
  socket.on("mission:solve", (payload, ack) => {
    const reply = (r) => ack && ack(r);
    const room = getRoom(payload && payload.code);
    if (!room || room.status !== "RUNNING") return reply({ error: "La partida no esta en marcha." });

    const player = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!player) return reply({ error: "No estas en esta partida." });
    if (!player.alive && player.role !== "CREW") return reply({ error: "Estas fuera de la partida." });

    const pm = player.missions.find((m) => m.missionId === payload.missionId);
    if (!pm) return reply({ error: "Esa mision no es tuya." });
    const mission = room.missions.find((m) => m.id === pm.missionId);
    if (!mission) return reply({ error: "Mision desconocida." });
    if (!isMinigame(mission.type)) return reply({ error: "Esa mision no es un minijuego." });

    if (bloqueadoPorSabotaje(room)) return reply({ error: SABOTAJE_ACTIVO });

    const cfg = mission.config || {};
    if (cfg.requireStart && !pm.startedAt)
      return reply({ error: "Primero escanea el codigo al llegar." });

    if (!validateMinigame(mission.type, pm.metadata, payload.solution)) {
      return reply({ error: "No es correcto. Vuelve a intentarlo." });
    }

    pm.solved = true;
    // Si no hay que escanear al salir, la mision se cierra aqui.
    if (!cfg.requireEnd) {
      pm.status = "DONE";
      emitProgress(room, player);
    }
    emitPlayer(room, player);
    recomputeWin(room);
    return reply({
      ok: true,
      pendingScan: !!cfg.requireEnd,
      message: cfg.requireEnd ? "¡Hecho! Escanea el codigo al salir." : "Mision completada.",
    });
  });

  // ---- Vinculacion de codigos fisicos (misiones y puntos de sabotaje) ----
  // Un unico juego de handlers, genericos sobre `kind`. Devuelven a QUIEN
  // pertenece un codigo ya usado, para que el anfitrion sepa cual ha repetido.
  function pointExists(room, kind, refId) {
    if (kind === "ALARM") return refId === "alarm"; // hay uno solo por sala
    if (kind === "MISSION") return room.missions.some((m) => m.id === refId);
    if (kind === "MISSION_SPOT")
      return room.missions.some((m) => (m.spots || []).some((s) => s.id === refId));
    if (kind === "SABOTAGE_POINT")
      return (room.sabotageDefs || []).some((s) =>
        (s.points || []).some((p) => p.id === refId)
      );
    return false;
  }

  function ownerLabel(room, entry) {
    if (!entry) return null;
    if (entry.kind === "ALARM") return "el botón de alarma";
    if (entry.kind === "PLAYER") {
      const p = room.players.get(entry.refId);
      return p ? `el jugador ${p.name}` : "un jugador";
    }
    if (entry.kind === "MISSION") {
      const m = room.missions.find((x) => x.id === entry.refId);
      return m ? `la mision "${m.name}"` : "otra mision";
    }
    if (entry.kind === "MISSION_SPOT") {
      for (const m of room.missions) {
        const sp = (m.spots || []).find((s) => s.id === entry.refId);
        if (sp) return `la ubicación "${sp.name || m.zone}" de "${m.name}"`;
      }
      return "otra ubicación";
    }
    if (entry.kind === "SABOTAGE_POINT") {
      for (const s of room.sabotageDefs || []) {
        const pt = (s.points || []).find((p) => p.id === entry.refId);
        if (pt) return `el punto "${pt.name}" del sabotaje "${s.name}"`;
      }
      return "otro punto de sabotaje";
    }
    return "otra cosa";
  }

  // Los codigos de mision cuelgan de la UBICACION (MISSION_SPOT), no de la
  // mision. Un `kind` que no sea de los tres se rechaza en vez de caer en uno
  // por defecto: vincular a un tipo que el escaneo no resuelve gasta el codigo
  // y no lo detectaria nadie hasta la partida.
  function pointKind(payload) {
    return ["SABOTAGE_POINT", "ALARM", "MISSION_SPOT"].includes(payload.kind) ? payload.kind : null;
  }

  socket.on("admin:bindPoint", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return ack && ack({ error: "No autorizado." });
    const kind = pointKind(payload);
    if (!kind) return ack && ack({ error: "Tipo de punto desconocido." });
    if (!pointExists(room, kind, payload.refId))
      return ack && ack({ error: "Guarda la configuracion antes de vincular el codigo." });

    const token = normalizeToken(payload.token);
    const existing = resolveToken(room, token);
    if (existing && !(existing.kind === kind && existing.refId === payload.refId)) {
      return ack && ack({ error: `Ese codigo ya esta en ${ownerLabel(room, existing)}.` });
    }

    const res = bindToken(room, token, kind, payload.refId);
    if (res.error) return ack && ack({ error: res.error });
    emitLobby(room);
    ack && ack({ ok: true, token: res.token });
  });

  socket.on("admin:unbindPoint", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return ack && ack({ error: "No autorizado." });
    const kind = pointKind(payload);
    if (!kind) return ack && ack({ error: "Tipo de punto desconocido." });
    unbindRef(room, kind, payload.refId);
    emitLobby(room);
    ack && ack({ ok: true });
  });

  // Genera un codigo aleatorio para imprimir (cuando no hay etiquetas fisicas).
  socket.on("admin:newPointToken", (payload, ack) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken)
      return ack && ack({ error: "No autorizado." });
    const kind = pointKind(payload);
    if (!kind) return ack && ack({ error: "Tipo de punto desconocido." });
    if (!pointExists(room, kind, payload.refId))
      return ack && ack({ error: "Guarda la configuracion antes de generar el codigo." });
    const token = generateToken(room);
    bindToken(room, token, kind, payload.refId);
    emitLobby(room);
    ack && ack({ ok: true, token });
  });

  // A player reports a body -> the meeting starts right away (everyone goes
  // to the meeting). The admin then starts the timed vote from inside it.
  // Reunion de urgencia sin cadaver (queda para el anfitrion).
  socket.on("meeting:report", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.status !== "RUNNING") return;
    const reporter = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!reporter || !reporter.alive) return;
    if (!reporter.isAdmin) return;
    startMeeting(room, reporter, null);
  });

  // Admin starts the actual timed vote once everyone is gathered.
  socket.on("admin:startVoting", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken) return;
    if (room.status !== "MEETING" || !room.meeting || room.meeting.phase !== "gather") return;
    room.meeting.phase = "voting";
    room.meeting.endsAt = Date.now() + room.meetingSec * 1000;
    const alive = Array.from(room.players.values())
      .filter((p) => p.alive)
      .map((p) => ({ id: p.id, name: p.name }));
    io.to(room.code).emit("meeting:start", {
      alivePlayers: alive,
      phase: "voting",
      endsAt: room.meeting.endsAt,
    });
    emitRoomState(room);
    startMeetingTimer(room);
  });

  socket.on("admin:cancelMeeting", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken) return;
    if (!room.pendingMeeting) return;
    room.pendingMeeting = null;
    io.to(room.code).emit("meeting:canceled", {});
  });

  socket.on("meeting:vote", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.status !== "MEETING" || !room.meeting) return;
    if (room.meeting.phase !== "voting") return; // only during the timed vote
    const voter = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!voter || !voter.alive) return;
    const target = payload.targetPlayerId || null;
    // Solo se puede votar a alguien que siga vivo. Antes solo se comprobaba que
    // existiera, asi que un cliente desfasado podia votar a un muerto.
    if (target) {
      const objetivo = room.players.get(target);
      if (!objetivo || !objetivo.alive) return;
    }
    room.meeting.votes.set(voter.sessionToken, target);
    if (voter.socketId) io.to(voter.socketId).emit("room:state", playerView(room, voter));
    // End early once every alive player has voted.
    const aliveCount = Array.from(room.players.values()).filter((p) => p.alive).length;
    if (room.meeting.votes.size >= aliveCount) resolveMeeting(room);
  });

  socket.on("admin:newgame", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken) return;
    for (const p of room.players.values()) {
      p.role = null;
      p.cardId = null;
      p.alive = true;
      p.bodyReported = false;
      p.killCooldownUntil = 0;
      p.missions = [];
    }
    room.status = "LOBBY";
    room.winner = null;
    room.winnerReason = null;
    room.meeting = null;
    room.timeLimitEndsAt = null;
    room.sabotages = [];
    if (room._meetingTimer) clearTimeout(room._meetingTimer);
    emitRoomState(room);
  });

  // Full reset: wipe all players and missions, keep the lobby code + admin token.
  // The admin who triggered it is re-added as the host so they stay in control.
  socket.on("admin:reset", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken) return;
    const adminPlayer = Array.from(room.players.values()).find((p) => p.isAdmin) || null;
    room.players = new Map();
    room.tokens = new Map(); // los codigos de la partida anterior dejan de valer
    room.sabotageDefs = defaultSabotages();
    room.missions = defaultMissions();
    room.status = "LOBBY";
    room.winner = null;
    room.winnerReason = null;
    room.meeting = null;
    room.sabotages = [];
    room.pendingMeeting = null;
    room.timeLimitSec = null;
    room.timeLimitEndsAt = null;
    room.numImpostors = 1;
    room.killCooldownSec = 30;
    room.meetingSec = 120;
    if (room._meetingTimer) clearTimeout(room._meetingTimer);
    if (adminPlayer) {
      adminPlayer.role = null;
      adminPlayer.cardId = null;
      adminPlayer.alive = true;
      adminPlayer.bodyReported = false;
      adminPlayer.killCooldownUntil = 0;
      adminPlayer.missions = [];
      adminPlayer.connected = true;
      adminPlayer.socketId = socket.id;
      room.players.set(adminPlayer.id, adminPlayer);
      adminPlayer.tagToken = generateToken(room);
      bindToken(room, adminPlayer.tagToken, "PLAYER", adminPlayer.id);
    }
    // everyone else must rejoin
    socket.to(room.code).emit("room:reset", {});
    emitRoomState(room);
  });

  socket.on("player:rename", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room) return;
    const player = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!player) return;
    const name = String(payload.name || "").trim().slice(0, 24);
    if (!name) return;
    player.name = name;
    if (player.socketId) io.to(player.socketId).emit("room:state", playerView(room, player));
    emitLobby(room);
  });

  socket.on("disconnect", () => {
    for (const room of require("./src/rooms").rooms.values()) {
      for (const p of room.players.values()) {
        if (p.socketId === socket.id) {
          p.socketId = null;
          p.connected = false;
          emitLobby(room);
        }
      }
    }
  });

  // Admin kicks a player from lobby
  socket.on("admin:kick", (payload) => {
    const room = getRoom(payload && payload.code);
    if (!room || room.adminToken !== payload.adminToken) return;
    if (room.status !== "LOBBY") return;
    const player = room.players.get(payload.playerId);
    if (!player || player.isAdmin) return;
    unbindRef(room, "PLAYER", player.id);
    room.players.delete(payload.playerId);
    io.to(room.code).emit("player:kicked", { playerId: payload.playerId });
    emitLobby(room);
  });

  // ---- Sabotajes ----
  // Un sabotaje es una lista de PUNTOS fisicos, cada uno con su QR pegado en su
  // sitio. Dos formas de resolverlo:
  //   INDEPENDIENTE: hay que dejar TODOS los puntos hechos antes de que expire.
  //                  Una misma persona puede hacerlos todos si le da tiempo.
  //   SIMULTANEO:    los puntos los tienen que escanear PERSONAS DISTINTAS
  //                  dentro de una ventana de pocos segundos.
  socket.on("sabotage:activate", (payload, ack) => {
    const reply = (r) => ack && ack(r);
    const room = getRoom(payload && payload.code);
    if (!room || room.status !== "RUNNING") return reply({ error: "La partida no esta en marcha." });

    const player = Array.from(room.players.values()).find(
      (p) => p.sessionToken === payload.sessionToken
    );
    if (!player || player.role !== "IMPOSTOR" || !player.alive)
      return reply({ error: "No puedes sabotear." });

    const def = (room.sabotageDefs || []).find((s) => s.id === payload.sabotageId);
    if (!def) return reply({ error: "Sabotaje desconocido." });
    if (def.enabled === false) return reply({ error: "Ese sabotaje esta desactivado." });
    if (room.sabotages.length > 0) return reply({ error: "Ya hay un sabotaje activo." });

    const now = Date.now();
    const until = room.sabotageCooldowns[def.id] || 0;
    if (now < until)
      return reply({ error: `Enfriamiento: ${Math.ceil((until - now) / 1000)}s.` });

    // Sin puntos con codigo no hay forma de resolverlo: seria un premio gratis.
    const points = (def.points || []).filter((p) => tokenFor(room, "SABOTAGE_POINT", p.id));
    if (points.length === 0)
      return reply({ error: "Ese sabotaje no tiene ningun punto con codigo vinculado." });
    if (def.mode === "SIMULTANEO" && points.length < 2)
      return reply({ error: "Un sabotaje simultaneo necesita al menos 2 puntos con codigo." });

    room.sabotages.push({
      id: uuid(),
      defId: def.id,
      name: def.name,
      mode: def.mode,
      windowSec: def.windowSec,
      endsAt: now + def.durationSec * 1000,
      points: points.map((p) => ({ ...p, done: false, byId: null, at: 0 })),
    });
    room.sabotageCooldowns[def.id] = now + (def.durationSec + def.cooldownSec) * 1000;

    // Evento propio para que el movil suene distinto (y vibre) al sabotaje:
    // no es lo mismo una reunion que "todo el mundo a correr".
    io.to(room.code).emit("sabotage:started", { id: def.id, name: def.name, mode: def.mode });
    emitRoomState(room);
    reply({ ok: true, message: `Sabotaje "${def.name}" activado.` });
  });

  // Escaneo de un punto de sabotaje. Devuelve por que no cuela, si no cuela.
  function resolveSabotageScan(room, player, target) {
    const sab = room.sabotages[0];
    if (!sab) return { error: "No hay ningun sabotaje activo." };
    const point = sab.points.find((p) => p.id === target.refId);
    if (!point) return { error: "Ese punto no es de este sabotaje." };
    // En modo simultaneo un punto SIEMPRE se puede volver a reclamar: si no,
    // el primero que lo toca lo bloquea y dos personas distintas no llegan
    // nunca a coincidir dentro de la ventana.
    if (point.done && sab.mode !== "SIMULTANEO")
      return { ok: true, message: "Ese punto ya estaba resuelto." };

    const now = Date.now();
    point.done = true;
    point.byId = player.id;
    point.at = now;

    if (sab.mode === "SIMULTANEO") {
      // Valen los puntos hechos por personas DISTINTAS dentro de la ventana.
      const win = sab.windowSec * 1000;
      const recientes = sab.points.filter((p) => p.done && now - p.at <= win);
      const personas = new Set(recientes.map((p) => p.byId));
      if (recientes.length >= sab.points.length && personas.size >= sab.points.length) {
        return { ok: true, resolved: true, message: "¡Sabotaje resuelto!" };
      }
      // Los que se salgan de la ventana caducan y hay que repetirlos.
      for (const p of sab.points) {
        if (p.done && now - p.at > win) {
          p.done = false;
          p.byId = null;
        }
      }
      const faltan = sab.points.filter((p) => !p.done).length;
      return {
        ok: true,
        message: `Punto marcado. Faltan ${faltan} a la vez (${sab.windowSec}s).`,
      };
    }

    const faltan = sab.points.filter((p) => !p.done).length;
    if (faltan === 0) return { ok: true, resolved: true, message: "¡Sabotaje resuelto!" };
    return { ok: true, message: `Punto resuelto. Faltan ${faltan}.` };
  }

  function clearSabotage(room, success) {
    const sab = room.sabotages.shift();
    if (!sab) return;
    io.to(room.code).emit("sabotage:resolved", { id: sab.id, name: sab.name, success });
  }

});

// Expiracion de sabotajes y limite de tiempo.
// Va FUERA de io.on("connection"): antes se creaba un timer por cada socket
// conectado y nunca se limpiaba, asi que con N moviles cada tick se emitia N veces.
setInterval(() => {
  for (const room of rooms.values()) {
    // Check game time limit expiration
    if (room.status === "RUNNING" && room.timeLimitEndsAt && Date.now() > room.timeLimitEndsAt) {
      room.sabotages = [];
      endGame(room, { team: "IMPOSTOR", reason: "Tiempo limite alcanzado" });
      continue;
    }

    if (room.status !== "RUNNING") continue;

    const sab = room.sabotages[0];
    if (!sab) continue;

    const now = Date.now();

    // En modo simultaneo los puntos hechos caducan al salirse de la ventana,
    // aunque nadie escanee nada: si no, bastaria con ir uno por uno despacio.
    if (sab.mode === "SIMULTANEO") {
      let cambiado = false;
      for (const p of sab.points) {
        if (p.done && now - p.at > sab.windowSec * 1000) {
          p.done = false;
          p.byId = null;
          cambiado = true;
        }
      }
      if (cambiado) emitRoomState(room);
    }

    if (now > sab.endsAt) {
      io.to(room.code).emit("sabotage:resolved", {
        id: sab.id,
        name: sab.name,
        success: false,
      });
      room.sabotages = [];
      endGame(room, { team: "IMPOSTOR", reason: `Sabotaje "${sab.name}" sin resolver` });
    }
  }
}, 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Real-Life Among Us listening on :${PORT}`));