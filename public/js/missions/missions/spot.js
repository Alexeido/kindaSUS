import { MinigameModule } from "../minigame.js";

// El unico cuya respuesta el servidor guarda de verdad: el cliente manda un
// indice y el servidor sabe cual era el bueno.
class SpotMission extends MinigameModule {
  static type = "SPOT";
  static metadata = { name: "Encuentra el distinto", icon: "🔍", defaultInteractive: true, desc: "Encuentra el símbolo distinto de la cuadrícula.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Casillas (9-36)</label>
      <input class="m-config-size" type="number" min="9" max="36" value="${config.size || 25}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-size");
    return v && v.value ? { size: Number(v.value) } : {};
  }

  get openLabel() {
    return "🔍 Analizar la muestra";
  }
  gameTitle() {
    return "¿Cuál es distinto?";
  }

  gameBody() {
    const grid = this.metadata.grid || [];
    const cols = Math.ceil(Math.sqrt(grid.length));
    return `
      <div class="spot-grid" style="grid-template-columns:repeat(${cols},1fr)">
        ${grid.map((s, i) => `<button class="spot-cell" data-i="${i}">${s}</button>`).join("")}
      </div>`;
  }

  setup(root, api) {
    api.status("Uno de ellos no es igual que los demás.");
    root.querySelectorAll(".spot-cell").forEach((c) =>
      c.addEventListener("click", () => {
        api.submit({ index: Number(c.dataset.i) });
      })
    );
  }
}

export default SpotMission;
