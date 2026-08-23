// Panel de anfitrión: asistente paso a paso para la configuración inicial y
// vista de acordeones para repasar antes de empezar. Las dos presentaciones
// comparten EXACTAMENTE el mismo contenido; solo cambia el envoltorio.
import { missionLoader } from "../../missions/loader.js";
import { scanToken, scanErrorMessage } from "../../scan.js";
import { openMapPicker } from "./map-picker.js";
import {
  renderMissionCard,
  collectMissionCard,
  escapeHtml,
  typeMeta,
  availableTypes,
} from "./mission-card.js";
import {
  ensureAdminUI,
  persistAdminUI,
  viewModel,
  setDraft,
  newMission,
  newSabotage,
  newPoint,
  newSpot,
  allPoints,
  blockers,
} from "./draft.js";

const toast = (m, ms) => window.AU && window.AU.toast(m, ms);

// ---------------------------------------------------------------- secciones

const SECTIONS = [
  {
    id: "basics",
    icon: "🎮",
    title: "Partida",
    summary: (d) =>
      `${d.scanMode} · ${d.timeLimitSec ? d.timeLimitSec + "s de límite" : "sin límite"}`,
    body: (d) => `
      <div class="field">
        <label>Modo de escaneo</label>
        <select id="cfg-scan-mode">
          <option value="QR" ${d.scanMode !== "NFC" ? "selected" : ""}>QR (cámara)</option>
          <option value="NFC" ${d.scanMode === "NFC" ? "selected" : ""}>NFC (etiquetas)</option>
        </select>
        <p class="tiny">El QR funciona en iPhone y Android. El NFC solo en Chrome
        para Android: si hay iPhones, esos jugadores no podrán escanear.</p>
      </div>
      <div class="field">
        <label>Tiempo límite en segundos (0 = sin límite)</label>
        <input id="cfg-timeLimit" type="number" min="0" value="${d.timeLimitSec || 0}" />
      </div>
      <div class="field">
        <label>Duración de la reunión (segundos)</label>
        <input id="cfg-meeting" type="number" min="10" value="${d.meetingSec}" />
      </div>`,
  },
  {
    id: "roles",
    icon: "👿",
    title: "Impostores",
    summary: (d) =>
      `${d.numImpostors} · matar cada ${d.killCooldownSec}s · espera inicial ${d.startCooldownSec}s`,
    body: (d) => `
      <div class="field">
        <label>Número de impostores</label>
        <input id="cfg-numImpostors" type="number" min="1" value="${d.numImpostors}" />
      </div>
      <div class="field">
        <label>Enfriamiento entre eliminaciones (segundos)</label>
        <input id="cfg-killCooldown" type="number" min="0" value="${d.killCooldownSec}" />
      </div>
      <div class="field">
        <label>Espera antes de la primera eliminación (segundos)</label>
        <input id="cfg-startCooldown" type="number" min="0" value="${d.startCooldownSec}" />
      </div>`,
  },
  {
    id: "map",
    icon: "🗺️",
    title: "Mapa",
    summary: (d) => {
      const pins = allPoints(d).filter((p) => p.mapX != null).length;
      return d.mapImageUrl && !d.mapImageUrl.includes("placeholder")
        ? `Mapa propio · ${pins} punto(s) ubicado(s)`
        : "Sin mapa propio";
    },
    body: (d) => `
      <p class="tiny">Sube el plano de la casa. Es lo que usarás para ubicar cada
      misión, así que va antes que las misiones.</p>
      <div class="field">
        <label>Subir imagen (PNG, JPG o WEBP)</label>
        <input id="cfg-mapfile" type="file" accept="image/png,image/jpeg,image/webp" />
        <button type="button" class="ghost btn-sm" data-act="uploadmap">Subir mapa</button>
      </div>
      <div class="field">
        <label>…o pegar una URL</label>
        <input id="cfg-mapurl" placeholder="https://" value="${
          // Ni la imagen subida ni el mapa por defecto son "una URL pegada".
          // Si se rellenaba con el placeholder, el guardado lo leia de vuelta y
          // deshacia la subida que se acababa de hacer.
          d.mapImageUrl &&
          !d.mapImageUrl.startsWith("/uploads") &&
          !d.mapImageUrl.startsWith("/maps/")
            ? escapeHtml(d.mapImageUrl)
            : ""
        }" />
      </div>
      ${
        d.mapImageUrl && d.mapImageUrl.startsWith("/uploads")
          ? `<p class="tiny">✅ Mapa propio subido.</p>`
          : ""
      }
      <div class="map-preview">
        <div class="map-stage">
          <img src="${escapeHtml(d.mapImageUrl || "/maps/placeholder.png")}" alt="mapa" />
          ${allPoints(d)
            .filter((p) => p.mapX != null)
            .map(
              (p) =>
                `<span class="pin ${p.kind === "ALARM" ? "pin-bell" : "pin-other"}"
                   style="left:${p.mapX * 100}%;top:${p.mapY * 100}%"
                 ><i>${escapeHtml(p.name.slice(0, 16))}</i></span>`
            )
            .join("")}
        </div>
      </div>

      <div class="phys">
        <h4>🔔 Botón de alarma</h4>
        <p class="tiny">El punto físico al que hay que correr para convocar una
        reunión de urgencia. Pega su QR en la pared y márcalo en el mapa.</p>
        <p class="tiny phys-line">${
          d.alarmPoint && d.alarmPoint.token
            ? `Código: <b>${escapeHtml(d.alarmPoint.token)}</b>`
            : "Sin código vinculado."
        } · ${d.alarmPoint && d.alarmPoint.mapX != null ? "ubicado" : "sin ubicar"}</p>
        <div class="btn-row">
          <button type="button" class="ghost btn-sm" data-act="bindalarm">📷 Vincular QR</button>
          <button type="button" class="ghost btn-sm" data-act="genalarm">🎲 Generar</button>
          ${
            d.alarmPoint && d.alarmPoint.token
              ? `<button type="button" class="ghost btn-sm" data-act="showalarm">🖨 Ver QR</button>`
              : ""
          }
          <button type="button" class="ghost btn-sm" data-act="pinalarm" ${
            d.mapImageUrl ? "" : "disabled"
          }>🗺️ Ubicar</button>
        </div>
        <div class="field">
          <label>Enfriamiento del botón (segundos)</label>
          <input id="cfg-alarmCooldown" type="number" min="0" value="${
            d.alarmCooldownSec != null ? d.alarmCooldownSec : 60
          }" />
        </div>
      </div>`,
  },
  {
    id: "missions",
    icon: "🎯",
    title: "Misiones",
    summary: (d) => {
      const spots = d.missions.flatMap((m) => m.spots || []);
      const conQr = spots.filter((s) => s.token).length;
      const ubicadas = spots.filter((s) => s.mapX != null).length;
      return `${d.missions.length} misiones · ${spots.length} sitios · ${conQr} con QR · ${ubicadas} ubicados`;
    },
    body: (d) => `
      <div class="field">
        <label>Misiones por jugador</label>
        <input id="cfg-perPlayer" type="number" min="1" max="20" value="${d.missionsPerPlayer || 5}" />
        <p class="tiny">A cada uno le toca un subconjunto distinto de la lista, como en el juego original.</p>
      </div>
      <p class="tiny">Cada misión lleva encima su sitio y su código QR. Toca una
      para desplegarla.</p>
      <div id="mission-list">
        ${d.missions
          .map((m, i) => renderMissionCard(m, i, !!d.mapImageUrl))
          .join("")}
      </div>
      <button type="button" class="ghost" data-act="addmission">+ Añadir misión</button>`,
  },
  {
    id: "sabotage",
    icon: "💥",
    title: "Sabotajes",
    summary: (d) => {
      const on = d.sabotages.filter((s) => s.enabled);
      if (!on.length) return "Ninguno activo";
      const pts = on.reduce((n, s) => n + s.points.filter((p) => p.token).length, 0);
      return `${on.length} activo(s) · ${pts} punto(s) con QR`;
    },
    body: (d) => `
      <p class="tiny">Un sabotaje son varios puntos físicos con su QR. Si no se
      resuelve a tiempo, ganan los impostores.</p>
      <div id="sab-list">${d.sabotages.map(renderSabotageCard).join("")}</div>
      <button type="button" class="ghost" data-act="addsab">+ Añadir sabotaje</button>`,
  },
];

