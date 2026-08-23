import { MinigameModule, escapeHtml } from "../minigame.js";

const HEX = { R: "#ef476f", B: "#4cc9f0", Y: "#ffd166", G: "#06d6a0", P: "#b388ff", O: "#ff9f45" };

class WiringMission extends MinigameModule {
  static type = "WIRING";
  static metadata = { name: "Cables", icon: "🔌", defaultInteractive: true, desc: "Une cada cable con el de su color.",
  };

  static getConfigFields(config = {}) {
    return `<label style="margin-top:6px">Número de cables (3-6)</label>
      <input class="m-config-wires" type="number" min="3" max="6" value="${config.wires || 4}" />`;
  }
  static collectConfig(mission, row) {
    const v = row.querySelector(".m-config-wires");
    return v && v.value ? { wires: Number(v.value) } : {};
  }

  get openLabel() {
    return "🔌 Abrir los cables";
  }
  gameTitle() {
    return "Une cada cable con su color";
  }

  gameBody() {
    const left = this.metadata.left || [];
    const right = this.metadata.right || [];
    const row = (c, i, side) =>
      `<div class="wire-node" data-side="${side}" data-i="${i}"
         style="background:${HEX[c] || "#888"}"></div>`;
    return `
      <div class="wiring">
        <div class="wire-col">${left.map((c, i) => row(c, i, "L")).join("")}</div>
        <svg class="wire-svg" id="wire-svg-${this.id}"></svg>
        <div class="wire-col">${right.map((c, i) => row(c, i, "R")).join("")}</div>
      </div>
      <p class="tiny center">Arrastra de un lado al otro.</p>`;
  }

  setup(root, api) {
    const left = this.metadata.left || [];
    const svg = root.querySelector("svg");
    const links = new Array(left.length).fill(null);
    let from = null;

    const centerOf = (el) => {
      const r = el.getBoundingClientRect();
      const b = svg.getBoundingClientRect();
      return { x: r.left + r.width / 2 - b.left, y: r.top + r.height / 2 - b.top };
    };

    const redraw = (preview) => {
      svg.innerHTML = "";
      const draw = (a, b, color) => {
        const l = document.createElementNS("http://www.w3.org/2000/svg", "line");
        l.setAttribute("x1", a.x); l.setAttribute("y1", a.y);
        l.setAttribute("x2", b.x); l.setAttribute("y2", b.y);
        l.setAttribute("stroke", color);
        l.setAttribute("stroke-width", "6");
        l.setAttribute("stroke-linecap", "round");
        svg.appendChild(l);
      };
      links.forEach((j, i) => {
        if (j == null) return;
        const a = root.querySelector(`[data-side="L"][data-i="${i}"]`);
        const b = root.querySelector(`[data-side="R"][data-i="${j}"]`);
        if (a && b) draw(centerOf(a), centerOf(b), HEX[left[i]] || "#888");
      });
      if (preview) draw(preview.a, preview.b, preview.color);
    };

    const nodes = root.querySelectorAll(".wire-node");
    nodes.forEach((n) => {
      n.addEventListener("pointerdown", (e) => {
        if (n.dataset.side !== "L") return;
        e.preventDefault();
        from = Number(n.dataset.i);
        n.setPointerCapture(e.pointerId);
      });
      n.addEventListener("pointermove", (e) => {
        if (from == null) return;
        const b = svg.getBoundingClientRect();
        const a = root.querySelector(`[data-side="L"][data-i="${from}"]`);
        redraw({ a: centerOf(a), b: { x: e.clientX - b.left, y: e.clientY - b.top }, color: HEX[left[from]] });
      });
      n.addEventListener("pointerup", (e) => {
        if (from == null) return;
        const target = document.elementFromPoint(e.clientX, e.clientY);
        if (target && target.classList.contains("wire-node") && target.dataset.side === "R") {
          const j = Number(target.dataset.i);
          // Un conector derecho solo admite un cable.
          links.forEach((v, k) => { if (v === j) links[k] = null; });
          links[from] = j;
        }
        from = null;
        redraw(null);
        if (links.every((v) => v != null)) api.submit(links);
      });
    });

    redraw(null);
    window.addEventListener("resize", () => redraw(null), { once: true });
  }
}

export default WiringMission;
