// La tarjeta de misión: ÚNICA fuente del markup de una misión.
// Antes este bloque estaba copiado literalmente en tres sitios (pintar, añadir
// e importar) y las tres copias ya habían divergido entre sí.
import { missionLoader } from "../../missions/loader.js";

export function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function availableTypes() {
  const types = missionLoader.loaded ? missionLoader.getAvailableTypes() : ["GENERIC"];
  return types.includes("GENERIC") ? types : ["GENERIC", ...types];
}

export function typeMeta(type) {
  if (type === "GENERIC")
    return { name: "Genérica", icon: "📋", interactive: false, desc: "Hazlo y márcalo cuando termines." };
  const meta = missionLoader.loaded ? missionLoader.getMetadata(type) : null;
  return meta && meta.name
    ? { name: meta.name, icon: meta.icon || "📋", interactive: !!meta.defaultInteractive, desc: meta.desc || "" }
    : { name: type, icon: "📋", interactive: false, desc: "" };
}

// Una fila por ubicación, compacta: nombre + estado + una tira de botones.
function spotRow(s, m, hasMap) {
  const necesitaQr = pideEscaneo(m);
  const estado = [
    s.mapX != null ? "📍" : "<span class='muted'>sin ubicar</span>",
    necesitaQr ? (s.token ? "🏷" : "<span class='warnish'>sin QR</span>") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `
    <div class="spot" data-spot="${s.id}">
      <input class="s-spot-name" value="${escapeHtml(s.name || "")}" placeholder="Nombre del sitio" />
      <p class="tiny spot-state">${estado}</p>
      <div class="btn-row">
        <button type="button" class="ghost btn-sm" data-act="pinspot" data-id="${s.id}" ${
          hasMap ? "" : "disabled"
        }>🗺️</button>
        ${
          necesitaQr
            ? `<button type="button" class="ghost btn-sm" data-act="bindspot" data-id="${s.id}">📷</button>
               <button type="button" class="ghost btn-sm" data-act="genspot" data-id="${s.id}">🎲</button>
               ${
                 s.token
                   ? `<button type="button" class="ghost btn-sm" data-act="showspot" data-id="${s.id}">🖨</button>`
                   : ""
               }`
            : ""
        }
        <button type="button" class="ghost btn-sm" data-act="delspot" data-id="${s.id}">🗑</button>
      </div>
    </div>`;
}

export function pideEscaneo(m) {
  return !!(m.config && (m.config.requireStart || m.config.requireEnd));
}

function chips(m) {
  const out = [];
  if (!m.name.trim()) out.push(`<span class="chip chip-danger">Sin nombre</span>`);
  const spots = m.spots || [];
  const ubicadas = spots.filter((s) => s.mapX != null).length;
  const conQr = spots.filter((s) => s.token).length;
  if (spots.length > 1) out.push(`<span class="chip">${spots.length} sitios</span>`);
  if (pideEscaneo(m)) {
    out.push(
      conQr === spots.length && spots.length > 0
        ? `<span class="chip chip-ok">QR ✓</span>`
        : `<span class="chip chip-warn">${conQr}/${spots.length} QR</span>`
    );
  }
  if (ubicadas > 0)
    out.push(
      `<span class="chip ${ubicadas === spots.length ? "chip-ok" : "chip-warn"}">📍 ${ubicadas}/${spots.length}</span>`
    );
  return out.join("");
}

export function renderMissionCard(m, i, hasMap) {
  const meta = typeMeta(m.type);
  const cfgFields = missionLoader.loaded
    ? missionLoader.getConfigFields(m.type, m.config) || ""
    : "";

  return `
  <details class="mcard" data-id="${m.id}" data-i="${i}">
    <summary class="mcard-head">
      <span class="mcard-icon">${meta.icon}</span>
      <span class="mcard-title">${escapeHtml(m.name || "Misión sin nombre")}</span>
      <span class="chips">${chips(m)}</span>
    </summary>
    <div class="mcard-body">
      <div class="field">
        <label>Nombre</label>
        <input class="m-name" value="${escapeHtml(m.name)}" placeholder="Fregar los platos" />
      </div>
      <div class="field">
        <label>Zona</label>
        <input class="m-zone" value="${escapeHtml(m.zone)}" placeholder="Cocina" />
      </div>
      <div class="field">
        <label>Descripción</label>
        <input class="m-desc" value="${escapeHtml(m.desc)}" placeholder="Qué hay que hacer" />
      </div>
      <div class="field">
        <label>Tipo de prueba</label>
        <select class="m-type">
          ${availableTypes()
            .map((t) => {
              const tm = typeMeta(t);
              return `<option value="${t}" ${t === m.type ? "selected" : ""}>${tm.icon} ${tm.name}</option>`;
            })
            .join("")}
        </select>
      </div>
      ${cfgFields ? `<div class="mission-config" data-type="${m.type}">${cfgFields}</div>` : ""}

      <div class="phys">
        <label class="check">
          <input type="checkbox" class="m-req-start" ${m.config.requireStart ? "checked" : ""} />
          Escanear un QR al llegar
        </label>
        <label class="check">
          <input type="checkbox" class="m-req-end" ${m.config.requireEnd ? "checked" : ""} />
          Escanear el QR al terminar
        </label>

        <h4>Ubicaciones (${(m.spots || []).length})</h4>
        <p class="tiny">Si pones varias, a cada jugador le tocará una. Cada una
        con su sitio en el mapa${pideEscaneo(m) ? " y su propio QR" : ""}.</p>
        ${(m.spots || []).map((s) => spotRow(s, m, hasMap)).join("")}
        <button type="button" class="ghost btn-sm" data-act="addspot" data-id="${m.id}">
          + Añadir ubicación
        </button>
        ${hasMap ? "" : `<p class="tiny">Sube un mapa para poder ubicarlas.</p>`}
        ${
          pideEscaneo(m)
            ? ""
            : `<p class="tiny">Esta misión no necesita QR: basta con su sitio en el mapa.</p>`
        }
      </div>

      <button type="button" class="danger btn-sm mcard-del" data-act="delmission" data-id="${m.id}">
        🗑 Eliminar esta misión
      </button>
    </div>
  </details>`;
}

// Lee una tarjeta del DOM. El id viaja SIEMPRE: si no, el servidor genera uno
// nuevo en cada guardado y el QR vinculado se queda huérfano.
export function collectMissionCard(row) {
  const type = row.querySelector(".m-type")?.value || "GENERIC";
  let config = {};
  if (missionLoader.loaded) config = missionLoader.collectConfig(type, row) || {};

  if (row.querySelector(".m-req-start")?.checked) config.requireStart = 1;
  if (row.querySelector(".m-req-end")?.checked) config.requireEnd = 1;

  // Las coordenadas y el token no están en el DOM: los conserva el borrador,
  // que es quien mezcla esto con lo que ya tenía por id.
  const spots = Array.from(row.querySelectorAll(".spot")).map((el) => ({
    id: el.dataset.spot,
    name: el.querySelector(".s-spot-name")?.value || "",
  }));

  return {
    id: row.dataset.id,
    name: row.querySelector(".m-name")?.value || "",
    zone: row.querySelector(".m-zone")?.value || "",
    desc: row.querySelector(".m-desc")?.value || "",
    type,
    config,
    spots,
  };
}