function renderSabotageCard(s, i) {
  const conQr = s.points.filter((p) => p.token).length;
  return `
  <details class="mcard" data-sab="${s.id}" data-i="${i}">
    <summary class="mcard-head">
      <span class="mcard-icon">${s.enabled ? "💥" : "💤"}</span>
      <span class="mcard-title">${escapeHtml(s.name || "Sabotaje sin nombre")}</span>
      <span class="chips">
        <span class="chip ${conQr ? "chip-ok" : "chip-warn"}">${conQr}/${s.points.length} QR</span>
      </span>
    </summary>
    <div class="mcard-body">
      <label class="check">
        <input type="checkbox" class="s-enabled" ${s.enabled ? "checked" : ""} /> Activo
      </label>
      <div class="field">
        <label>Nombre</label>
        <input class="s-name" value="${escapeHtml(s.name)}" placeholder="Reactor crítico" />
      </div>
      <div class="field">
        <label>Cómo se resuelve</label>
        <select class="s-mode">
          <option value="INDEPENDIENTE" ${s.mode !== "SIMULTANEO" ? "selected" : ""}>
            Por separado — hay que hacer todos los puntos
          </option>
          <option value="SIMULTANEO" ${s.mode === "SIMULTANEO" ? "selected" : ""}>
            A la vez — personas distintas dentro de la ventana
          </option>
        </select>
      </div>
      <div class="field">
        <label>Duración antes de perder (segundos)</label>
        <input class="s-duration" type="number" min="30" value="${s.durationSec}" />
      </div>
      <div class="field">
        <label>Enfriamiento tras usarlo (segundos)</label>
        <input class="s-cooldown" type="number" min="0" value="${s.cooldownSec}" />
      </div>
      <div class="field s-window-field" ${s.mode === "SIMULTANEO" ? "" : 'style="display:none"'}>
        <label>Ventana para el modo simultáneo (segundos)</label>
        <input class="s-window" type="number" min="2" max="120" value="${s.windowSec}" />
      </div>

      <h4>Puntos</h4>
      ${s.points
        .map(
          (p) => `
        <div class="spoint" data-point="${p.id}">
          <input class="p-name" value="${escapeHtml(p.name)}" placeholder="Nombre del punto" />
          <p class="tiny">${p.token ? `Código: <b>${escapeHtml(p.token)}</b>` : "Sin código"} ·
            ${p.mapX != null ? "ubicado" : "sin ubicar"}</p>
          <div class="btn-row">
            <button type="button" class="ghost btn-sm" data-act="bindp" data-id="${p.id}">📷 Vincular QR</button>
            <button type="button" class="ghost btn-sm" data-act="genp" data-id="${p.id}">🎲 Generar</button>
            <button type="button" class="ghost btn-sm" data-act="pinp" data-id="${p.id}">🗺️ Ubicar</button>
            <button type="button" class="ghost btn-sm" data-act="delpoint" data-id="${p.id}">🗑</button>
          </div>
        </div>`
        )
        .join("")}
      <button type="button" class="ghost btn-sm" data-act="addpoint" data-id="${s.id}">+ Añadir punto</button>
      <button type="button" class="danger btn-sm mcard-del" data-act="delsab" data-id="${s.id}">
        🗑 Eliminar este sabotaje
      </button>
    </div>
  </details>`;
}

