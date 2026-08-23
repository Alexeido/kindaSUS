import { MinigameModule } from "../minigame.js";

// La tarjeta: deslizar de izquierda a derecha ni muy rapido ni muy lento.
// El servidor decide cual es la velocidad buena y cuanto margen hay.
class SwipeMission extends MinigameModule {
  static type = "SWIPE";
  static metadata = { name: "Pasar la tarjeta", icon: "💳", defaultInteractive: true, desc: "Desliza la tarjeta a la velocidad justa.",
  };

  get openLabel() {
    return "💳 Sacar la tarjeta";
  }
  gameTitle() {
    return "Pasa la tarjeta";
  }

  gameBody() {
    return `
      <div class="swipe-rail" id="sw-rail-${this.id}">
        <div class="swipe-card" id="sw-card-${this.id}">💳</div>
      </div>
      <p class="tiny center">Arrastra la tarjeta de izquierda a derecha, de un tirón.</p>`;
  }

  setup(root, api) {
    const rail = root.querySelector(".swipe-rail");
    const card = root.querySelector(".swipe-card");
    let dragging = false;
    let t0 = 0;
    let startX = 0;

    const anchoUtil = () => rail.clientWidth - card.offsetWidth;

    const reset = () => {
      card.style.transform = "translateX(0px)";
      dragging = false;
    };

    card.addEventListener("pointerdown", (e) => {
      dragging = true;
      t0 = performance.now();
      startX = e.clientX;
      card.setPointerCapture(e.pointerId);
      api.status("");
    });

    card.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = Math.max(0, Math.min(anchoUtil(), e.clientX - startX));
      card.style.transform = `translateX(${dx}px)`;
    });

    const soltar = (e) => {
      if (!dragging) return;
      dragging = false;
      const dx = Math.max(0, Math.min(anchoUtil(), e.clientX - startX));
      const completo = dx >= anchoUtil() * 0.92;
      const ms = performance.now() - t0;
      if (!completo) {
        api.status("Hasta el final, sin soltar.", "bad");
        reset();
        return;
      }
      const objetivo = this.metadata.targetMs || 900;
      // Pista util: el juego original no la da, pero aqui evita la frustracion.
      if (ms < objetivo - (this.metadata.tolerance || 320)) api.status("Demasiado rápido.", "bad");
      else if (ms > objetivo + (this.metadata.tolerance || 320)) api.status("Demasiado lento.", "bad");
      api.submit({ ms: Math.round(ms) });
      setTimeout(reset, 400);
    };

    card.addEventListener("pointerup", soltar);
    card.addEventListener("pointercancel", () => reset());
  }
}

export default SwipeMission;
