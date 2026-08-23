// Selector de ubicacion sobre el mapa. Lo usan las misiones y los puntos de
// sabotaje. Modal singleton colgado de document.body: render() reemplaza #app
// entero y se llevaria por delante cualquier cosa que viviera dentro.

let session = null;

function build() {
  let modal = document.getElementById("mappick-modal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "mappick-modal";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="card map-pick">
      <button class="modal-x" id="mp-cancel">&times;</button>
      <h3 id="mp-title">Ubicar en el mapa</h3>
      <p class="tiny" id="mp-help">Toca el punto del mapa donde está.</p>
      <div class="map-toolbar">
        <button class="zoom-btn" id="mp-out">−</button>
        <span id="mp-zoom">100%</span>
        <button class="zoom-btn" id="mp-in">+</button>
        <button class="zoom-btn" id="mp-reset">↺</button>
      </div>
      <div class="map-scroll" id="mp-scroll">
        <div class="map-stage" id="mp-stage">
          <img id="mp-img" alt="mapa" />
        </div>
      </div>
      <p class="tiny center" id="mp-coords"></p>
      <div class="btn-row">
        <button class="ghost btn-sm" id="mp-clear">Quitar del mapa</button>
        <button class="good btn-sm" id="mp-ok">Guardar</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  return modal;
}

function close(result) {
  const s = session;
  if (!s) return;
  session = null;
  document.getElementById("mappick-modal")?.classList.add("hidden");
  s.resolve(result);
}

/**
 * @returns Promise<{mapX,mapY} | null | undefined>
 *   {x,y} = ubicado · null = quitar del mapa · undefined = cancelado
 */
export function openMapPicker({ title, mapUrl, current, others = [] }) {
  const modal = build();
  const img = modal.querySelector("#mp-img");
  const stage = modal.querySelector("#mp-stage");
  const coords = modal.querySelector("#mp-coords");
  const help = modal.querySelector("#mp-help");

  modal.querySelector("#mp-title").textContent = title || "Ubicar en el mapa";

  if (!mapUrl) {
    help.textContent = "Todavía no hay mapa. Súbelo en la sección Mapa.";
  } else {
    help.textContent = "Toca el punto del mapa donde está.";
  }
  img.src = mapUrl || "/maps/placeholder.png";

  // Pines de los demas puntos, como referencia.
  stage.querySelectorAll(".pin").forEach((p) => p.remove());
  for (const o of others) {
    if (o.mapX == null || o.mapY == null) continue;
    const el = document.createElement("span");
    el.className = "pin pin-other";
    el.style.left = o.mapX * 100 + "%";
    el.style.top = o.mapY * 100 + "%";
    el.innerHTML = `<i>${String(o.name || "").slice(0, 18)}</i>`;
    stage.appendChild(el);
  }

  const self = document.createElement("span");
  self.className = "pin pin-self";
  stage.appendChild(self);

  let picked = current && current.mapX != null ? { ...current } : null;
  const paint = () => {
    if (picked) {
      self.style.left = picked.mapX * 100 + "%";
      self.style.top = picked.mapY * 100 + "%";
      self.classList.remove("hidden");
      coords.textContent = "Ubicado. Pulsa Guardar para confirmar.";
    } else {
      self.classList.add("hidden");
      coords.textContent = "Sin ubicar.";
    }
  };
  paint();

  let scale = 1;
  const applyZoom = () => {
    stage.style.width = scale * 100 + "%";
    modal.querySelector("#mp-zoom").textContent = Math.round(scale * 100) + "%";
  };
  scale = 1;
  applyZoom();

  modal.classList.remove("hidden");

  return new Promise((resolve) => {
    session = { resolve };

    modal.querySelector("#mp-in").onclick = () => { scale = Math.min(4, scale + 0.5); applyZoom(); };
    modal.querySelector("#mp-out").onclick = () => { scale = Math.max(1, scale - 0.5); applyZoom(); };
    modal.querySelector("#mp-reset").onclick = () => { scale = 1; applyZoom(); };
    modal.querySelector("#mp-cancel").onclick = () => close(undefined);
    modal.onclick = (e) => { if (e.target === modal) close(undefined); };
    modal.querySelector("#mp-clear").onclick = () => close(null);
    modal.querySelector("#mp-ok").onclick = () => close(picked || null);

    // Distinguir un toque de un arrastre: sin esto, desplazar un mapa con zoom
    // movería la misión de sitio sin querer.
    let down = null;
    img.onpointerdown = (e) => {
      down = { x: e.clientX, y: e.clientY, t: Date.now() };
    };
    img.onpointerup = (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const held = Date.now() - down.t;
      down = null;
      if (moved > 10 || held > 600) return; // era un arrastre

      const r = img.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const clamp = (v) => Math.max(0, Math.min(1, v));
      picked = {
        mapX: Math.round(clamp((e.clientX - r.left) / r.width) * 10000) / 10000,
        mapY: Math.round(clamp((e.clientY - r.top) / r.height) * 10000) / 10000,
      };
      paint();
    };
  });
}