// ------------------------------------------------------------------ pintado

export function renderAdmin(ctx, room) {
  const ui = ensureAdminUI(ctx);
  const d = viewModel(ctx, room);
  const inner = ui.mode === "wizard" ? wizardShell(ui, d) : accordionShell(ui, d, room);
  return `<div class="card admin-panel" id="admin-panel">${inner}</div>`;
}

function wizardShell(ui, d) {
  const step = Math.max(0, Math.min(ui.step, SECTIONS.length - 1));
  const s = SECTIONS[step];
  return `
    <div class="wiz">
      <div class="wiz-head">
        <span class="tiny">Paso ${step + 1} de ${SECTIONS.length}</span>
        <div class="wiz-dots">
          ${SECTIONS.map(
            (x, i) =>
              `<span class="wiz-dot${i === step ? " on" : ""}${i < step ? " done" : ""}"></span>`
          ).join("")}
        </div>
      </div>
      <h3>${s.icon} ${s.title}</h3>
      <div class="wiz-body">${s.body(d)}</div>
      <div class="btn-row wiz-foot">
        ${step > 0 ? `<button type="button" class="ghost btn-sm" data-act="prev">← Atrás</button>` : ""}
        ${
          step < SECTIONS.length - 1
            ? `<button type="button" class="good btn-sm" data-act="next">Siguiente →</button>`
            : `<button type="button" class="good btn-sm" data-act="finish">Ver resumen →</button>`
        }
      </div>
      <div class="btn-row">
        <button type="button" class="warn btn-sm" data-act="save">💾 Guardar</button>
        <button type="button" class="ghost btn-sm" data-act="review">Ver todo</button>
      </div>
      <p class="tiny">Pasar de paso guarda solo. Usa 💾 si te vas a quedar aquí un rato.</p>
    </div>`;
}

