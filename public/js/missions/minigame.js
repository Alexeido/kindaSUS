// Marco comun de los minijuegos.
//
// Cada minijuego solo se ocupa de pintarse y de decir "esta es mi solucion".
// El modal, el envio, la validacion del servidor y el resultado viven aqui.
import { MissionModule, escapeHtml } from "./types.js";

export { escapeHtml };

// Pantalla completa por mision (ids con sufijo: dos misiones del mismo tipo en
// la misma partida no pueden pisarse los ids).
export function gameScreen(mission, title, inner) {
  const id = mission.id;
  return `
    <div id="mg-modal-${id}" class="modal hidden mg-modal">
      <div class="card mg-card">
        <button class="modal-x" data-mg-close="${id}">&times;</button>
        <h3>${escapeHtml(title)}</h3>
        <div class="mg-area" id="mg-area-${id}">${inner}</div>
        <p class="tiny center mg-status" id="mg-status-${id}"></p>
        <div class="btn-row">
          <button class="ghost btn-sm" data-mg-retry="${id}">↺ Reiniciar</button>
        </div>
      </div>
    </div>`;
}

export class MinigameModule extends MissionModule {
  // Texto del boton que abre el minijuego.
  get openLabel() {
    return "🎮 Abrir prueba";
  }

  renderPopupContent() {
    if (this.status === "DONE") return `<p class="tiny">Ya está hecha.</p>`;
    if (this.solved) {
      return `<p class="tiny">Prueba superada. Escanea el código al salir.</p>`;
    }
    return `<button class="good" data-mg-open="${this.id}">${this.openLabel}</button>`;
  }

  // ---- lo que implementa cada minijuego ----
  gameTitle() {
    return this.name;
  }
  gameBody() {
    return "";
  }
  setup(root, api) {} // api: { submit(solution), status(msg, tone), reset() }

  interactiveScreen() {
    return gameScreen(this, this.gameTitle(), this.gameBody());
  }

  mount(ctx) {
    const id = this.id;
    const modal = document.getElementById(`mg-modal-${id}`);
    if (!modal) return;
    const area = document.getElementById(`mg-area-${id}`);
    const statusEl = document.getElementById(`mg-status-${id}`);

    const api = {
      status: (msg, tone) => {
        if (!statusEl) return;
        statusEl.textContent = msg || "";
        statusEl.style.color =
          tone === "bad" ? "var(--impostor)" : tone === "good" ? "var(--good)" : "";
      },
      submit: (solution) => {
        api.status("Comprobando…", "warn");
        ctx.socket.emit(
          "mission:solve",
          { code: ctx.code, sessionToken: ctx.sessionToken, missionId: id, solution },
          (res) => {
            if (!res || res.error) {
              api.status((res && res.error) || "No se ha podido enviar.", "bad");
              setTimeout(() => reset(), 900);
              return;
            }
            api.status(res.message || "¡Hecho!", "good");
            setTimeout(() => {
              modal.classList.add("hidden");
              document.getElementById(`mission-modal-${id}`)?.classList.add("hidden");
              if (window.AU) window.AU.toast(res.message || "Misión completada.");
            }, 700);
          }
        );
      },
      reset: () => reset(),
    };

    const reset = () => {
      if (!area) return;
      area.innerHTML = this.gameBody();
      api.status("");
      this.setup(area, api);
    };

    modal.querySelector(`[data-mg-close="${id}"]`)?.addEventListener("click", () =>
      modal.classList.add("hidden")
    );
    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    });
    modal.querySelector(`[data-mg-retry="${id}"]`)?.addEventListener("click", reset);

    document.querySelector(`[data-mg-open="${id}"]`)?.addEventListener("click", () => {
      modal.classList.remove("hidden");
      reset();
    });
  }
}
