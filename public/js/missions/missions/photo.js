import { MissionModule, escapeHtml } from '../types.js';
import { photoScreen, mountPhoto } from '../photo-capture.js';

class PhotoMission extends MissionModule {
  static type = "PHOTO";
  static metadata = {
    name: "Foto", icon: "📸", defaultInteractive: true, desc: "Haz una foto en la que aparezca lo que te ha tocado.",
  };

  constructor(mission) {
    super(mission);
    this.assignedObject = mission.metadata?.assignedObject || null;
    this.status = mission.status || "PENDING";
  }

  static getConfigFields(config = {}) {
    const objectsStr = Array.isArray(config.photoObjects) ? config.photoObjects.join(", ") : "";
    return `<label style="margin-top:6px">Objetos para foto (separados por coma)</label>
      <input class="m-config-photo-objects" placeholder="Objeto 1, Objeto 2" value="${escapeHtml(objectsStr)}" />`;
  }

  static collectConfig(mission, row) {
    const input = row.querySelector(".m-config-photo-objects");
    const config = {};
    if (input && input.value) {
      config.photoObjects = input.value.split(",").map(o => o.trim()).filter(Boolean);
    }
    return config;
  }

  interactiveScreen() {
    return photoScreen(this, `Foto con: ${escapeHtml(this.assignedObject || "—")}`);
  }

  renderPopupContent() {
    if (!this.assignedObject) {
      return `<p class="tiny">Esta misión no tiene objeto asignado: el anfitrión debe
        rellenar la lista de objetos en la configuración.</p>`;
    }
    return `<p>Hazte una foto en la que aparezca:
      <strong>${escapeHtml(this.assignedObject)}</strong></p>
      <p class="tiny">La foto la revisa el sistema: si no aparece, no cuenta.</p>
      <button class="ghost" data-open-photo="${this.id}">📸 Abrir cámara</button>`;
  }

  mount(ctx) {
    mountPhoto(this, ctx, { facing: "environment" });
  }
}

export default PhotoMission;