function accordionShell(ui, d, room) {
  const problemas = blockers(d, room);
  return `
    <h3>⚙️ Panel de anfitrión</h3>
    <div class="acc">
      ${SECTIONS.map(
        (s) => `
        <details class="acc-item" data-section="${s.id}" ${ui.open[s.id] ? "open" : ""}>
          <summary>
            <span class="mcard-icon">${s.icon}</span>
            <span class="mcard-title">${s.title}</span>
            <span class="acc-line">${escapeHtml(s.summary(d))}</span>
          </summary>
          <div class="acc-body">${s.body(d)}</div>
        </details>`
      ).join("")}
    </div>

    <div class="card sub-card">
      <h4>💾 Copia de seguridad</h4>
      <p class="tiny">Descarga la configuración para reutilizarla otro día.</p>
      <div class="btn-row">
        <button type="button" class="ghost btn-sm" data-act="export">📤 Descargar configuración</button>
      </div>
      <hr class="sep" />
      <p class="tiny">Cargar una configuración guardada.</p>
      <input id="cfg-import" type="file" accept=".json,application/json" />
      <div class="btn-row">
        <button type="button" class="ghost btn-sm" data-act="import">📥 Importar configuración</button>
      </div>
    </div>

    ${
      problemas.length
        ? `<div class="blockers"><b>Falta por resolver:</b><ul>${problemas
            .map((b) => `<li>${escapeHtml(b)}</li>`)
            .join("")}</ul></div>`
        : ""
    }

    <div class="btn-stack">
      <button type="button" class="warn" data-act="save">Guardar configuración</button>
      <button type="button" class="good" data-act="start" ${problemas.length ? "disabled" : ""}>
        ▶ Comenzar partida
      </button>
      <button type="button" class="ghost btn-sm" data-act="wizard">↩ Repetir el asistente</button>
      <details class="danger-zone">
        <summary class="tiny">Opciones peligrosas</summary>
        <button type="button" class="danger" data-act="reset">♻️ Reiniciar la sala entera</button>
      </details>
    </div>`;
}

// ------------------------------------------------------------------ montaje

export function mountAdmin(ctx, room) {
  const panel = document.getElementById("admin-panel");
  if (!panel) return;
  const ui = ensureAdminUI(ctx);

  // Un único listener delegado: las tarjetas nuevas no necesitan cablearse.
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn || !panel.contains(btn)) return;
    e.preventDefault();
    handleAction(ctx, room, btn.dataset.act, btn.dataset.id);
  });

  // Cambiar de tipo repinta solo la config de esa tarjeta.
  panel.addEventListener("change", (e) => {
    if (e.target.classList.contains("m-type")) {
      snapshot(ctx);
      // La descripcion por defecto del tipo nuevo, si la de antes estaba vacia
      // o era la de otro tipo (o sea, el anfitrion no la habia tocado).
      const fila = e.target.closest(".mcard");
      const m = ui.draft.missions.find((x) => x.id === (fila && fila.dataset.id));
      if (m) {
        const anteriores = new Set(availableTypes().map((t) => typeMeta(t).desc).filter(Boolean));
        const puesta = String(m.desc || "").trim();
        if (!puesta || anteriores.has(puesta)) {
          m.desc = typeMeta(m.type).desc || m.desc;
        }
      }
      rerender(ctx, room);
    }
    if (e.target.classList.contains("s-mode")) {
      snapshot(ctx);
      rerender(ctx, room);
    }
  });

  // Recordar qué secciones quedan abiertas.
  panel.querySelectorAll(".acc-item").forEach((el) => {
    el.addEventListener("toggle", () => {
      ui.open[el.dataset.section] = el.open;
      persistAdminUI(ctx);
    });
  });
}

