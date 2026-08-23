import { MissionModule, escapeHtml } from '../types.js';
import { photoScreen, mountPhoto } from '../photo-capture.js';

// Se dibuja en la pizarra de verdad y se le hace una foto: el modelo de vision
// decide si esta dibujado lo que se pedia. Nada de paint digital.
class DrawMission extends MissionModule {
  static type = "DRAW";
  static metadata = {
    name: "Dibujo", icon: "🎨", defaultInteractive: true, desc: "Dibújalo en la pizarra y hazle una foto.",
  };

  constructor(mission) {
    super(mission);
    this.assignedObject = mission.metadata?.assignedObject || null;
    this.status = mission.status || "PENDING";
  }

  static getConfigFields(config = {}) {
    const objectsStr = Array.isArray(config.drawObjects) ? config.drawObjects.join(", ") : "";
    return `<label style="margin-top:6px">Objetos para dibujar (separados por coma)</label>
      <input class="m-config-draw-objects" placeholder="Objeto 1, Objeto 2" value="${escapeHtml(objectsStr)}" />`;
  }

  static collectConfig(mission, row) {
    const input = row.querySelector(".m-config-draw-objects");
    const config = {};
    if (input && input.value) {
      config.drawObjects = input.value.split(",").map(o => o.trim()).filter(Boolean);
    }
    return config;
  }

  interactiveScreen() {
    return photoScreen(this, `Foto del dibujo: ${escapeHtml(this.assignedObject || "—")}`);
  }

  renderPopupContent() {
    if (this.solved) return `<p class="tiny">Dibujo verificado.</p>`;
    const objeto = this.assignedObject
      ? `<strong>${escapeHtml(this.assignedObject)}</strong>`
      : "lo que te haya tocado";
    return `<p>Dibuja ${objeto} en la pizarra y hazle una foto.</p>
      <p class="tiny">Solo hay una pizarra: espera tu turno si está ocupada.
      Borra el dibujo al terminar.</p>
      <button class="ghost" data-open-photo="${this.id}">📸 Fotografiar la pizarra</button>`;
  }

  mount(ctx) {
    mountPhoto(this, ctx, { facing: "environment" });
  }
}

export default DrawMission;
