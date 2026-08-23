import { MinigameModule } from "../minigame.js";

const COLORS = ["#ef476f", "#4cc9f0", "#ffd166", "#06d6a0"];

class ReactorMission extends MinigameModule {
  static type = "REACTOR";
  static metadata = { name: "Reactor (Simón dice)", icon: "🧠", defaultInteractive: true, desc: "Memoriza la secuencia de luces y repítela.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Longitud de la secuencia (3-8)</label>
      <input class="m-config-steps" type="number" min="3" max="8" value="${config.steps || 5}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-steps");
    return v && v.value ? { steps: Number(v.value) } : {};
  }

  get openLabel() {
    return "🧠 Abrir el reactor";
  }
  gameTitle() {
    return "Repite la secuencia";
  }

  gameBody() {
    return `
      <div class="simon">
        ${COLORS.map(
          (c, i) => `<button class="simon-pad" data-i="${i}" style="background:${c}"></button>`
        ).join("")}
      </div>
      <button class="good" data-simon-start>▶ Ver la secuencia</button>`;
  }

  setup(root, api) {
    const seq = this.metadata.sequence || [];
    const pads = Array.from(root.querySelectorAll(".simon-pad"));
    const startBtn = root.querySelector("[data-simon-start]");
    let entrada = [];
    let aceptando = false;

    const flash = (i, ms = 380) =>
      new Promise((r) => {
        const p = pads[i];
        if (!p) return r();
        p.classList.add("on");
        setTimeout(() => {
          p.classList.remove("on");
          setTimeout(r, 120);
        }, ms);
      });

    const mostrar = async () => {
      aceptando = false;
      entrada = [];
      startBtn.disabled = true;
      api.status("Mira bien…", "warn");
      await new Promise((r) => setTimeout(r, 400));
      for (const i of seq) await flash(i);
      api.status("Ahora tú.");
      aceptando = true;
      startBtn.disabled = false;
      startBtn.textContent = "↻ Verla otra vez";
    };

    startBtn.addEventListener("click", mostrar);

    pads.forEach((p, i) =>
      p.addEventListener("click", async () => {
        if (!aceptando) return;
        await flash(i, 160);
        entrada.push(i);
        // Se comprueba sobre la marcha: fallar al tercero no obliga a acabar.
        const paso = entrada.length - 1;
        if (entrada[paso] !== seq[paso]) {
          api.status("Esa no era. Vuelve a empezar.", "bad");
          aceptando = false;
          setTimeout(() => api.reset(), 800);
          return;
        }
        api.status(`${entrada.length} / ${seq.length}`);
        if (entrada.length === seq.length) {
          aceptando = false;
          api.submit(entrada);
        }
      })
    );
  }
}

export default ReactorMission;