// Vuelca el DOM al borrador. Se llama ANTES de cualquier repintado y antes de
// que el panel desaparezca: es lo que impide perder lo que se está escribiendo.
export function snapshot(ctx) {
  const ui = ctx.admin;
  if (!ui || !ui.draft) return;
  const d = ui.draft;
  const panel = document.getElementById("admin-panel");
  if (!panel) return;

  const val = (id) => document.getElementById(id)?.value;
  const num = (id, def) => {
    const v = val(id);
    return v === undefined || v === "" ? def : Number(v);
  };

  if (val("cfg-scan-mode") !== undefined) d.scanMode = val("cfg-scan-mode") === "NFC" ? "NFC" : "QR";
  d.timeLimitSec = num("cfg-timeLimit", d.timeLimitSec);
  d.meetingSec = num("cfg-meeting", d.meetingSec);
  d.numImpostors = num("cfg-numImpostors", d.numImpostors);
  d.killCooldownSec = num("cfg-killCooldown", d.killCooldownSec);
  d.startCooldownSec = num("cfg-startCooldown", d.startCooldownSec);
  d.alarmCooldownSec = num("cfg-alarmCooldown", d.alarmCooldownSec);
  d.missionsPerPlayer = num("cfg-perPlayer", d.missionsPerPlayer);
  const url = val("cfg-mapurl");
  if (url) d.mapImageUrl = url.trim();

  panel.querySelectorAll(".mcard[data-id]").forEach((row) => {
    const got = collectMissionCard(row);
    const m = d.missions.find((x) => x.id === got.id);
    if (!m) return;
    m.name = got.name;
    m.zone = got.zone;
    m.desc = got.desc;
    m.type = got.type;
    m.config = got.config;
    // De las ubicaciones el DOM solo tiene el nombre; las coordenadas y el
    // código los guarda el borrador, así que se mezclan por id.
    for (const gs of got.spots || []) {
      const s = (m.spots || []).find((x) => x.id === gs.id);
      if (s) s.name = gs.name;
    }
  });

  panel.querySelectorAll(".mcard[data-sab]").forEach((row) => {
    const s = d.sabotages.find((x) => x.id === row.dataset.sab);
    if (!s) return;
    s.enabled = !!row.querySelector(".s-enabled")?.checked;
    s.name = row.querySelector(".s-name")?.value || "";
    s.mode = row.querySelector(".s-mode")?.value === "SIMULTANEO" ? "SIMULTANEO" : "INDEPENDIENTE";
    s.durationSec = Number(row.querySelector(".s-duration")?.value) || s.durationSec;
    s.cooldownSec = Number(row.querySelector(".s-cooldown")?.value ?? s.cooldownSec);
    s.windowSec = Number(row.querySelector(".s-window")?.value) || s.windowSec;
    row.querySelectorAll(".spoint").forEach((pe) => {
      const p = s.points.find((x) => x.id === pe.dataset.point);
      if (p) p.name = pe.querySelector(".p-name")?.value || "";
    });
  });
}

// Repinta solo el panel, sin pasar por render(): así no se pierde el scroll ni
// se reinicia nada del resto de la pantalla.
function rerender(ctx, room) {
  const panel = document.getElementById("admin-panel");
  if (!panel) return;
  // `ctx.room` es siempre el estado mas reciente; el `room` que se capturo al
  // montar puede tener minutos de antiguedad.
  const actual = ctx.room || room;
  const tmp = document.createElement("div");
  tmp.innerHTML = renderAdmin(ctx, actual);
  panel.replaceWith(tmp.firstElementChild);
  mountAdmin(ctx, actual);
}

function payload(ctx, d) {
  return {
    code: ctx.code,
    adminToken: ctx.adminToken,
    scanMode: d.scanMode,
    timeLimitSec: d.timeLimitSec || 0,
    meetingSec: d.meetingSec,
    numImpostors: d.numImpostors,
    missionsPerPlayer: d.missionsPerPlayer,
    killCooldownSec: d.killCooldownSec,
    startCooldownSec: d.startCooldownSec,
    mapImageUrl: d.mapImageUrl || undefined,
    alarmPoint: { mapX: (d.alarmPoint && d.alarmPoint.mapX), mapY: (d.alarmPoint && d.alarmPoint.mapY) },
    alarmCooldownSec: d.alarmCooldownSec,
    missions: d.missions.map((m) => ({
      id: m.id,
      name: m.name,
      zone: m.zone,
      desc: m.desc,
      type: m.type,
      config: m.config,
      // Las ubicaciones DEBEN viajar: sin ellas el servidor las regenera con
      // ids nuevos en cada guardado y el QR se queda sin nada a lo que atarse.
      spots: (m.spots || []).map((s) => ({
        id: s.id,
        name: s.name,
        mapX: s.mapX,
        mapY: s.mapY,
      })),
    })),
    sabotages: d.sabotages.map((s) => ({
      id: s.id,
      name: s.name,
      mode: s.mode,
      durationSec: s.durationSec,
      cooldownSec: s.cooldownSec,
      windowSec: s.windowSec,
      enabled: s.enabled,
      points: s.points.map((p) => ({ id: p.id, name: p.name, mapX: p.mapX, mapY: p.mapY })),
    })),
  };
}

function save(ctx, d) {
  return new Promise((resolve) => {
    ctx.socket.emit("admin:configure", payload(ctx, d), (ack) => {
      if (ack && ack.error) toast(ack.error, 3500);
      resolve(ack);
    });
  });
}

