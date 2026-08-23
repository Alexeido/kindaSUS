const { v4: uuid } = require("uuid");
const { defaultMissions, defaultSabotages, assignCards } = require("./cards");
const { generateToken, bindToken } = require("./tokens");

const rooms = new Map(); // code -> Room

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () =>
      CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
    ).join("");
  } while (rooms.has(code));
  return code;
}

function createRoom() {
  const code = makeCode();
  const room = {
    code,
    adminToken: uuid(),
    status: "LOBBY",
    numImpostors: 1,
    missionsPerPlayer: 5,
    missions: defaultMissions(),
    mapImageUrl: "/maps/placeholder.png",
    players: new Map(),
    meeting: null,
    winner: null,
    winnerReason: null,
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    killCooldownSec: 30,
    meetingSec: 120,
    timeLimitSec: null,
    timeLimitEndsAt: null,
    startCooldownSec: 60,
    scanMode: "QR", // "QR" | "NFC" — toda la partida usa uno u otro
    // Registro unico de codigos fisicos de la sala.
    tokens: new Map(), // token -> { kind: "PLAYER"|"MISSION"|"SABOTAGE_POINT", refId }
    // Boton de alarma fisico: su QR se pega en la pared y quien lo escanea
    // convoca reunion de urgencia. Su codigo vive en el registro de tokens.
    alarmPoint: { mapX: null, mapY: null },
    alarmCooldownSec: 60,
    alarmUntil: 0,
    // Definiciones de sabotaje del anfitrion (no las instancias activas).
    sabotageDefs: defaultSabotages(), // [{ id, name, mode, durationSec, cooldownSec, windowSec, points:[{id,name,mapX,mapY}] }]
    sabotages: [], // instancias activas
    sabotageCooldowns: {},
  };
  rooms.set(code, room);
  return room;
}

function getRoom(code) {
  return rooms.get(String(code || "").toUpperCase()) || null;
}

function addPlayer(room, name, isAdmin) {
  const id = uuid();
  const player = {
    id,
    name: String(name || "").trim().slice(0, 24) || "Jugador",
    isAdmin: !!isAdmin,
    sessionToken: uuid(),
    socketId: null,
    connected: false,
    role: null,
    cardId: null,
    alive: true,
    bodyReported: false, // cadaver ya descubierto por alguien
    killCooldownUntil: 0,
    tagToken: null, // pulsera / QR de identidad
    missions: [],
  };
  room.players.set(id, player);
  // Token propio desde el primer momento: asi el movil ya puede enseñar su QR
  // sin que nadie tenga que imprimir ni vincular nada.
  player.tagToken = generateToken(room);
  bindToken(room, player.tagToken, "PLAYER", id);
  return player;
}

// Build shareable base URLs from the incoming request so they work with ngrok
// AND Duck DNS without any config. Optional PUBLIC_BASE_URL override.
function baseUrlFromReq(req) {
  const override = process.env.PUBLIC_BASE_URL;
  if (override && override.trim()) return override.trim().replace(/\/+$/, "");
  const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `${proto}://${host}`;
}

function joinUrl(room, req) {
  return `${baseUrlFromReq(req)}/r/${room.code}`;
}

function adminUrl(room, req) {
  return `${joinUrl(room, req)}?admin=${room.adminToken}`;
}

// Busca el codigo fisico vinculado a algo. El registro va de token -> dueño,
// asi que para el camino inverso hay que recorrerlo; son decenas de entradas.
function tokenOf(room, kind, refId) {
  for (const [token, entry] of room.tokens) {
    if (entry.kind === kind && entry.refId === refId) return token;
  }
  return null;
}

