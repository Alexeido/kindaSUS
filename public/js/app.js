import * as landing from "./screens/landing.js";
import * as lobby from "./screens/lobby.js";
import * as player from "./screens/player.js";
import * as meeting from "./screens/meeting.js";
import * as results from "./screens/results.js";
import { missionLoader } from "./missions/loader.js";
import { releaseEphemeral } from "./camera.js";

const screens = { landing, lobby, player, meeting, results };

const socket = io();

const ctx = {
  socket,
  screen: "landing",
  code: null,
  sessionToken: null,
  playerId: null,
  isAdmin: false,
  adminToken: null,
  joinUrl: "",
  adminUrl: "",
  room: null, // lobby view
  me: null, // private player view
  progress: {}, // playerId -> {done,total}
  timers: [],
  meetingPlayers: null,
  meetingEndsAt: null,
  meetingPhase: null,
  lastResolve: null,
  winner: null,
  pendingMeeting: null,
  lastName: "",
  audioUnlocked: false,
};

// ---- URL / identity helpers ----
function readParams() {
  const url = new URL(location.href);
  return url;
}
function syncFromUrl() {
  const url = new URL(location.href);
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9]{3,8})$/);
  if (m) {
    ctx.code = m[1].toUpperCase();
    ctx.adminToken = url.searchParams.get("admin") || ctx.adminToken || null;
    ctx.isAdmin = !!ctx.adminToken;
    const p = url.searchParams.get("p");
    if (p) ctx.sessionToken = p;
  }
}
function updateUrl() {
  const url = new URL(location.href);
  if (ctx.code) {
    url.pathname = "/r/" + ctx.code;
    if (ctx.isAdmin) url.searchParams.set("admin", ctx.adminToken);
    else url.searchParams.delete("admin");
    if (ctx.sessionToken) url.searchParams.set("p", ctx.sessionToken);
    else url.searchParams.delete("p");
    history.replaceState({}, "", url.toString());
  }
}

// ---- toast / audio ----
let toastTimer = null;
function toast(msg, ms = 2500) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

let audioCtx = null;
function unlockAudio() {
  if (ctx.audioUnlocked) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    ctx.audioUnlocked = true;
  } catch (e) {}
}
document.addEventListener("pointerdown", unlockAudio, { once: false });

// Alarma de sabotaje: mas larga, mas grave y con vibracion. Tiene que notarse
// con el movil en el bolsillo y distinguirse del aviso de reunion.
function playSabotageAlarm() {
  try {
    if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 600]);
  } catch (e) {}
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    // Sirena: barrido de tono, seis veces.
    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.42;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(420, t);
      o.frequency.linearRampToValueAtTime(900, t + 0.2);
      o.frequency.linearRampToValueAtTime(420, t + 0.38);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + 0.42);
    }
  } catch (e) {}
}

function playAlarm() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "square";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, now + i * 0.5);
      g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.5 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.5 + 0.4);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + i * 0.5);
      o.stop(now + i * 0.5 + 0.45);
    }
  } catch (e) {}
}

// ---- rendering ----
function clearTimers() {
  ctx.timers.forEach((t) => clearInterval(t));
  ctx.timers = [];
}

function route() {
  if (!ctx.code) return "landing";
  if (ctx.room && ctx.room.status === "ENDED") return "results";
  if (!ctx.sessionToken) return "join";
  // Sin estado de sala no hay partida que pintar. Antes esto caia en "player" y
  // dejaba la pantalla de juego vacia (misiones en blanco, rol inexistente),
  // que es lo que se veia al reconectar con una sesion de una sala que ya no
  // existe: el servidor guarda todo en memoria y un reinicio se las lleva.
  if (!ctx.room) return "landing";
  if (ctx.room.status === "MEETING") return "meeting";
  if (ctx.room.status === "LOBBY") return "lobby";
  return "player";
}

// La sesion guardada apunta a una sala que ya no existe: se olvida entera para
// que el jugador pueda crear o unirse a otra sin tener que borrar datos a mano.
function forgetSession(msg) {
  try {
    if (ctx.code) {
      localStorage.removeItem("au_token_" + ctx.code);
      localStorage.removeItem("au_admin_" + ctx.code);
    }
  } catch (e) {}
  ctx.sessionToken = null;
  ctx.code = null;
  ctx.room = null;
  ctx.me = null;
  ctx.admin = null;
  ctx.isAdmin = false;
  ctx.adminToken = null;
  ctx.winner = null;
  try {
    history.replaceState({}, "", "/");
  } catch (e) {}
  if (msg) toast(msg, 5000);
}