async function handleAction(ctx, room, act, id) {
  const ui = ensureAdminUI(ctx);
  snapshot(ctx);
  const d = ui.draft;

  switch (act) {
    case "next":
      ui.step = Math.min(ui.step + 1, SECTIONS.length - 1);
      persistAdminUI(ctx);
      await save(ctx, d);
      return rerender(ctx, room);
    case "prev":
      ui.step = Math.max(0, ui.step - 1);
      persistAdminUI(ctx);
      return rerender(ctx, room);
    case "finish":
      ui.setupDone = true;
      ui.mode = "review";
      persistAdminUI(ctx);
      await save(ctx, d);
      return rerender(ctx, room);
    case "review":
      ui.mode = "review";
      persistAdminUI(ctx);
      return rerender(ctx, room);
    case "wizard":
      ui.mode = "wizard";
      ui.step = 0;
      persistAdminUI(ctx);
      return rerender(ctx, room);

    case "addmission":
      d.missions.push(newMission());
      return rerender(ctx, room);
    case "delmission":
      if (!confirm("¿Eliminar esta misión?")) return;
      d.missions = d.missions.filter((m) => m.id !== id);
      await save(ctx, d);
      return rerender(ctx, room);

    case "addsab":
      d.sabotages.push(newSabotage());
      return rerender(ctx, room);
    case "delsab":
      if (!confirm("¿Eliminar este sabotaje?")) return;
      d.sabotages = d.sabotages.filter((s) => s.id !== id);
      await save(ctx, d);
      return rerender(ctx, room);
    case "addpoint": {
      const s = d.sabotages.find((x) => x.id === id);
      if (s) s.points.push(newPoint());
      return rerender(ctx, room);
    }
    case "delpoint":
      for (const s of d.sabotages) s.points = s.points.filter((p) => p.id !== id);
      await save(ctx, d);
      return rerender(ctx, room);

    case "bindp":
      return bindCode(ctx, room, d, id, "SABOTAGE_POINT");
    case "genp":
      return genCode(ctx, room, d, id, "SABOTAGE_POINT");
    case "bindspot":
      return bindCode(ctx, room, d, id, "MISSION_SPOT");
    case "genspot":
      return genCode(ctx, room, d, id, "MISSION_SPOT");
    case "showspot":
      return showQr(d, id);
    case "pinspot":
      return pinTarget(ctx, room, d, id, "MISSION_SPOT");
    case "addspot": {
      const m = d.missions.find((x) => x.id === id);
      if (m) (m.spots = m.spots || []).push(newSpot());
      return rerender(ctx, room);
    }
    case "delspot": {
      for (const m of d.missions) {
        if ((m.spots || []).length <= 1) continue; // siempre queda una
        m.spots = m.spots.filter((s) => s.id !== id);
      }
      await save(ctx, d);
      return rerender(ctx, room);
    }

    case "pinp":
      return pinTarget(ctx, room, d, id, "SABOTAGE_POINT");

    case "bindalarm":
      return bindCode(ctx, room, d, "alarm", "ALARM");
    case "genalarm":
      return genCode(ctx, room, d, "alarm", "ALARM");
    case "showalarm":
      return showQr(d, "alarm");
    case "pinalarm":
      return pinTarget(ctx, room, d, "alarm", "ALARM");

    case "uploadmap":
      return uploadMap(ctx, room, d);
    case "export":
      return exportConfig(ctx, d);
    case "import":
      return importConfig(ctx, room);

    case "save":
      await save(ctx, d);
      toast("Configuración guardada");
      return rerender(ctx, room);
    case "start": {
      await save(ctx, d);
      ctx.socket.emit("admin:start", { code: ctx.code, adminToken: ctx.adminToken }, (a) => {
        if (a && a.error) toast(a.error, 4000);
      });
      return;
    }
    case "reset":
      if (!confirm("¿Reiniciar la sala entera? Se borra todo y todos deben volver a entrar."))
        return;
      ctx.socket.emit("admin:reset", { code: ctx.code, adminToken: ctx.adminToken });
      return;
  }
}

async function bindCode(ctx, room, d, refId, kind) {
  // El servidor necesita conocer la misión/punto antes de poder vincularle nada.
  await save(ctx, d);
  let token;
  try {
    token = await scanToken(ctx, {
      title: "Código de este punto",
      hint: "Escanea el código que vas a pegar en ese sitio.",
    });
  } catch (e) {
    const msg = scanErrorMessage(e);
    if (msg) toast(msg);
    return;
  }
  // Aviso local antes de ir al servidor: aquí sí sabemos de quién es.
  const dueño = allPoints(d).find((p) => p.token === token && p.id !== refId);
  if (dueño) return toast(`Ese código ya está en "${dueño.name}".`, 4000);

  ctx.socket.emit(
    "admin:bindPoint",
    { code: ctx.code, adminToken: ctx.adminToken, kind, refId, token },
    (res) => {
      if (res && res.error) toast(res.error, 4000);
      else toast("Código vinculado.");
      rerender(ctx, room);
    }
  );
}

async function genCode(ctx, room, d, refId, kind) {
  await save(ctx, d);
  ctx.socket.emit(
    "admin:newPointToken",
    { code: ctx.code, adminToken: ctx.adminToken, kind, refId },
    (res) => {
      if (res && res.error) toast(res.error, 4000);
      else toast("Código generado. Pulsa «Ver QR» para imprimirlo.");
      rerender(ctx, room);
    }
  );
}

