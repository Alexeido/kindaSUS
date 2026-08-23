import { MinigameModule } from "../minigame.js";

// Trazar el rumbo: pasar por los puntos en orden sin levantar el dedo.
class TraceMission extends MinigameModule {
  static type = "TRACE";
  static metadata = { name: "Trazar rumbo", icon: "✏️", defaultInteractive: true, desc: "Pasa por los puntos en orden sin levantar el dedo.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Puntos del recorrido (3-7)</label>
      <input class="m-config-points" type="number" min="3" max="7" value="${config.points || 5}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-points");
    return v && v.value ? { points: Number(v.value) } : {};
  }

  get openLabel() {
    return "✏️ Abrir la carta de rumbo";
  }
  gameTitle() {
    return "Pasa por los puntos en orden";
  }

  gameBody() {
    const pts = this.metadata.points || [];
    return `
      <div class="trace-arena">
        ${pts
          .map(
            (p, i) =>
              `<div class="trace-pt" data-i="${i}" style="left:${p.x * 100}%;top:${p.y * 100}%">${i + 1}</div>`
          )
          .join("")}
      </div>
      <p class="tiny center">Sin levantar el dedo.</p>`;
  }

  setup(root, api) {
    const pts = this.metadata.points || [];
    const tol = this.metadata.tolerance || 0.12;
    const arena = root.querySelector(".trace-arena");
    let idx = 0;
    const hechos = [];
    let trazando = false;

    const marcar = (i) => {
      arena.querySelector(`.trace-pt[data-i="${i}"]`)?.classList.add("on");
    };
    const limpiar = () => {
      arena.querySelectorAll(".trace-pt").forEach((e) => e.classList.remove("on"));
      idx = 0;
      hechos.length = 0;
    };

    const mover = (e) => {
      if (!trazando) return;
      const r = arena.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      const t = pts[idx];
      if (!t) return;
      if (Math.hypot(x - t.x, y - t.y) <= tol) {
        marcar(idx);
        hechos.push(idx);
        idx++;
        api.status(`${idx} / ${pts.length}`);
        if (idx >= pts.length) {
          trazando = false;
          api.submit(hechos);
        }
      }
    };

    arena.addEventListener("pointerdown", (e) => {
      trazando = true;
      limpiar();
      api.status("Sigue el recorrido…");
      arena.setPointerCapture(e.pointerId);
      mover(e);
    });
    arena.addEventListener("pointermove", mover);
    arena.addEventListener("pointerup", () => {
      if (!trazando) return;
      trazando = false;
      if (idx < pts.length) {
        api.status("Has levantado el dedo. Otra vez.", "bad");
        limpiar();
      }
    });

    api.status(`Empieza en el 1`);
  }
}

export default TraceMission;
