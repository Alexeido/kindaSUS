import { MissionModule, escapeHtml } from '../types.js';
import { photoScreen, mountPhoto } from '../photo-capture.js';

// Prueba libre verificada por IA. El anfitrión escribe con sus palabras qué se
// le pide al jugador y qué tiene que comprobar el modelo; el jugador ve ese
// texto, hace la foto y el modelo decide.
class AiMission extends MissionModule {
  static type = "AI";
  static metadata = {
    name: "Foto verificada por IA",
    icon: "🤖",
    defaultInteractive: true,
    desc: "Haz la foto que se te pide.",
  };

  constructor(mission) {
    super(mission);
    this.aiPrompt = (mission.config && mission.config.aiPrompt) || "";
  }

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Qué se le pide y qué debe verificar la IA</label>
      <textarea class="m-config-aiprompt" rows="4"
        placeholder="Ej: Haz una foto en la que salga un gato. Verifica que aparece un gato de verdad, no un dibujo.">${escapeHtml(
          config.aiPrompt || ""
        )}</textarea>
      <p class="tiny">Escríbelo como si se lo explicaras a una persona. El jugador
      verá este texto y la IA recibirá su foto junto con él.</p>`;
  }

  static collectConfig(mission, row) {
    const t = row.querySelector(".m-config-aiprompt");
    return t && t.value.trim() ? { aiPrompt: t.value.trim() } : {};
  }

  interactiveScreen() {
    return photoScreen(this, "Haz la foto");
  }

  renderPopupContent() {
    if (this.solved) return `<p class="tiny">Foto verificada ✅</p>`;
    if (!this.aiPrompt) {
      return `<p class="tiny">Esta misión no tiene instrucciones: el anfitrión debe
        escribir qué hay que fotografiar.</p>`;
    }
    return `<div class="ai-brief">${escapeHtml(this.aiPrompt)}</div>
      <p class="tiny">La foto la revisa la IA. Si no cuadra, te dirá por qué.</p>
      <button class="ghost" data-open-photo="${this.id}">📸 Abrir cámara</button>`;
  }

  mount(ctx) {
    mountPhoto(this, ctx, { facing: "environment" });
  }
}

export default AiMission;
