// Borrador de configuracion.
//
// Por que existe: `lobby:update` llega cada vez que entra un jugador, y
// app.js render() reemplaza #app.innerHTML entero. Sin borrador, al anfitrion
// se le borraba lo que estuviera escribiendo en cuanto alguien se unia a la
// sala. Todo el panel se pinta desde aqui, nunca directamente desde `room`.

export function ensureAdminUI(ctx) {
  if (!ctx.admin) {
    ctx.admin = {
      mode: "wizard", // "wizard" | "review"
      step: 0,
      open: {},
      setupDone: false,
      draft: null,
    };
    try {
      const raw = localStorage.getItem("au_admin_" + ctx.code);
      if (raw) {
        const saved = JSON.parse(raw);
        ctx.admin.mode = saved.mode || "wizard";
        ctx.admin.step = saved.step || 0;
        ctx.admin.setupDone = !!saved.setupDone;
        ctx.admin.open = saved.open || {};
      }
    } catch (e) {}
  }
  return ctx.admin;
}

export function persistAdminUI(ctx) {
  try {
    const { mode, step, setupDone, open } = ctx.admin;
    localStorage.setItem(
      "au_admin_" + ctx.code,
      JSON.stringify({ mode, step, setupDone, open })
    );
  } catch (e) {}
}

export function clearAdminUI(ctx) {
  ctx.admin = null;
  try {
    localStorage.removeItem("au_admin_" + ctx.code);
  } catch (e) {}
}

function fromRoom(room) {
  return {
    timeLimitSec: room.timeLimitSec || 0,
    scanMode: room.scanMode || "QR",
    numImpostors: room.numImpostors || 1,
    killCooldownSec: room.killCooldownSec != null ? room.killCooldownSec : 30,
    startCooldownSec: room.startCooldownSec != null ? room.startCooldownSec : 60,
    meetingSec: room.meetingSec || 120,
    missionsPerPlayer: room.missionsPerPlayer || 5,
    mapImageUrl: room.mapImageUrl || "",
    alarmPoint: {
      mapX: (room.alarmPoint && room.alarmPoint.mapX) != null ? room.alarmPoint.mapX : null,
      mapY: (room.alarmPoint && room.alarmPoint.mapY) != null ? room.alarmPoint.mapY : null,
      token: (room.alarmPoint && room.alarmPoint.token) || null,
    },
    alarmCooldownSec: room.alarmCooldownSec != null ? room.alarmCooldownSec : 60,
    missions: (room.missions || []).map((m) => ({
      id: m.id,
      name: m.name || "",
      zone: m.zone || "",
      desc: m.desc || "",
      type: m.type || "GENERIC",
      config: { ...(m.config || {}) },
      spots: (m.spots || []).map((s) => ({
        id: s.id, name: s.name || "", mapX: s.mapX, mapY: s.mapY, token: s.token || null,
      })),
    })),
    sabotages: (room.sabotageDefs || []).map((s) => ({
      id: s.id,
      name: s.name || "",
      mode: s.mode || "INDEPENDIENTE",
      durationSec: s.durationSec || 240,
      cooldownSec: s.cooldownSec != null ? s.cooldownSec : 240,
      windowSec: s.windowSec || 10,
      enabled: s.enabled !== false,
      points: (s.points || []).map((p) => ({
        id: p.id,
        name: p.name || "",
        mapX: p.mapX,
        mapY: p.mapY,
        token: p.token || null,
      })),
    })),
  };
}

// Los campos que manda el servidor (tokens, url del mapa) se readoptan por id
// en cada llegada: asi vincular un QR se refleja sin perder lo ya escrito.
function mergeServerFacts(draft, room) {
  const srvMissions = new Map((room.missions || []).map((m) => [m.id, m]));
  for (const m of draft.missions) {
    const srv = srvMissions.get(m.id);
    if (!srv) continue;
    const srvSpots = new Map((srv.spots || []).map((s) => [s.id, s]));
    for (const s of m.spots || []) {
      const ss = srvSpots.get(s.id);
      if (ss) s.token = ss.token || null;
    }
  }
  const srvSabs = new Map((room.sabotageDefs || []).map((s) => [s.id, s]));
  for (const s of draft.sabotages) {
    const srv = srvSabs.get(s.id);
    if (!srv) continue;
    const srvPoints = new Map((srv.points || []).map((p) => [p.id, p]));
    for (const p of s.points) {
      const sp = srvPoints.get(p.id);
      if (sp) p.token = sp.token || null;
    }
  }
  if (room.alarmPoint) {
    draft.alarmPoint = draft.alarmPoint || {};
    draft.alarmPoint.token = room.alarmPoint.token || null;
  }
  // El mapa NO se readopta del servidor si el borrador ya tiene uno: al subir
  // una imagen se repinta al instante con un `room` que todavia es el de antes,
  // y esto machacaba la URL recien subida devolviendo el placeholder.
  if (!draft.mapImageUrl && room.mapImageUrl) draft.mapImageUrl = room.mapImageUrl;
  return draft;
}

