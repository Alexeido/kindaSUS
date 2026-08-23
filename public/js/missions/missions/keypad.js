import { MinigameModule } from "../minigame.js";

class KeypadMission extends MinigameModule {
  static type = "KEYPAD";
  static metadata = { name: "Teclado en orden", icon: "🔢", defaultInteractive: true, desc: "Pulsa los números en orden ascendente.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Cuántos números (6-12)</label>
      <input class="m-config-keys" type="number" min="6" max="12" value="${config.keys || 10}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-keys");
    return v && v.value ? { keys: Number(v.value) } : {};
  }

  get openLabel() {
    return "🔢 Abrir el teclado";
  }
  gameTitle() {
    return "Pulsa los números en orden";
  }

  gameBody() {
    const layout = this.metadata.layout || [];
    return `
      <div class="keypad">
        ${layout.map((n) => `<button class="key" data-n="${n}">${n}</button>`).join("")}
      </div>`;
  }

  setup(root, api) {
    const layout = this.metadata.layout || [];
    const esperado = layout.slice().sort((a, b) => a - b);
    const pulsados = [];

    api.status(`Empieza por el ${esperado[0]}`);

    root.querySelectorAll(".key").forEach((k) =>
      k.addEventListener("click", () => {
        if (k.disabled) return;
        const n = Number(k.dataset.n);
        if (n !== esperado[pulsados.length]) {
          api.status(`Ese no: tocaba el ${esperado[pulsados.length]}. Vuelve a empezar.`, "bad");
          setTimeout(() => api.reset(), 900);
          return;
        }
        pulsados.push(n);
        k.disabled = true;
        k.classList.add("done");
        if (pulsados.length === esperado.length) api.submit(pulsados);
        else api.status(`Siguiente: ${esperado[pulsados.length]}`);
      })
    );
  }
}

export default KeypadMission;
