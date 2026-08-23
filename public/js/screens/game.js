import { loadMissions, renderMissionBoxes, getInteractiveScreens, renderMissionModals, getCachedMissions } from '../missions/index.js';
import { scanToken, isScanSupported, scanErrorMessage } from '../scan.js';
import { setGameTorch, torchWanted, torchErrorMessage } from '../torch.js';

// Tarjeta del sabotaje activo: que es, cuanto queda y que puntos faltan.
function renderSabotage(sab) {
  if (!sab) return '';
  const faltan = sab.points.filter((p) => !p.done);
  const seg = Math.max(0, Math.ceil((sab.endsAt - Date.now()) / 1000));
  return `
    <div class="card sabotage-live" data-ends="${sab.endsAt}">
      <h3>🚨 ${escapeHtml(sab.name)}</h3>
      <p class="tiny">${
        sab.mode === "SIMULTANEO"
          ? "Hay que escanear todos los puntos <b>a la vez</b>, personas distintas."
          : "Hay que resolver <b>todos</b> los puntos antes de que acabe el tiempo."
      }</p>
      <p class="countdown"><span class="sab-cd">${seg}</span>s</p>
      <ul class="sab-points">
        ${sab.points
          .map(
            (p) =>
              `<li class="${p.done ? "done" : ""}">${p.done ? "✓" : "○"} ${escapeHtml(p.name)}</li>`
          )
          .join("")}
      </ul>
      ${
        faltan.length
          ? `<button class="danger" id="btn-fix-sab">📷 Escanear un punto</button>`
          : `<p class="tiny">Todos los puntos hechos.</p>`
      }
    </div>`;
}

let renderedMissions = [];

// Manda un escaneo al servidor y enseña el motivo si lo rechaza.
export function submitScan(ctx, { intent, token, missionId }) {
  return new Promise((resolve) => {
    ctx.socket.emit(
      "scan:submit",
      { code: ctx.code, sessionToken: ctx.sessionToken, token, intent, missionId },
      (res) => {
        if (!res) return resolve({ error: "Sin respuesta del servidor." });
        if (res.error) window.AU.toast(res.error, 3500);
        else if (res.message) window.AU.toast(res.message, 2500);
        resolve(res);
      }
    );
  });
}

export function clearRendered() {
  renderedMissions = [];
}

function renderGameTimer(room) {
  if (!room.timeLimitEndsAt || !room.timeLimitSec) return '';
  
  const totalMs = room.timeLimitSec * 1000;
  const remainingMs = Math.max(0, room.timeLimitEndsAt - Date.now());
  const remainingSec = Math.ceil(remainingMs / 1000);
  const percent = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
  
  return `
    <div class="card game-timer">
      <h3>⏱ Tiempo de partida</h3>
      <div class="timer-bar">
        <div class="timer-fill" style="width:${percent}%"></div>
      </div>
      <p class="timer-text">${remainingSec}s restantes</p>
    </div>`;
}

