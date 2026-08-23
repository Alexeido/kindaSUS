export function render(ctx) {
  // Durante la reunion lobbyView sí manda `alive` de todos, así que se cruza
  // con la lista del servidor: un muerto no puede aparecer como opción de voto
  // aunque la lista de la reunión anterior se hubiera quedado pegada.
  const room = ctx.room || {};
  const muertos = new Set(
    (room.players || []).filter((p) => p.alive === false).map((p) => p.id)
  );
  const players = (ctx.meetingPlayers || []).filter((p) => !muertos.has(p.id));

  const me = ctx.me || {};
  const estoyMuerto = me.alive === false;

  // For UI: "skip" represents skip vote, playerId for player vote, undefined = no vote yet
  // meetingVote: undefined=none, "skip"=skip, string=playerId
  const sel = ctx._vote || ctx.meetingVote;
  const voting = ctx.meetingPhase === "voting";

  const opts = players
    .map(
      (p) => `
      <div class="vote-option ${sel === p.id ? "sel" : ""}" data-target="${p.id}">
        <span>${escapeHtml(p.name)}</span>
        <span class="vote-tag">✔</span>
      </div>`
    )
    .join("");
  const skip = `
    <div class="vote-option ${sel === "skip" ? "sel" : ""}" data-target="skip">
      <span>Saltar (no votar)</span>
      <span class="vote-tag">↺</span>
    </div>`;

  // Los que han caído DESDE la reunión anterior: el momento de "ostiaaa".
  const nuevos = ctx.meetingRevealed || [];
  const aviso = nuevos.length
    ? `<div class="deaths-flash">
         <div class="tiny">HAN MUERTO</div>
         <div class="deaths-names">${nuevos.map(escapeHtml).join(" · ")}</div>
         ${
           ctx.meetingFound
             ? `<p class="tiny">${escapeHtml(ctx.meetingReporter || "Alguien")} encontró a
                ${escapeHtml(ctx.meetingFound)}</p>`
             : ""
         }
       </div>`
    : "";

  // Todos los que ya se sabe que están muertos.
  const muertosConocidos = (ctx.me && ctx.me.deadKnown) || room.deadKnown || [];
  const listaMuertos = muertosConocidos.length
    ? `<div class="card">
         <h3>☠️ Muertos (${muertosConocidos.length})</h3>
         <ul class="dead-list">
           ${muertosConocidos.map((p) => `<li>☠️ ${escapeHtml(p.name)}</li>`).join("")}
         </ul>
       </div>`
    : "";

  // Gather phase: meeting is open but the admin hasn't started the timed vote yet.
  if (!voting) {
    return `
      <h1>🚨 Reunión</h1>
      ${aviso}
      <p class="sub">Todos se reúnen. El anfitrión iniciará la votación.</p>
      ${listaMuertos}
      ${
        ctx.isAdmin
          ? `<div class="card center">
               <button class="good" id="btn-start-voting">▶ Iniciar votación (empieza la cuenta atrás)</button>
             </div>`
          : `<div class="card center"><p class="countdown">Esperando al anfitrión…</p></div>`
      }
    `;
  }

  // Un fantasma no vota. El servidor ya lo rechazaba, pero en silencio: la
  // pantalla decía "voto registrado" y parecía que sí contaba.
  if (estoyMuerto) {
    return `
      <h1>🚨 Reunión</h1>
      <p class="sub">Debate y vota. El voto se revela al final.</p>
      <div class="card center">
        <div class="countdown" id="cd">--</div>
      </div>
      <div class="card center">
        <div class="banner crew">👻 Estás muerto</div>
        <p class="tiny">Puedes escuchar la reunión, pero no votar ni hablar.</p>
      </div>
    `;
  }

  return `
    <h1>🚨 Reunión</h1>
    <p class="sub">Debate y vota. El voto se revela al final.</p>
    <div class="card center">
      <div class="countdown" id="cd">--</div>
    </div>
    <div class="card">
      <h3>Vota a un jugador</h3>
      ${opts || `<p class="tiny">No queda nadie a quien votar.</p>`}
      ${skip}
      <p id="vote-status" class="tiny center"></p>
    </div>
  `;
}

export function mount(ctx) {
  const socket = ctx.socket;
  const voting = ctx.meetingPhase === "voting";

  const startBtn = document.getElementById("btn-start-voting");
  if (startBtn) {
    startBtn.addEventListener("click", () => {
      socket.emit("admin:startVoting", { code: ctx.code, adminToken: ctx.adminToken });
    });
    return; // nothing else to wire in gather phase
  }

  if (!voting) return;
  // Los muertos no tienen nada que cablear: su pantalla no lleva opciones.
  if ((ctx.me || {}).alive === false) return;

  // Restore vote state from server as source of truth (for reconnects)
  // meetingVote: undefined=none, "skip"=skip, string=playerId
  if (ctx.meetingVote !== undefined) {
    const sel = ctx.meetingVote;
    ctx._vote = sel;
    const status = document.getElementById("vote-status");
    if (status) status.textContent = "Voto registrado. Puedes cambiarlo.";
    document.querySelectorAll(".vote-option").forEach((x) => {
      x.classList.toggle("sel", x.dataset.target === sel);
    });
  }

  document.querySelectorAll(".vote-option").forEach((el) => {
    el.addEventListener("click", () => {
      const t = el.dataset.target === "skip" ? null : el.dataset.target;
      ctx._vote = el.dataset.target;
      document
        .querySelectorAll(".vote-option")
        .forEach((x) => x.classList.toggle("sel", x === el));
      socket.emit("meeting:vote", {
        code: ctx.code,
        sessionToken: ctx.sessionToken,
        targetPlayerId: t,
      });
      document.getElementById("vote-status").textContent = "Voto registrado. Puedes cambiarlo.";
    });
  });

  // Countdown uses the server's absolute endsAt, so late joiners stay in sync.
  const endsAt = ctx.meetingEndsAt || Date.now() + 120000;
  const cd = document.getElementById("cd");
  const update = () => {
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    if (cd) cd.textContent = `${left}s restantes`;
  };
  update();
  const t = setInterval(update, 500);
  ctx.timers.push(t);
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