// Lobby/roster view — NEVER includes role or missions.
// `forAdmin` decide si se revela quien sigue vivo: durante la partida eso solo
// lo puede ver el anfitrion (antes iba a todo el mundo en cada tick).
function lobbyView(room, forAdmin = false) {
  return {
    code: room.code,
    status: room.status,
    numImpostors: room.numImpostors,
    meetingSec: room.meetingSec,
    killCooldownSec: room.killCooldownSec,
    startCooldownSec: room.startCooldownSec,
    timeLimitSec: room.timeLimitSec,
    timeLimitEndsAt: room.timeLimitEndsAt,
    mapImageUrl: room.mapImageUrl,
    scanMode: room.scanMode,
    alarmCooldownSec: room.alarmCooldownSec,
    // La ubicacion del boton de alarma la ve todo el mundo: hay que poder correr
    // hacia el. El codigo, solo el anfitrion.
    alarmPoint: {
      mapX: room.alarmPoint.mapX,
      mapY: room.alarmPoint.mapY,
      token: forAdmin ? tokenOf(room, "ALARM", "alarm") : undefined,
      bound: !!tokenOf(room, "ALARM", "alarm"),
    },
    // Solo el anfitrion configura sabotajes; sus puntos y codigos no se filtran.
    sabotageDefs: forAdmin
      ? (room.sabotageDefs || []).map((s) => ({
          ...s,
          points: (s.points || []).map((p) => ({
            ...p,
            token: tokenOf(room, "SABOTAGE_POINT", p.id),
          })),
        }))
      : undefined,
    sabotages: room.sabotages.map((s) => ({
      id: s.id,
      name: s.name,
      mode: s.mode,
      endsAt: s.endsAt,
      // A los jugadores les interesa donde estan los puntos y cuales faltan.
      points: (s.points || []).map((p) => ({
        id: p.id,
        name: p.name,
        mapX: p.mapX,
        mapY: p.mapY,
        done: !!p.done,
      })),
    })),
    // La config de mision lleva las coordenadas y va SOLO al anfitrion: si
    // fuese a todos, cualquiera veria en las devtools misiones que no son suyas.
    missions: room.missions.map((m) => {
      const base = {
        id: m.id,
        name: m.name,
        zone: m.zone,
        type: m.type || "GENERIC",
      };
      if (forAdmin) {
        base.desc = m.desc;
        base.interactive = m.interactive || false;
        base.config = m.config || {};
        base.spots = (m.spots || []).map((s) => ({
          ...s,
          token: tokenOf(room, "MISSION_SPOT", s.id),
        }));
      }
      return base;
    }),
    players: Array.from(room.players.values()).map((p) => {
      const base = {
        id: p.id,
        name: p.name,
        isAdmin: p.isAdmin,
        connected: p.connected,
      };
      // Quien esta vivo es informacion sensible mientras se juega: un cadaver
      // sin descubrir se veria desde las devtools de cualquiera.
      if (forAdmin || room.status !== "RUNNING") base.alive = p.alive;
      if (forAdmin) {
        base.bodyReported = p.bodyReported;
        base.tagToken = p.tagToken;
      }
      // Reveal everything once the game is over.
      if (room.status === "ENDED") {
        base.role = p.role;
        base.cardId = p.cardId;
        base.missions = p.missions.map((m) => ({
          missionId: m.missionId,
          status: m.status,
        }));
      }
      return base;
    }),
    // Quien se sabe que ha muerto: solo los cuerpos ya descubiertos. Un cadaver
    // sin encontrar NO aparece aqui, que es lo que le da gracia al juego.
    deadKnown: Array.from(room.players.values())
      .filter((p) => !p.alive && p.bodyReported)
      .map((p) => ({ id: p.id, name: p.name })),
    winner: room.winner,
    winnerReason: room.winnerReason,
  };
}