export async function render(ctx) {
  const me = ctx.me || {};
  const room = ctx.room || {};
  const alive = me.alive !== false;
  const isImpostor = me.role === "IMPOSTOR";
  const missions = me.missions || [];

  // Ensure loader is initialized
  await loadMissions();

  // Render mission boxes (uniform size)
  const missionHtml = renderMissionBoxes(missions);
  renderedMissions = getCachedMissions();

  // Get interactive screens and modals
  const interactiveScreens = getInteractiveScreens();
  const missionModals = renderMissionModals();

  const sabotage = (me.sabotages || [])[0] || null;
  // Viene del playerView, que es de este jugador; ctx.room es la vista de sala.
  const sabotajesDisponibles = me.sabotageOptions || room.sabotageOptions || [];
  const sabotageCards = renderSabotage(sabotage);

  let banner = "";
  if (!alive && me.role === "CREW") {
    banner = `<div class="banner crew">👻 Eres un FANTASMA — sigue tus tareas en silencio.</div>`;
  } else if (!alive && isImpostor) {
    banner = `<div class="banner">Fuiste eliminado. Fin de la partida para ti.</div>`;
  }

  // Game timer
  const gameTimer = renderGameTimer(room);

  return `
    <h1>${alive ? "Tu partida" : "Fuera de juego"}</h1>
    ${banner}
    ${gameTimer}
    <div class="card">
      <button id="btn-role" class="warn">👁 Ver mi rol</button>
      <p class="tiny center" style="margin-top:6px">Tápalo y pulsa "Salir" tras leerlo para que nadie lo vea.</p>
    </div>
    ${ctx.isAdmin ? `
    <div class="card admin-game-panel">
      <h3>⚙️ Panel de anfitrión</h3>
      <button class="danger" id="btn-reset-game">♻️ Reiniciar partida</button>
    </div>` : ""}
    ${sabotageCards}
    <div class="card ${sabotage ? "missions-blocked" : ""}">
      <h3>Tus misiones</h3>
      ${
        sabotage
          ? `<p class="tiny blocked-note">🚫 Las misiones están bloqueadas hasta
             que se resuelva el sabotaje.</p>`
          : ""
      }
      <div class="missions-grid">
        ${missionHtml}
      </div>
    </div>
    ${
      (me.deadKnown || []).length
        ? `<div class="card dead-card">
             <h3>☠️ Muertos (${(me.deadKnown || []).length})</h3>
             <ul class="dead-list">${(me.deadKnown || [])
               .map((p) => `<li>☠️ ${escapeHtml(p.name)}</li>`)
               .join("")}</ul>
           </div>`
        : ""
    }
    <div class="card">
      <button class="ghost" id="btn-mycode">🎫 Mostrar mi código</button>
      <p class="tiny center" style="margin-top:6px">
        Es tu identidad: el asesino tendrá que escanearlo para eliminarte.
      </p>
    </div>
    ${
      // El sabotaje vivía dentro del modal de rol, que se cierra solo a los 6
      // segundos: en la práctica era inalcanzable. Ahora está a la vista.
      alive && isImpostor && !sabotage
        ? `<div class="card impostor-panel">
             <h3>😈 Impostor</h3>
             ${
               sabotajesDisponibles.length
                 ? `<button class="danger" id="btn-sabotage">💥 Sabotear</button>`
                 : `<p class="tiny">No hay sabotajes disponibles: el anfitrión no ha vinculado ningún QR a sus puntos.</p>`
             }
           </div>`
        : ""
    }
    <div class="action-bar">
      <button class="${torchWanted() ? "warn" : "ghost"}" id="btn-torch">
        ${torchWanted() ? "🔦 Apagar" : "🔦 Linterna"}
      </button>
      <button class="ghost" id="btn-map">🗺 Mapa</button>
      ${alive && isImpostor ? `<button class="danger" id="btn-kill">🔪 Eliminar</button>` : ""}
      ${alive ? `<button class="danger" id="btn-report">🚨 Reportar / Alarma</button>` : ""}
    </div>

    <div id="sabotage-modal" class="modal hidden">
      <div class="card">
        <button class="modal-x" id="btn-sab-close">&times;</button>
        <h3>💥 Elige un sabotaje</h3>
        <p class="tiny">Toda la sala tendrá que dejar sus misiones para resolverlo.</p>
        ${sabotajesDisponibles
          .map(
            (s) =>
              `<button class="danger sab-pick" data-sab="${s.id}" style="margin-top:8px">
                 ${escapeHtml(s.name)}
                 <span class="tiny">${s.mode === "SIMULTANEO" ? " · dos personas a la vez" : " · varios puntos"}</span>
               </button>`
          )
          .join("")}
      </div>
    </div>
    <button class="ghost btn-sm" id="btn-leave" style="margin-top:10px">🚪 Salir de la sala</button>

    <div id="mycode-modal" class="modal hidden">
      <div class="card">
        <button class="modal-x" id="btn-mycode-close">&times;</button>
        <h3>Tu código</h3>
        <div id="mycode-qr" class="qr-box"></div>
        <p class="tiny center">${escapeHtml(me.tagToken || "")}</p>
      </div>
    </div>

    <div id="role-overlay" class="role-reveal hidden"></div>
    <div id="map-modal" class="modal hidden">
      <div class="map-wrap">
        <div class="map-toolbar">
          <button id="map-zoom-out" class="zoom-btn">−</button>
          <span id="map-zoom-label">100%</span>
          <button id="map-zoom-in" class="zoom-btn">+</button>
          <button id="map-zoom-reset" class="zoom-btn">↺</button>
        </div>
        <div class="map-scroll" id="map-scroll">
          <div class="map-stage" id="map-stage">
            <img id="map-img" src="${escapeHtml(me.mapImageUrl || room.mapImageUrl || "/maps/placeholder.png")}" alt="mapa" />
            ${renderMapPins(me, sabotage)}
          </div>
        </div>
        <p class="tiny center">🎯 tus misiones · 🚨 sabotaje · 🔔 botón de alarma</p>
        <button class="ghost" id="btn-map-close">Cerrar</button>
      </div>
    </div>
    ${missionModals}
    ${interactiveScreens}
  `;
}