async function render() {
  clearTimers();
  // Cualquier camara cuyo <video> viva dentro de #app muere en este innerHTML:
  // hay que soltar el hardware antes, o el stream se queda colgado encendido.
  releaseEphemeral();
  // Y cualquier pantalla con formularios a medio rellenar tiene su oportunidad
  // de guardarlos: lobby:update llega cada vez que entra un jugador.
  const prev = screens[ctx.screen];
  if (prev && typeof prev.beforeUnmount === "function") {
    try {
      prev.beforeUnmount(ctx);
    } catch (e) {}
  }
  const name = route();
  ctx.screen = name;
  const app = document.getElementById("app");
  const mod = screens[name] || screens.landing;

  if (typeof mod.render === "function") {
    if (mod.render.constructor.name === 'AsyncFunction') {
      app.innerHTML = await mod.render(ctx);
    } else {
      app.innerHTML = mod.render(ctx);
    }
  }
  
  if (typeof mod.mount === "function") mod.mount(ctx);
}

// ---- socket wiring ----
socket.on("connect", () => {
  document.getElementById("reconnect-overlay").classList.add("hidden");
  if (ctx.code && ctx.sessionToken) {
    socket.emit("room:join", { code: ctx.code, sessionToken: ctx.sessionToken }, (ack) => {
      if (ack && ack.error) {
        forgetSession("Esa sala ya no existe. Crea una nueva o pide el enlace otra vez.");
      } else if (ack) {
        applyJoinAck(ack);
      }
      render();
    });
  }
});
socket.on("disconnect", () => {
  document.getElementById("reconnect-overlay").classList.remove("hidden");
});

socket.on("lobby:update", (data) => {
  // MEZCLAR, no reemplazar: `room:state` aporta campos que lobbyView no trae
  // (sabotageOptions, alarmPoint...). Al asignar el objeto entero se borraban,
  // y como emitRoomState manda room:state ANTES que el lobby, siempre ganaba
  // el que los borraba: el impostor nunca llegaba a ver sus sabotajes.
  const previos = ctx.room || {};
  ctx.room = {
    sabotageOptions: previos.sabotageOptions,
    ...data,
  };
  if (ctx.screen === "lobby") {
    render();
    return;
  }
  // If the screen we'd land on changed (e.g. null-room -> lobby after create),
  // re-render so the host ends up on the lobby/admin screen instead of "Tu partida".
  if (route() !== ctx.screen) render();
});
socket.on("game:started", (data) => {
  ctx.me = data;
  render();
});
socket.on("room:state", (data) => {
  ctx.me = data;
  // Update room with sabotage and player sabotage data
  if (!ctx.room) {
    ctx.room = {};
  }
  if (data.status) ctx.room.status = data.status;
  // Sin esto el modo de escaneo se perderia justo al empezar la partida:
  // durante RUNNING ya no llegan lobby:update a los jugadores normales.
  if (data.scanMode) ctx.room.scanMode = data.scanMode;
  if (data.sabotages) ctx.room.sabotages = data.sabotages;
  if (data.sabotageOptions) ctx.room.sabotageOptions = data.sabotageOptions;
  if (data.mapImageUrl) ctx.room.mapImageUrl = data.mapImageUrl;
  if (data.timeLimitEndsAt !== undefined) ctx.room.timeLimitEndsAt = data.timeLimitEndsAt;
  if (data.timeLimitSec !== undefined) ctx.room.timeLimitSec = data.timeLimitSec;
  if (data.winner) {
    ctx.winner = { team: data.winner, reason: data.winnerReason };
  }
  // Sync meeting state for late (re)joiners so the timer matches everyone else.
  if (data.meeting && data.meeting.alivePlayers) {
    ctx.meetingPlayers = data.meeting.alivePlayers;
    ctx.meetingEndsAt = data.meeting.endsAt;
    ctx.meetingPhase = data.meeting.phase;
    ctx.meetingVote = data.meeting.voteCast; // restore vote target
    if (ctx.screen === "meeting" && ctx.meetingVote !== undefined) {
      render(); // Re-render to show restored vote
    }
  }
  render();
});
socket.on("task:progress", (data) => {
  ctx.progress[data.playerId] = { done: data.done, total: data.total };
  if (ctx.screen === "lobby" && ctx.isAdmin) {
    const el = document.querySelector(`[data-progress="${data.playerId}"]`);
    if (el)
      el.textContent = `${data.done}/${data.total}` + (data.total ? "" : "");
  }
});
socket.on("meeting:resolve", (data) => {
  ctx.lastResolve = data;
  ctx._vote = undefined;
  ctx.meetingVote = undefined;
  if (data.eliminatedName) {
    toast(
      data.tie
        ? "Empate: nadie eliminado."
        : `${data.eliminatedName} era ${data.wasImpostor ? "IMPOSTOR" : "tripulante"} y sale de la partida.`,
      4000
    );
  }
  // server will push room:state (RUNNING) or game:won
});
// Una muerte ya NO se anuncia a la sala: el cuerpo queda sin descubrir hasta
// que alguien lo escanee. Solo la victima se entera.
socket.on("you:killed", () => {
  toast("💀 Te han eliminado. Tírate al suelo y espera a que te encuentren.", 6000);
});
socket.on("game:won", (data) => {
  ctx.winner = { team: data.team, reason: data.reason };
  ctx._vote = undefined;
  ctx.meetingVote = undefined;
  render();
});
socket.on("game:alarm", () => playAlarm());