// Per-player private view (only the owning socket ever receives this).
function playerView(room, player) {
  const missionInfo = room.missions.reduce((acc, m) => {
    acc[m.id] = m;
    return acc;
  }, {});
return {
    status: room.status,
    role: player.role,
    cardId: player.cardId,
    alive: player.alive,
    bodyReported: player.bodyReported,
    tagToken: player.tagToken,
    scanMode: room.scanMode,
    // Los impostores se conocen entre ellos (lobbyView solo suelta los roles al
    // acabar, por eso la lista de aliados no aparecia nunca).
    allies:
      player.role === "IMPOSTOR"
        ? Array.from(room.players.values())
            .filter((p) => p.role === "IMPOSTOR" && p.id !== player.id)
            .map((p) => ({ id: p.id, name: p.name, alive: p.alive }))
        : [],
    // Que sabotajes puede lanzar. Solo el impostor, y solo los que tienen algun
    // punto con codigo: si no, seria una victoria regalada.
    sabotageOptions:
      player.role === "IMPOSTOR"
        ? (room.sabotageDefs || [])
            .filter(
              (s) =>
                s.enabled !== false &&
                (s.points || []).some((p) => tokenOf(room, "SABOTAGE_POINT", p.id))
            )
            .map((s) => ({ id: s.id, name: s.name, mode: s.mode }))
        : [],
    killCooldownUntil: player.killCooldownUntil,
    mapImageUrl: room.mapImageUrl,
    // Donde esta el boton de alarma, para pintarlo en el mapa de todos.
    alarmPoint: { mapX: room.alarmPoint.mapX, mapY: room.alarmPoint.mapY },
    // Mientras haya un sabotaje activo no se puede hacer nada mas.
    blockedBySabotage: room.sabotages.length > 0,
    deadKnown: Array.from(room.players.values())
      .filter((p) => !p.alive && p.bodyReported)
      .map((p) => ({ id: p.id, name: p.name })),
    timeLimitEndsAt: room.timeLimitEndsAt,
    timeLimitSec: room.timeLimitSec,
    winner: room.winner,
    winnerReason: room.winnerReason,
    // Un sabotaje activo lo ve toda la sala: hay que poder ir a resolverlo.
    sabotages: room.sabotages.map((s) => ({
      id: s.id,
      name: s.name,
      mode: s.mode,
      endsAt: s.endsAt,
      points: (s.points || []).map((p) => ({
        id: p.id,
        name: p.name,
        mapX: p.mapX,
        mapY: p.mapY,
        done: !!p.done,
      })),
    })),
    meeting: room.meeting
        ? {
            reporterId: room.meeting.reporterId,
            endsAt: room.meeting.endsAt,
            phase: room.meeting.phase || "voting",
            alivePlayers: Array.from(room.players.values())
              .filter((p) => p.alive)
              .map((p) => ({ id: p.id, name: p.name })),
            voteCast:
              player.sessionToken != null && room.meeting.votes.has(player.sessionToken)
                ? room.meeting.votes.get(player.sessionToken) === null
                  ? "skip"
                  : room.meeting.votes.get(player.sessionToken)
                : undefined,
          }
        : null,
missions: player.missions.map((m) => {
          const info = missionInfo[m.missionId] || {};
          const cfg = info.config || {};
          return {
            id: m.missionId,
            name: info.name || "",
            zone: info.zone || "",
            desc: info.desc || "",
            type: info.type || "GENERIC",
            interactive: info.interactive || false,
            // Se copia la config MENOS lo que no le incumbe al jugador. Las
            // coordenadas si van: son justo lo que tiene que ver en el mapa.
            config: cfg,
            metadata: m.metadata || {},
            status: m.status,
            startedAt: m.startedAt || null,
            solved: !!m.solved,
            // Solo LA ubicacion que le ha tocado a este jugador. Una mision
            // puede estar en varios sitios, pero cada uno va al suyo.
            point: (() => {
              const s = (info.spots || []).find((x) => x.id === m.spotId);
              return s && s.mapX != null ? { mapX: s.mapX, mapY: s.mapY, name: s.name } : null;
            })(),
            spotName: (() => {
              const s = (info.spots || []).find((x) => x.id === m.spotId);
              return s ? s.name || "" : "";
            })(),
            requiresScan: !!(cfg.requireStart || cfg.requireEnd),
          };
        }),
  };
}

module.exports = {
  rooms,
  makeCode,
  createRoom,
  getRoom,
  addPlayer,
  assignCards,
  baseUrlFromReq,
  joinUrl,
  adminUrl,
  lobbyView,
  playerView,
};