// Solo se pintan las misiones DE ESTE jugador: el servidor no manda las demas.
function renderMapPins(me, sabotage) {
  const pins = [];
  const alarma = me.alarmPoint;
  if (alarma && alarma.mapX != null) {
    pins.push(
      `<span class="pin pin-bell" style="left:${alarma.mapX * 100}%;top:${alarma.mapY * 100}%">
         <i>🔔 Alarma</i></span>`
    );
  }
  for (const m of me.missions || []) {
    if (!m.point) continue;
    pins.push(
      `<span class="pin ${m.status === "DONE" ? "pin-done" : "pin-self"}"
         style="left:${m.point.mapX * 100}%;top:${m.point.mapY * 100}%">
         <i>${escapeHtml(m.name)}</i></span>`
    );
  }
  for (const p of (sabotage && sabotage.points) || []) {
    if (p.mapX == null) continue;
    pins.push(
      `<span class="pin ${p.done ? "pin-done" : "pin-alarm"}"
         style="left:${p.mapX * 100}%;top:${p.mapY * 100}%">
         <i>${escapeHtml(p.name)}</i></span>`
    );
  }
  return pins.join("");
}

export function mount(ctx) {
  const socket = ctx.socket;
  const me = ctx.me || {};

  // Click on mission boxes to open modal (only for non-done missions)
  const haySabotaje = (me.sabotages || []).length > 0;
  document.querySelectorAll(`.mission`).forEach((box) => {
    box.addEventListener('click', () => {
      if (box.classList.contains('done')) return;
      if (haySabotaje) {
        window.AU.toast("🚨 Primero hay que resolver el sabotaje.", 3000);
        return;
      }
      const missionId = box.dataset.missionId;
      const modal = document.getElementById(`mission-modal-${missionId}`);
      if (modal) modal.classList.remove("hidden");
    });
  });

  // Close mission modals
  document.querySelectorAll(`[data-close-mission]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      const missionId = btn.dataset.closeMission;
      document.getElementById(`mission-modal-${missionId}`)?.classList.add("hidden");
    });
  });

  // Close sabotage modals
  document.querySelectorAll(`[data-close-sabotage]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('sabotage-modal')?.classList.add('hidden');
    });
  });

