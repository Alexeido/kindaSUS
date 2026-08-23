import { MinigameModule } from "../minigame.js";

class AsteroidsMission extends MinigameModule {
  static type = "ASTEROIDS";
  static metadata = { name: "Asteroides", icon: "☄️", defaultInteractive: true, desc: "Destruye los asteroides tocándolos.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Asteroides a destruir (5-30)</label>
      <input class="m-config-count" type="number" min="5" max="30" value="${config.count || 14}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-count");
    return v && v.value ? { count: Number(v.value) } : {};
  }

  get openLabel() {
    return "☄️ Abrir el cañón";
  }
  gameTitle() {
    return "Destruye los asteroides";
  }

  gameBody() {
    return `<div class="ast-arena"></div>`;
  }

  setup(root, api) {
    const total = this.metadata.count || 14;
    const arena = root.querySelector(".ast-arena");
    let hits = 0;
    let vivos = [];
    let raf = null;
    let activo = true;

    api.status(`0 / ${total}`);

    const nuevo = () => {
      const el = document.createElement("div");
      el.className = "ast";
      const desdeIzq = Math.random() < 0.5;
      const a = {
        el,
        x: desdeIzq ? -0.1 : 1.1,
        y: 0.08 + Math.random() * 0.84,
        vx: (desdeIzq ? 1 : -1) * (0.12 + Math.random() * 0.22),
        vy: (Math.random() - 0.5) * 0.12,
      };
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (!activo || el.dataset.dead) return;
        el.dataset.dead = "1";
        el.classList.add("boom");
        hits++;
        api.status(`${hits} / ${total}`);
        setTimeout(() => el.remove(), 180);
        vivos = vivos.filter((x) => x !== a);
        if (hits >= total) {
          activo = false;
          cancelAnimationFrame(raf);
          api.submit({ hits });
        }
      });
      arena.appendChild(el);
      vivos.push(a);
    };

    let last = 0;
    let acum = 0;
    const lanzados = { n: 0 };
    const loop = (ts) => {
      if (!activo) return;
      if (!last) last = ts;
      const dt = Math.min(0.05, (ts - last) / 1000);
      last = ts;
      acum += dt;
      // Se lanzan poco a poco, y nunca mas de los que quedan por destruir.
      if (acum > 0.55 && lanzados.n < total + 4) {
        acum = 0;
        nuevo();
        lanzados.n++;
      }
      for (const a of vivos.slice()) {
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        if (a.x < -0.2 || a.x > 1.2 || a.y < -0.2 || a.y > 1.2) {
          a.el.remove();
          vivos = vivos.filter((x) => x !== a);
          lanzados.n--; // se relanza para que nunca falten objetivos
        } else {
          a.el.style.left = a.x * 100 + "%";
          a.el.style.top = a.y * 100 + "%";
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }
}

export default AsteroidsMission;
