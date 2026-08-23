import { renderAdmin, mountAdmin, snapshot } from "./admin/index.js";
import { clearAdminUI } from "./admin/draft.js";
import { scanToken, scanErrorMessage } from "../scan.js";

export function render(ctx) {
  const room = ctx.room || {};
  const players = room.players || [];

  const me = players.find((p) => p.id === ctx.playerId);
  const myName = me ? me.name : ctx.lastName || "—";

  const playerList = players
    .map(
      (p) => `
      <li class="${p.alive === false ? "dead" : ""} ${p.connected ? "" : "off"}">
        <span>${escapeHtml(p.name)} ${
          p.isAdmin ? '<span class="tag admin">ANFITRIÓN</span>' : ""
        }</span>
        ${
          ctx.isAdmin && room.status === "RUNNING"
            ? `<span class="tag" data-progress="${p.id}">–</span>`
            : ""
        }
        ${
          ctx.isAdmin && !p.isAdmin && room.status === "LOBBY"
            ? `<button class="kick-btn" data-kick="${p.id}" title="Expulsar">✕</button>`
            : ""
        }
      </li>`
    )
    .join("");

  return `
    <h1>Sala ${room.code || ctx.code}</h1>
    <div class="code-badge">${room.code || ctx.code}</div>
    <p class="sub">Comparte este código o el enlace</p>
    <p class="center">Tú: <b>${escapeHtml(myName)}</b>
      <button class="ghost btn-sm" id="btn-rename">✏️ Cambiar</button></p>

    <div class="card">
      <label>Enlace para unirse</label>
      <input id="share-url" readonly value="${ctx.joinUrl || ""}" />
      <div class="btn-row">
        <button class="ghost btn-sm" id="btn-copy">Copiar enlace</button>
        <button class="ghost btn-sm" id="btn-qr">📱 Ver QR</button>
        ${ctx.isAdmin ? `<button class="ghost btn-sm" id="btn-copy-admin">Enlace de anfitrión</button>` : ""}
      </div>
    </div>

    <div id="qr-modal" class="modal hidden">
      <div class="card">
        <button class="modal-x" id="btn-qr-close">&times;</button>
        <h3>Únete escaneando</h3>
        <div id="qr-svg" class="qr-box"></div>
      </div>
    </div>

    <div class="card">
      <h3>Jugadores (${players.length})</h3>
      <ul class="players">${playerList}</ul>
      ${
        !ctx.isAdmin
          ? `<p class="tiny">Tu código de identidad lo verás al empezar la partida.</p>`
          : ""
      }
      ${
        ctx.isAdmin && room.scanMode === "NFC"
          ? `<div class="btn-row"><button class="ghost btn-sm" id="btn-bind-me">🏷 Vincular mi pulsera</button></div>`
          : ""
      }
    </div>

    ${ctx.isAdmin ? renderAdmin(ctx, room) : ""}

    <button class="ghost btn-sm" id="btn-leave">🚪 Salir de la sala</button>
  `;
}

// Se llama justo antes de que render() reemplace #app: sin esto, al anfitrión
// se le borraba lo que estuviera escribiendo cada vez que entraba un jugador.
export function beforeUnmount(ctx) {
  if (ctx.isAdmin) snapshot(ctx);
}

export function mount(ctx) {
  const socket = ctx.socket;
  const room = ctx.room || {};

  document.getElementById("btn-copy")?.addEventListener("click", () => {
    copyText(ctx.joinUrl);
    window.AU.toast("Enlace copiado");
  });
  document.getElementById("btn-copy-admin")?.addEventListener("click", () => {
    copyText(ctx.adminUrl);
    window.AU.toast("Enlace de anfitrión copiado");
  });

  const qrModal = document.getElementById("qr-modal");
  document.getElementById("btn-qr")?.addEventListener("click", () => {
    if (!ctx.joinUrl) return;
    const holder = document.getElementById("qr-svg");
    holder.innerHTML = "";
    if (window.QRCode) {
      new window.QRCode(holder, {
        text: ctx.joinUrl,
        width: 250,
        height: 250,
        colorDark: "#000",
        colorLight: "#fff",
        correctLevel: window.QRCode.CorrectLevel.H,
      });
    }
    qrModal.classList.remove("hidden");
  });
  document.getElementById("btn-qr-close")?.addEventListener("click", () =>
    qrModal.classList.add("hidden")
  );
  qrModal?.addEventListener("click", (e) => {
    if (e.target === qrModal) qrModal.classList.add("hidden");
  });

  document.getElementById("btn-rename")?.addEventListener("click", () => {
    const name = prompt("Tu nombre:", "");
    if (name && name.trim()) window.AU.renamePlayer(name.trim());
  });

  // Vincular una pulsera física propia (solo tiene sentido en modo NFC).
  document.getElementById("btn-bind-me")?.addEventListener("click", async () => {
    try {
      const token = await scanToken(ctx, {
        title: "Tu pulsera",
        hint: "Acerca tu pulsera para vincularla a ti.",
      });
      socket.emit(
        "scan:submit",
        { code: ctx.code, sessionToken: ctx.sessionToken, intent: "BIND", token },
        (res) => window.AU.toast(res && res.error ? res.error : "Pulsera vinculada.", 3500)
      );
    } catch (e) {
      const msg = scanErrorMessage(e);
      if (msg) window.AU.toast(msg);
    }
  });

  document.getElementById("btn-leave")?.addEventListener("click", () => window.AU.leaveRoom());

  document.querySelectorAll(".kick-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const playerId = b.dataset.kick;
      if (confirm("¿Expulsar a este jugador de la sala?")) {
        socket.emit("admin:kick", { code: ctx.code, adminToken: ctx.adminToken, playerId });
      }
    });
  });

  if (ctx.isAdmin) mountAdmin(ctx, room);
}

export function onRoomReset(ctx) {
  clearAdminUI(ctx);
}

function copyText(t) {
  if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