// Mount popups for each mission (completion triggers inside modals)
  renderedMissions.forEach(mission => mission.mount ? mission.mount(ctx) : null);

  // Escaneo de estacion: al llegar (revela la prueba) y al terminar (la completa).
  const stationScan = (intent) => async (btn) => {
    const missionId = intent === "MISSION_START" ? btn.dataset.scanStart : btn.dataset.scanEnd;
    const mission = renderedMissions.find((m) => m.id === missionId);
    const zona = (mission && (mission.spotName || mission.zone)) || "la zona";
    try {
      const token = await scanToken(ctx, {
        title: intent === "MISSION_START" ? "Escanea al llegar" : "Escanea al terminar",
        hint: `Busca el código de ${zona}.`,
      });
      const res = await submitScan(ctx, { intent, token, missionId });
      if (res.ok) document.getElementById(`mission-modal-${missionId}`)?.classList.add("hidden");
    } catch (e) {
      const msg = scanErrorMessage(e);
      if (msg) window.AU.toast(msg);
    }
  };
  document.querySelectorAll("[data-scan-start]").forEach((btn) =>
    btn.addEventListener("click", () => stationScan("MISSION_START")(btn))
  );
  document.querySelectorAll("[data-scan-end]").forEach((btn) =>
    btn.addEventListener("click", () => stationScan("MISSION_END")(btn))
  );

  // La captura de foto vive ahora en PhotoMission.mount(): asi cada mision tiene
  // sus propios ids y dos misiones de foto dejan de pisarse.

  // Map modal with zoom.
  // El zoom se aplica al ENVOLTORIO, no a la imagen: asi los pines, que estan
  // en porcentaje, escalan solos y siguen anclados a su sitio.
  const mapModal = document.getElementById("map-modal");
  const img = document.getElementById("map-img");
  const stage = document.getElementById("map-stage");
  const label = document.getElementById("map-zoom-label");
  let scale = 1;
  const applyZoom = () => {
    if (stage) stage.style.width = scale * 100 + "%";
    label.textContent = Math.round(scale * 100) + "%";
  };
  const resetZoom = () => {
    scale = 1;
    applyZoom();
  };
  document.getElementById("btn-map")?.addEventListener("click", () => {
    mapModal.classList.remove("hidden");
    resetZoom();
  });
  document.getElementById("btn-map-close")?.addEventListener("click", () =>
    mapModal.classList.add("hidden")
  );
  document.getElementById("map-zoom-in")?.addEventListener("click", () => {
    scale = Math.min(4, scale + 0.5);
    applyZoom();
  });
  document.getElementById("map-zoom-out")?.addEventListener("click", () => {
    scale = Math.max(1, scale - 0.5);
    applyZoom();
  });
  document.getElementById("map-zoom-reset")?.addEventListener("click", resetZoom);
  img?.addEventListener("dblclick", () => {
    scale = scale > 1 ? 1 : 2.5;
    applyZoom();
  });

  // Mi codigo de identidad, en QR, en mi propia pantalla.
  const myCodeModal = document.getElementById("mycode-modal");
  document.getElementById("btn-mycode")?.addEventListener("click", () => {
    const holder = document.getElementById("mycode-qr");
    if (holder && !holder.dataset.drawn && window.QRCode && me.tagToken) {
      holder.innerHTML = "";
      new window.QRCode(holder, {
        text: me.tagToken,
        width: 240,
        height: 240,
        colorDark: "#000",
        colorLight: "#fff",
        correctLevel: window.QRCode.CorrectLevel.H,
      });
      holder.dataset.drawn = "1";
    }
    myCodeModal?.classList.remove("hidden");
  });
  document.getElementById("btn-mycode-close")?.addEventListener("click", () =>
    myCodeModal?.classList.add("hidden")
  );
  myCodeModal?.addEventListener("click", (e) => {
    if (e.target === myCodeModal) myCodeModal.classList.add("hidden");
  });

  // Eliminar: escaneando el codigo de la victima.
  document.getElementById("btn-kill")?.addEventListener("click", async () => {
    const support = isScanSupported(ctx);
    if (!support.ok) {
      window.AU.toast(scanErrorMessage({ code: support.reason }));
    }
    try {
      const token = await scanToken(ctx, {
        title: "Escanea a tu víctima",
        hint: "Pídele el código y escanéalo.",
      });
      submitScan(ctx, { intent: "KILL", token });
    } catch (e) {
      const msg = scanErrorMessage(e);
      if (msg) window.AU.toast(msg);
    }
  });

  // Reparar un punto del sabotaje activo.
  document.getElementById("btn-fix-sab")?.addEventListener("click", async () => {
    try {
      const token = await scanToken(ctx, {
        title: "Reparar sabotaje",
        hint: "Escanea el código del punto donde estás.",
      });
      submitScan(ctx, { intent: "SABOTAGE", token });
    } catch (e) {
      const msg = scanErrorMessage(e);
      if (msg) window.AU.toast(msg);
    }
  });

  // Cuenta atrás del sabotaje.
  const sabCard = document.querySelector(".sabotage-live");
  if (sabCard) {
    const endsAt = Number(sabCard.dataset.ends);
    const el = sabCard.querySelector(".sab-cd");
    const tick = () => {
      if (el) el.textContent = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    };
    tick();
    ctx.timers.push(setInterval(tick, 1000));
  }

  const reportBtn = document.getElementById("btn-report");
  if (reportBtn) {
    reportBtn.addEventListener("click", async () => {
      try {
        const token = await scanToken(ctx, {
          title: "Reportar o dar la alarma",
          hint: "Escanea el código del cuerpo, o el del botón de alarma.",
        });
        submitScan(ctx, { intent: "REPORT", token });
      } catch (e) {
        const msg = scanErrorMessage(e);
        if (msg) window.AU.toast(msg);
      }
    });
  }

  // Linterna permanente: se queda puesta mientras juegas a oscuras.
  document.getElementById("btn-torch")?.addEventListener("click", async () => {
    const res = await setGameTorch(!torchWanted());
    if (!res.ok) window.AU.toast(torchErrorMessage(res.reason), 4500);
    window.AU.render();
  });

  document.getElementById("btn-leave")?.addEventListener("click", () => window.AU.leaveRoom());

  // Sabotaje, desde el panel visible (ya no desde el modal de rol).
  const sabModal = document.getElementById("sabotage-modal");
  document.getElementById("btn-sabotage")?.addEventListener("click", () =>
    sabModal?.classList.remove("hidden")
  );
  document.getElementById("btn-sab-close")?.addEventListener("click", () =>
    sabModal?.classList.add("hidden")
  );
  sabModal?.addEventListener("click", (e) => {
    if (e.target === sabModal) sabModal.classList.add("hidden");
  });
  document.querySelectorAll(".sab-pick").forEach((b) =>
    b.addEventListener("click", () => {
      sabModal?.classList.add("hidden");
      socket.emit(
        "sabotage:activate",
        { code: ctx.code, sessionToken: ctx.sessionToken, sabotageId: b.dataset.sab },
        (res) => window.AU.toast((res && (res.error || res.message)) || "", 3500)
      );
    })
  );

  const roleBtn = document.getElementById("btn-role");
  if (roleBtn) roleBtn.addEventListener("click", () => showRole(ctx));

  // Admin reset button during game
  const resetBtn = document.getElementById("btn-reset-game");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      if (!confirm("¿Reiniciar la partida? Se pierde el progreso actual.")) return;
      socket.emit("admin:reset", { code: ctx.code, adminToken: ctx.adminToken });
    });
  }
  
  // Update sabotage countdowns in the room sabotage summary cards
  document.querySelectorAll('.sabotage-card').forEach(card => {
    const endsAt = Number(card.dataset.ends);
    const sabCd = card.querySelector('.sab-cd');
    if (endsAt && sabCd) {
      const updateCd = () => {
        sabCd.textContent = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      };
      updateCd();
      ctx.timers.push(setInterval(updateCd, 1000));
    }
  });

  // Update game timer progress bar
  const timerFill = document.querySelector('.timer-fill');
  const timerText = document.querySelector('.timer-text');
  if (timerFill && timerText && ctx.room?.timeLimitEndsAt && ctx.room?.timeLimitSec) {
    const updateTimer = () => {
      const remainingMs = Math.max(0, ctx.room.timeLimitEndsAt - Date.now());
      const totalMs = ctx.room.timeLimitSec * 1000;
      const remainingSec = Math.ceil(remainingMs / 1000);
      const percent = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
      timerFill.style.width = percent + '%';
      timerFill.style.background = percent < 20 ? 'var(--impostor)' : 'var(--good)';
      timerText.textContent = remainingSec + 's restantes';
    };
    ctx.timers.push(setInterval(updateTimer, 1000));
  }

  // anti-shoulder-surf: hide if the app is backgrounded
  window.addEventListener("blur", hideRole);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hideRole();
  });
}