export function viewModel(ctx, room) {
  const ui = ensureAdminUI(ctx);
  if (!ui.draft) ui.draft = fromRoom(room);
  else mergeServerFacts(ui.draft, room);
  return ui.draft;
}

export function setDraft(ctx, draft) {
  ensureAdminUI(ctx).draft = draft;
}

export function newId() {
  try {
    return crypto.randomUUID();
  } catch (e) {
    // Sin crypto.randomUUID (contexto inseguro): uuid v4 a mano. El servidor
    // solo acepta ids con forma de uuid, asi que la forma importa.
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
}

export function newMission() {
  return {
    id: newId(),
    name: "",
    zone: "",
    desc: "",
    type: "GENERIC",
    config: {},
    spots: [newSpot()],
  };
}

export function newSpot() {
  return { id: newId(), name: "", mapX: null, mapY: null, token: null };
}

export function newSabotage() {
  return {
    id: newId(),
    name: "",
    mode: "INDEPENDIENTE",
    durationSec: 240,
    cooldownSec: 240,
    windowSec: 10,
    enabled: true,
    points: [newPoint(), newPoint()],
  };
}

export function newPoint() {
  return { id: newId(), name: "", mapX: null, mapY: null, token: null };
}

// Todos los puntos ubicables de la partida, para pintarlos de referencia en el
// selector de mapa y para detectar codigos repetidos antes de ir al servidor.
export function allPoints(draft) {
  const out = [];
  for (const m of draft.missions) {
    for (const s of m.spots || []) {
      out.push({
        kind: "MISSION_SPOT",
        id: s.id,
        name: (m.name || "Misión") + (s.name ? " · " + s.name : ""),
        mapX: s.mapX,
        mapY: s.mapY,
        token: s.token,
      });
    }
  }
  for (const s of draft.sabotages) {
    for (const p of s.points) {
      out.push({
        kind: "SABOTAGE_POINT",
        id: p.id,
        name: `${s.name || "Sabotaje"} · ${p.name || "punto"}`,
        mapX: p.mapX,
        mapY: p.mapY,
        token: p.token,
      });
    }
  }
  if (draft.alarmPoint && (draft.alarmPoint.mapX != null || draft.alarmPoint.token)) {
    out.push({
      kind: "ALARM",
      id: "alarm",
      name: "Botón de alarma",
      mapX: draft.alarmPoint.mapX,
      mapY: draft.alarmPoint.mapY,
      token: draft.alarmPoint.token,
    });
  }
  return out;
}

// Lo que impide empezar la partida. Se enseña, no se esconde.
export function blockers(draft, room) {
  const out = [];
  const sinNombre = draft.missions.filter((m) => !m.name.trim()).length;
  if (draft.missions.length === 0) out.push("No hay ninguna misión.");
  if (sinNombre) out.push(`${sinNombre} misión(es) sin nombre.`);

  const sinQr = draft.missions.filter(
    (m) =>
      (m.config.requireStart || m.config.requireEnd) &&
      !(m.spots || []).some((s) => s.token)
  );
  if (sinQr.length)
    out.push(`${sinQr.length} misión(es) piden escaneo y no tienen ninguna ubicación con QR.`);

  for (const s of draft.sabotages.filter((x) => x.enabled)) {
    const conQr = s.points.filter((p) => p.token).length;
    if (conQr === 0) out.push(`El sabotaje "${s.name || "sin nombre"}" no tiene ningún QR.`);
    else if (s.mode === "SIMULTANEO" && conQr < 2)
      out.push(`"${s.name}" es simultáneo y necesita al menos 2 puntos con QR.`);
  }

  const jugadores = (room.players || []).length;
  if (jugadores >= 2 && draft.numImpostors >= jugadores)
    out.push("Hay tantos impostores como jugadores.");
  return out;
}