async function pinTarget(ctx, room, d, refId, kind) {
  const puntos = allPoints(d);
  const self = puntos.find((p) => p.id === refId);
  const res = await openMapPicker({
    title: self ? `Ubicar «${self.name}»` : "Ubicar en el mapa",
    mapUrl: d.mapImageUrl,
    current: self && self.mapX != null ? { mapX: self.mapX, mapY: self.mapY } : null,
    others: puntos.filter((p) => p.id !== refId && p.mapX != null),
  });
  if (res === undefined) return; // cancelado

  if (kind === "ALARM") {
    d.alarmPoint = d.alarmPoint || {};
    d.alarmPoint.mapX = res === null ? null : res.mapX;
    d.alarmPoint.mapY = res === null ? null : res.mapY;
  } else if (kind === "MISSION_SPOT") {
    for (const m of d.missions) {
      const s = (m.spots || []).find((x) => x.id === refId);
      if (!s) continue;
      s.mapX = res === null ? null : res.mapX;
      s.mapY = res === null ? null : res.mapY;
    }
  } else {
    for (const s of d.sabotages) {
      const p = s.points.find((x) => x.id === refId);
      if (!p) continue;
      p.mapX = res === null ? null : res.mapX;
      p.mapY = res === null ? null : res.mapY;
    }
  }
  await save(ctx, d);
  rerender(ctx, room);
}

function showQr(d, refId) {
  const p = allPoints(d).find((x) => x.id === refId);
  if (!p || !p.token) return;
  let modal = document.getElementById("pointqr-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "pointqr-modal";
    modal.className = "modal hidden";
    modal.innerHTML = `
      <div class="card">
        <button class="modal-x" id="pq-close">&times;</button>
        <h3 id="pq-title"></h3>
        <div id="pq-qr" class="qr-box"></div>
        <p class="tiny center" id="pq-token"></p>
        <p class="tiny center">Imprímelo y pégalo en su sitio.</p>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector("#pq-close").onclick = () => modal.classList.add("hidden");
    modal.onclick = (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    };
  }
  modal.querySelector("#pq-title").textContent = p.name;
  modal.querySelector("#pq-token").textContent = p.token;
  const holder = modal.querySelector("#pq-qr");
  holder.innerHTML = "";
  if (window.QRCode) {
    new window.QRCode(holder, {
      text: p.token,
      width: 240,
      height: 240,
      colorDark: "#000",
      colorLight: "#fff",
      correctLevel: window.QRCode.CorrectLevel.H,
    });
  }
  modal.classList.remove("hidden");
}

function uploadMap(ctx, room, d) {
  const f = document.getElementById("cfg-mapfile")?.files?.[0];
  if (!f) return toast("Elige una imagen primero.");
  const fd = new FormData();
  fd.append("map", f);
  fetch(`/api/upload?code=${ctx.code}&adminToken=${ctx.adminToken}`, { method: "POST", body: fd })
    .then((r) => r.json())
    .then(async (res) => {
      if (res.error) return toast(res.error, 4000);
      d.mapImageUrl = res.mapImageUrl;
      // Se guarda ya: si no, la URL del mapa solo vive en el borrador y un
      // repintado desde el servidor podria devolver el mapa anterior.
      await save(ctx, d);
      toast("Mapa subido ✅");
      rerender(ctx, room);
    })
    .catch(() => toast("No se ha podido subir el mapa."));
}

// ------------------------------------------------------- exportar / importar

function exportConfig(ctx, d) {
  // Los códigos viajan dentro: al importar se pregunta si se conservan.
  const config = {
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: {
      scanMode: d.scanMode,
      timeLimitSec: d.timeLimitSec,
      meetingSec: d.meetingSec,
      numImpostors: d.numImpostors,
      killCooldownSec: d.killCooldownSec,
      startCooldownSec: d.startCooldownSec,
    },
    missions: d.missions,
    sabotages: d.sabotages,
    alarmPoint: d.alarmPoint,
  };
  const json = JSON.stringify(config, null, 2);

  // Nada de adivinar qué sabe hacer el navegador. Antes se intentaba compartir
  // y, si fallaba, el `.catch` se lo tragaba en silencio: parecía que el botón
  // no hacía nada. Ahora se ofrecen las tres vías y el texto siempre está ahí
  // para copiarlo a mano, que funciona en cualquier móvil.
  let modal = document.getElementById("export-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "export-modal";
    modal.className = "modal hidden";
    modal.innerHTML = `
      <div class="card">
        <button class="modal-x" id="exp-close">&times;</button>
        <h3>Configuración</h3>
        <p class="tiny">Guárdala donde quieras. Para volver a usarla, impórtala.</p>
        <textarea id="exp-json" readonly rows="8"></textarea>
        <div class="btn-row">
          <button type="button" class="good btn-sm" id="exp-copy">📋 Copiar</button>
          <button type="button" class="ghost btn-sm" id="exp-dl">⬇️ Descargar</button>
          <button type="button" class="ghost btn-sm" id="exp-share">📤 Compartir</button>
        </div>
        <p class="tiny center" id="exp-msg"></p>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector("#exp-close").onclick = () => modal.classList.add("hidden");
    modal.onclick = (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    };
  }

  const ta = modal.querySelector("#exp-json");
  const msg = modal.querySelector("#exp-msg");
  ta.value = json;
  msg.textContent = "";

  modal.querySelector("#exp-copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(json);
      msg.textContent = "Copiado al portapapeles ✅";
    } catch (e) {
      // Sin permiso de portapapeles: se selecciona para copiar a mano.
      ta.focus();
      ta.select();
      msg.textContent = "Selecciona y copia con el teclado.";
    }
  };

  modal.querySelector("#exp-dl").onclick = () => {
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "amongus-config.json";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 2000);
      msg.textContent = "Si no aparece nada, usa Copiar o Compartir.";
    } catch (e) {
      msg.textContent = "Este navegador no deja descargar. Usa Copiar.";
    }
  };

  const shareBtn = modal.querySelector("#exp-share");
  shareBtn.onclick = async () => {
    try {
      const file = new File([json], "amongus-config.json", { type: "application/json" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "Configuración" });
        msg.textContent = "Compartido ✅";
        return;
      }
      await navigator.share({ title: "Configuración", text: json });
      msg.textContent = "Compartido ✅";
    } catch (e) {
      msg.textContent = "No se ha podido compartir. Usa Copiar.";
    }
  };
  shareBtn.style.display = navigator.share ? "" : "none";

  modal.classList.remove("hidden");
}