function showRole(ctx) {
  const me = ctx.me || {};
  const ov = document.getElementById("role-overlay");
  if (!ov) return;
  ov.classList.remove("hidden");
  const isImpostor = me.role === "IMPOSTOR";
  ov.className = "role-reveal " + (isImpostor ? "impostor" : "crew");

  let html = "";
  if (isImpostor) {
    html += `<div class="big">IMPOSTOR</div>`;
    html += `<p>Elimina tripulantes. No te delates.</p>`;

    // Aliados: llegan por playerView; lobbyView solo suelta los roles al acabar.
    const allies = (me.allies || []).filter((a) => a.alive);
    if (allies.length > 0) {
      html += `<div id="impostor-allies" style="margin:10px 0;padding:8px;background:var(--card2);border-radius:8px">
        <p class="tiny" style="margin:0 0 4px 0">Otros impostores vivos:</p>
        <p style="margin:0">${allies.map((p) => escapeHtml(p.name)).join(", ")}</p>
      </div>`;
    }

    const cdLeft = Math.max(0, (me.killCooldownUntil || 0) - Date.now());
    html += `<p class="tiny" id="kill-cd" style="margin-top:14px">${
      cdLeft > 0 ? `Enfriamiento: ${Math.ceil(cdLeft / 1000)}s` : "Puedes eliminar."
    }</p>`;
  } else {
    html += `<div class="big">TRIPULANTE</div>`;
    html += `<p>Completa tus misiones. Vota con cuidado.</p>`;
  }
  html += `<button class="ghost" id="btn-role-exit" style="margin-top:22px">Salir</button>`;
  ov.innerHTML = html;

  document.getElementById("btn-role-exit").onclick = hideRole;

  if (isImpostor) {
    const cdEl = document.getElementById("kill-cd");
    const t = setInterval(() => {
      const left = Math.max(0, ((ctx.me || {}).killCooldownUntil || 0) - Date.now());
      if (!cdEl) return clearInterval(t);
      cdEl.textContent = left > 0 ? `Enfriamiento: ${Math.ceil(left / 1000)}s` : "Puedes eliminar.";
    }, 500);
    ctx.timers.push(t);
  }

  // auto-hide after 6s
  if (ctx._roleTimer) clearTimeout(ctx._roleTimer);
  ctx._roleTimer = setTimeout(hideRole, 6000);
}

function hideRole() {
  const ov = document.getElementById("role-overlay");
  if (ov) ov.classList.add("hidden");
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}