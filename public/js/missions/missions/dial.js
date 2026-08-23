import { MinigameModule } from "../minigame.js";

// Calibrar: una aguja gira sin parar y hay que pararla dentro de la zona verde,
// varias rondas seguidas. La posicion va normalizada 0..1 sobre la vuelta.
class DialMission extends MinigameModule {
  static type = "DIAL";
  static metadata = { name: "Calibrar aguja", icon: "🎯", defaultInteractive: true, desc: "Para la aguja dentro de la zona verde.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Rondas (1-5)</label>
      <input class="m-config-rounds" type="number" min="1" max="5" value="${config.rounds || 3}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-rounds");
    return v && v.value ? { rounds: Number(v.value) } : {};
  }

  get openLabel() {
    return "🎯 Abrir el calibrador";
  }
  gameTitle() {
    return "Para la aguja en la zona verde";
  }

  gameBody() {
    return `
      <div class="dial">
        <div class="dial-face">
          <div class="dial-zone" id="dz-${this.id}"></div>
          <div class="dial-needle" id="dn-${this.id}"></div>
        </div>
      </div>
      <button class="good" data-dial-stop>■ Parar</button>`;
  }

  setup(root, api) {
    const targets = this.metadata.targets || [];
    const tol = this.metadata.tolerance || 0.06;
    const zone = root.querySelector(".dial-zone");
    const needle = root.querySelector(".dial-needle");
    const stopBtn = root.querySelector("[data-dial-stop]");

    let ronda = 0;
    const paradas = [];
    let pos = 0;
    let raf = null;
    let last = 0;
    const VUELTAS_POR_SEG = 0.55;

    const pintarZona = () => {
      const t = targets[ronda];
      // La zona ocupa 2*tol de la vuelta, centrada en el objetivo.
      zone.style.transform = `rotate(${(t - tol) * 360}deg)`;
      zone.style.setProperty("--sweep", `${tol * 2 * 360}deg`);
      api.status(`Ronda ${ronda + 1} de ${targets.length}`);
    };

    const loop = (ts) => {
      if (!last) last = ts;
      const dt = (ts - last) / 1000;
      last = ts;
      pos = (pos + dt * VUELTAS_POR_SEG) % 1;
      // +180: la aguja cuelga del centro hacia ABAJO, mientras que el
      // conic-gradient de la zona empieza arriba. Sin esto había que parar
      // justo en el lado opuesto al verde.
      needle.style.transform = `rotate(${pos * 360 + 180}deg)`;
      raf = requestAnimationFrame(loop);
    };

    const arrancar = () => {
      pintarZona();
      last = 0;
      raf = requestAnimationFrame(loop);
    };

    stopBtn.addEventListener("click", () => {
      if (raf == null) return;
      cancelAnimationFrame(raf);
      raf = null;
      const t = targets[ronda];
      const d = Math.abs(pos - t);
      const dist = Math.min(d, 1 - d);
      if (dist > tol) {
        api.status("Fuera de la zona. Vuelve a empezar.", "bad");
        setTimeout(() => api.reset(), 900);
        return;
      }
      paradas.push(Math.round(pos * 1000) / 1000);
      ronda++;
      if (ronda >= targets.length) {
        api.submit(paradas);
        return;
      }
      api.status("¡Bien! Siguiente ronda…", "good");
      setTimeout(arrancar, 600);
    });

    arrancar();
  }
}

export default DialMission;
