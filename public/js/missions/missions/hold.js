import { MinigameModule } from "../minigame.js";

// Vaciar la basura: mantener pulsado. Deliberadamente simple; la gracia es que
// te deja quieto, en un sitio fijo y mirando la pantalla varios segundos.
class HoldMission extends MinigameModule {
  static type = "HOLD";
  static metadata = { name: "Vaciar basura", icon: "🗑️", defaultInteractive: true, desc: "Mantén pulsado hasta que se vacíe del todo.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Segundos aguantando (3-15)</label>
      <input class="m-config-seconds" type="number" min="3" max="15" value="${config.seconds || 6}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-seconds");
    return v && v.value ? { seconds: Number(v.value) } : {};
  }

  get openLabel() {
    return "🗑️ Abrir la compuerta";
  }
  gameTitle() {
    return "Mantén pulsado hasta vaciar";
  }

  gameBody() {
    return `
      <div class="hold-tube"><div class="hold-fill"></div></div>
      <button class="danger hold-btn">Mantener pulsado</button>`;
  }

  setup(root, api) {
    const need = this.metadata.holdMs || 6000;
    const fill = root.querySelector(".hold-fill");
    const btn = root.querySelector(".hold-btn");
    let t0 = 0;
    let raf = null;

    const parar = (soltado) => {
      if (raf) cancelAnimationFrame(raf);
      raf = null;
      const held = t0 ? performance.now() - t0 : 0;
      t0 = 0;
      if (held >= need) {
        api.submit({ ms: Math.round(held) });
        return;
      }
      if (soltado) {
        fill.style.height = "0%";
        api.status("Has soltado antes de tiempo.", "bad");
      }
    };

    const tick = () => {
      const held = performance.now() - t0;
      const pct = Math.min(100, (held / need) * 100);
      fill.style.height = pct + "%";
      api.status(`${Math.ceil(Math.max(0, need - held) / 1000)}s`);
      if (held >= need) return parar(false);
      raf = requestAnimationFrame(tick);
    };

    btn.addEventListener("pointerdown", (e) => {
      btn.setPointerCapture(e.pointerId);
      t0 = performance.now();
      raf = requestAnimationFrame(tick);
    });
    btn.addEventListener("pointerup", () => parar(true));
    btn.addEventListener("pointercancel", () => parar(true));
  }
}

export default HoldMission;
