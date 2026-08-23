import { missionLoader } from './loader.js';

let cachedMissions = [];

export async function loadMissions() {
  if (!missionLoader.loaded) {
    await missionLoader.loadAllMissions();
  }
  return missionLoader;
}

export function renderMissionBoxes(missions) {
  cachedMissions = [];
  return missions
    .map((m, i) => {
      const mission = missionLoader.createMission(m.type || "GENERIC", { ...m });
      cachedMissions.push(mission);
      const statusClass = mission.status === "DONE" ? "done" : "pending";
      return `<div class="mission ${statusClass}" data-mission-id="${mission.id}" data-mission-index="${i}">
        <div class="meta">Misión ${i + 1} / ${missions.length}</div>
        <div class="title">${mission.escapeHtml(mission.name)}</div>
      </div>`;
    })
    .join("");
}

export function getInteractiveScreens() {
  return cachedMissions
    .map(m => m.interactiveScreen ? m.interactiveScreen() : '')
    .filter(html => html)
    .join('');
}

export function renderMissionModals() {
  return cachedMissions
    .map((mission) => {
      const cfg = mission.config || {};
      // El escaneo depende SOLO de las casillas de la misión. Antes se miraba
      // `cfg.stationId`, un campo que dejó de existir al quitar las estaciones:
      // el resultado era que el minijuego salía de entrada y luego el servidor
      // lo rechazaba por no haber escaneado, sin ofrecer forma de escanear.
      const needsStart = !!cfg.requireStart;
      const needsEnd = !!cfg.requireEnd;
      const arrived = !!mission.startedAt;
      const sitio = mission.spotName || mission.zone || "la zona";

      // Fase 1: hasta que no llegas y escaneas, no se revela el enunciado.
      // Es lo que obliga a moverse de verdad.
      let body;
      if (needsStart && !arrived) {
        body = `
          <p>Ve a <strong>${mission.escapeHtml(sitio)}</strong> y escanea el código
          que hay allí.</p>
          <p class="tiny">La prueba no se muestra hasta que llegues.</p>
          <button class="good" data-scan-start="${mission.id}">📷 Escanear al llegar</button>`;
      } else {
        body = `
          <p style="font-size:0.9rem;margin:0 0 10px 0">${mission.escapeHtml(mission.desc || "")}</p>
          ${
            needsStart
              ? `<p class="tiny">📍 Estás en <b>${mission.escapeHtml(sitio)}</b>.</p>`
              : ""
          }
          ${mission.renderPopupContent()}
          ${
            needsEnd
              ? `<button class="good" data-scan-end="${mission.id}" style="margin-top:8px">
                   ✓ Escanear al terminar
                 </button>
                 <p class="tiny">La misión se marca al escanear otra vez el código
                 de ${mission.escapeHtml(sitio)}.</p>`
              : ""
          }`;
      }

      return `
      <div class="modal hidden" id="mission-modal-${mission.id}">
        <div class="card" style="max-width:350px;position:relative">
          <button class="ghost" data-close-mission="${mission.id}" style="
            position:absolute;top:8px;right:8px;
            width:32px;height:32px;
            border-radius:50%;
            background:var(--impostor);
            color:#fff;
            font-weight:800;
            padding:0;
            line-height:32px;
          ">✕</button>
          <h3 style="margin-right:40px">${mission.escapeHtml(mission.name)}</h3>
          <div class="tiny" style="margin-bottom:8px">${mission.escapeHtml(
            sitio
          )}</div>
          ${body}
        </div>
      </div>
    `;
    })
    .join('');
}

export function getCachedMissions() {
  return cachedMissions;
}

export function clearCached() {
  cachedMissions = [];
}