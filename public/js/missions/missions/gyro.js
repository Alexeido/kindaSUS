import { MinigameModule } from "../minigame.js";

// Estabilizar: llevar el punto a cada zona objetivo, en orden.
//
// Entrada por giroscopio donde se pueda, y por joystick donde no. En iPhone el
// permiso de movimiento hay que pedirlo desde un toque (iOS 13+) y se puede
// denegar, asi que la alternativa no es un extra: es lo que evita que alguien
// se quede con una mision imposible.
class GyroMission extends MinigameModule {
  static type = "GYRO";
  static metadata = { name: "Estabilizar (giroscopio)", icon: "🕹️", defaultInteractive: true, desc: "Lleva el punto a cada zona inclinando el móvil.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Zonas a alcanzar (2-5)</label>
      <input class="m-config-targets" type="number" min="2" max="5" value="${config.targets || 3}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-targets");
    return v && v.value ? { targets: Number(v.value) } : {};
  }

  get openLabel() {
    return "🕹️ Abrir el estabilizador";
  }
  gameTitle() {
    return "Lleva el punto a cada zona";
  }

  gameBody() {
    return `
      <div class="gyro-arena">
        <div class="gyro-target"></div>
        <div class="gyro-dot"></div>
      </div>
      <button class="ghost btn-sm" data-gyro-mode>Usar el dedo</button>`;
  }

  setup(root, api) {
    const targets = this.metadata.targets || [];
    const tol = this.metadata.tolerance || 0.22;
    const holdMs = this.metadata.holdMs || 500;
    const arena = root.querySelector(".gyro-arena");
    const dot = root.querySelector(".gyro-dot");
    const zone = root.querySelector(".gyro-target");
    const modeBtn = root.querySelector("[data-gyro-mode]");

    let idx = 0;
    const hechos = [];
    let pos = { x: 0, y: 0 };
    let dentroDesde = 0;
    let usandoGiro = false;
    let vivo = true;

    const pintar = () => {
      dot.style.left = `${50 + pos.x * 50}%`;
      dot.style.top = `${50 + pos.y * 50}%`;
      const t = targets[idx];
      if (t) {
        zone.style.left = `${50 + t.x * 50}%`;
        zone.style.top = `${50 + t.y * 50}%`;
        zone.style.width = zone.style.height = `${tol * 100}%`;
      }
    };

    const tick = () => {
      if (!vivo) return;
      const t = targets[idx];
      if (t) {
        const d = Math.hypot(pos.x - t.x, pos.y - t.y);
        const dentro = d <= tol;
        if (dentro) {
          if (!dentroDesde) dentroDesde = performance.now();
          const held = performance.now() - dentroDesde;
          zone.classList.add("on");
          api.status(`Zona ${idx + 1} de ${targets.length}… aguanta`);
          if (held >= holdMs) {
            hechos.push(idx);
            zone.classList.remove("on");
            dentroDesde = 0;
            idx++;
            if (idx >= targets.length) {
              vivo = false;
              api.submit(hechos);
              return;
            }
            api.status(`¡Bien! Zona ${idx + 1} de ${targets.length}`, "good");
          }
        } else {
          dentroDesde = 0;
          zone.classList.remove("on");
        }
      }
      pintar();
      requestAnimationFrame(tick);
    };

    // ---- entrada por dedo (siempre disponible) ----
    const usarDedo = () => {
      usandoGiro = false;
      modeBtn.textContent = "Usar el giroscopio";
      api.status("Arrastra dentro del recuadro.");
      let arrastrando = false;
      const mover = (e) => {
        if (!arrastrando) return;
        const r = arena.getBoundingClientRect();
        pos.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
        pos.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
      };
      arena.onpointerdown = (e) => { arrastrando = true; arena.setPointerCapture(e.pointerId); mover(e); };
      arena.onpointermove = mover;
      arena.onpointerup = () => { arrastrando = false; };
    };

    // ---- entrada por giroscopio ----
    const onOrient = (e) => {
      if (!usandoGiro) return;
      // gamma: inclinacion izquierda/derecha, beta: adelante/atras
      pos.x = Math.max(-1, Math.min(1, (e.gamma || 0) / 35));
      pos.y = Math.max(-1, Math.min(1, ((e.beta || 0) - 35) / 35));
    };

    const usarGiro = async () => {
      const DOE = window.DeviceOrientationEvent;
      if (!DOE) {
        api.status("Este móvil no tiene giroscopio. Usa el dedo.", "bad");
        return usarDedo();
      }
      try {
        if (typeof DOE.requestPermission === "function") {
          // iOS: obligatorio y solo vale desde un gesto del usuario.
          const res = await DOE.requestPermission();
          if (res !== "granted") {
            api.status("Permiso denegado. Usa el dedo.", "bad");
            return usarDedo();
          }
        }
        usandoGiro = true;
        arena.onpointerdown = arena.onpointermove = arena.onpointerup = null;
        modeBtn.textContent = "Usar el dedo";
        api.status("Inclina el móvil.");
        window.addEventListener("deviceorientation", onOrient);
      } catch (e) {
        api.status("No se ha podido activar el giroscopio. Usa el dedo.", "bad");
        usarDedo();
      }
    };

    modeBtn.addEventListener("click", () => (usandoGiro ? usarDedo() : usarGiro()));

    // Se arranca con el dedo: garantiza que el juego es jugable desde el
    // primer segundo aunque el permiso de movimiento nunca llegue a darse.
    usarDedo();
    if (window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission !== "function") {
      // Android: no hace falta permiso, se usa directamente.
      usarGiro();
    }

    pintar();
    requestAnimationFrame(tick);

    this._cleanup = () => {
      vivo = false;
      window.removeEventListener("deviceorientation", onOrient);
    };
  }
}

export default GyroMission;