socket.on("meeting:start", (data) => {
  ctx.meetingPlayers = data.alivePlayers;
  ctx.meetingEndsAt = data.endsAt;
  ctx.meetingPhase = data.phase;
  if (data.phase === "gather") {
    ctx.meetingFound = data.foundName || null;
    ctx.meetingReporter = data.reporterName || null;
    ctx.meetingRevealed = data.revealed || [];
    // Alarm on meeting request (gather phase) to alert everyone.
    playAlarm();
    if (data.foundName) {
      toast(`🚨 ${data.reporterName || "Alguien"} ha encontrado a ${data.foundName}`, 5000);
    }
  }
  // Note: don't clear _vote/meetingVote here - they come from room:state
  render();
});
socket.on("room:reset", () => {
  ctx.sessionToken = null;
  ctx.me = null;
  ctx.room = null;
  ctx._vote = undefined;
  ctx.meetingVote = undefined;
  if (typeof lobby.onRoomReset === "function") lobby.onRoomReset(ctx);
  toast("La sala se reinició. Vuelve a unirte con el código.");
  render();
});
socket.on("player:kicked", (data) => {
    if (ctx.playerId === data.playerId) {
      ctx.sessionToken = null;
      ctx.me = null;
      ctx.room = null;
      toast("Has sido expulsado de la sala.");
      render();
    }
  });

socket.on("sabotage:started", (data) => {
  playSabotageAlarm();
  toast(`🚨 ¡SABOTAJE! ${data.name} — corre a resolverlo`, 6000);
  render();
});

socket.on("sabotage:resolved", (data) => {
  toast(
    data.success
      ? `✓ Sabotaje "${data.name}" resuelto.`
      : `❌ El sabotaje "${data.name}" no se resolvió a tiempo.`,
    4000
  );
  render();
});

function renamePlayer(name) {
  socket.emit("player:rename", { code: ctx.code, sessionToken: ctx.sessionToken, name });
}

// ---- join ack application ----
function applyJoinAck(ack) {
  ctx.code = ack.code;
  ctx.sessionToken = ack.sessionToken || ctx.sessionToken;
  ctx.playerId = ack.playerId;
  ctx.joinUrl = ack.joinUrl;
  ctx.adminUrl = ack.adminUrl;
  if (ack.isAdmin) {
    ctx.isAdmin = true;
    ctx.adminToken = ack.adminToken;
  }
  updateUrl();
  try {
    localStorage.setItem("au_token_" + ack.code, ctx.sessionToken);
  } catch (e) {}
}

// ---- public join/create API used by screens ----
function createRoom(hostName) {
  socket.emit("room:create", { hostName }, (ack) => {
    if (ack.error) return toast(ack.error);
    applyJoinAck(ack);
    render();
  });
}
function joinRoom(code, name) {
  socket.emit("room:join", { code: code.toUpperCase(), name }, (ack) => {
    if (ack.error) return toast(ack.error);
    applyJoinAck(ack);
    render();
  });
}

// Salir de la sala a mano. Antes no habia forma de hacerlo: si la sesion
// guardada apuntaba a una sala muerta, el unico remedio era borrar los datos
// del navegador.
function leaveRoom() {
  if (!confirm("¿Salir de esta sala? Podrás volver a entrar con el código.")) return;
  forgetSession();
  render();
}

window.AU = {
  ctx,
  createRoom,
  joinRoom,
  toast,
  render,
  renamePlayer,
  leaveRoom,
  missionLoader,
};

// Sin contexto seguro (tipico: entrar por http://192.168.x.x en vez de por el
// enlace https del tunel) el navegador ni siquiera define navigator.mediaDevices,
// asi que la camara y el NFC fallan de forma incomprensible. Avisamos antes.
function warnInsecureContext() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  if (window.isSecureContext || local) return;
  const el = document.createElement("div");
  el.className = "banner";
  el.style.cssText =
    "position:fixed;left:0;right:0;top:0;z-index:9999;background:var(--impostor);" +
    "color:#fff;padding:10px;text-align:center;font-size:0.85rem";
  el.textContent =
    "Estás entrando por una dirección no segura: la cámara y el NFC están bloqueados. " +
    "Abre el enlace https que ha compartido el anfitrión.";
  document.body.appendChild(el);
}

// ---- boot ----
warnInsecureContext();
syncFromUrl();
// Initialize mission loader
  missionLoader.loadAllMissions().catch(e => console.warn('Failed to load missions:', e));
// restore token for this code from localStorage if present
if (ctx.code) {
  try {
    const t = localStorage.getItem("au_token_" + ctx.code);
    if (t && !ctx.sessionToken) ctx.sessionToken = t;
  } catch (e) {}
}
render();