function importConfig(ctx, room) {
  const f = document.getElementById("cfg-import")?.files?.[0];
  if (!f) return toast("Elige un archivo JSON primero.");
  const reader = new FileReader();
  reader.onload = async () => {
    let cfg;
    try {
      cfg = JSON.parse(reader.result);
    } catch (e) {
      return toast("Ese archivo no es un JSON válido.");
    }
    const conCodigo = [
      ...(cfg.missions || []).filter((m) => m.token),
      ...(cfg.sabotages || []).flatMap((s) => (s.points || []).filter((p) => p.token)),
    ].length;

    let mantener = false;
    if (conCodigo > 0) {
      mantener = confirm(
        `Esta configuración trae ${conCodigo} código(s) QR ya vinculados.\n\n` +
          "Aceptar = mantenerlos (mismo sitio, mismos QR pegados).\n" +
          "Cancelar = reiniciarlos y volver a escanearlos."
      );
    }

    const ui = ensureAdminUI(ctx);
    const s = cfg.settings || cfg;
    setDraft(ctx, {
      timeLimitSec: s.timeLimitSec || 0,
      scanMode: s.scanMode === "NFC" ? "NFC" : "QR",
      numImpostors: s.numImpostors || 1,
      killCooldownSec: s.killCooldownSec != null ? s.killCooldownSec : 30,
      startCooldownSec: s.startCooldownSec != null ? s.startCooldownSec : 60,
      meetingSec: s.meetingSec || 120,
      mapImageUrl: room.mapImageUrl || "",
      missions: (cfg.missions || []).map((m) => ({
        id: m.id,
        name: m.name || "",
        zone: m.zone || "",
        desc: m.desc || "",
        type: m.type || "GENERIC",
        config: { ...(m.config || {}) },
        token: mantener ? m.token || null : null,
      })),
      sabotages: (cfg.sabotages || []).map((sb) => ({
        ...sb,
        points: (sb.points || []).map((p) => ({
          ...p,
          token: mantener ? p.token || null : null,
        })),
      })),
    });

    ui.setupDone = true;
    ui.mode = "review";
    persistAdminUI(ctx);

    const d = ui.draft;
    await save(ctx, d);

    // Revincular los códigos uno a uno, ya con las misiones creadas.
    if (mantener) {
      for (const p of allPoints(d)) {
        if (!p.token) continue;
        await new Promise((r) =>
          ctx.socket.emit(
            "admin:bindPoint",
            { code: ctx.code, adminToken: ctx.adminToken, kind: p.kind, refId: p.id, token: p.token },
            r
          )
        );
      }
    }
    toast(mantener ? "Configuración importada con sus QR." : "Configuración importada.");
    rerender(ctx, room);
  };
  reader.readAsText(f);
}
