// Lector NFC (Web NFC, solo Chrome en Android). Sesion por llamada y
// AbortController: sin eso, dos lecturas concurrentes huerfanaban la primera
// y cancelar el modal dejaba la radio escaneando.

let session = null;

function codeErr(code, msg) {
  const e = new Error(msg || code);
  e.code = code;
  return e;
}

function buildModal() {
  let modal = document.getElementById("nfc-reader-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "nfc-reader-modal";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="card" style="max-width:320px;position:relative">
      <button class="ghost" id="nfc-close" style="
        position:absolute;top:8px;right:8px;width:32px;height:32px;
        border-radius:50%;background:var(--impostor);color:#fff;
        font-weight:800;padding:0;line-height:32px">&times;</button>
      <h3 id="nfc-title" style="margin-right:40px">Lector NFC</h3>
      <p id="nfc-status" style="font-size:0.9rem;margin:10px 0"></p>
      <button class="good" id="nfc-retry-btn" style="width:100%;margin-top:10px;display:none">
        Reintentar
      </button>
      <button class="ghost tiny" id="nfc-manual-btn" style="display:none">
        Introducir codigo manualmente
      </button>
    </div>`;
  document.body.appendChild(modal);
  return modal;
}

function settle(err, value) {
  const s = session;
  if (!s || s.done) return;
  s.done = true;
  session = null;
  try {
    s.abort.abort();
  } catch (e) {}
  const modal = document.getElementById("nfc-reader-modal");
  if (modal) modal.classList.add("hidden");
  if (err) s.reject(err);
  else s.resolve(value);
}

export function cancelNFCRead(reason) {
  if (session) settle(codeErr(reason || "CANCELLED"));
}

export function isNFCSupported() {
  return "NDEFReader" in window;
}

export function startNFCRead(opts = {}) {
  if (session) return Promise.reject(codeErr("BUSY"));

  const modal = buildModal();
  const status = modal.querySelector("#nfc-status");
  const retryBtn = modal.querySelector("#nfc-retry-btn");
  const manualBtn = modal.querySelector("#nfc-manual-btn");

  modal.querySelector("#nfc-title").textContent = opts.title || "Lector NFC";
  retryBtn.style.display = "none";
  manualBtn.style.display = "none";
  modal.classList.remove("hidden");

  return new Promise((resolve, reject) => {
    const s = { resolve, reject, done: false, abort: new AbortController() };
    session = s;

    modal.querySelector("#nfc-close").onclick = () => settle(codeErr("CANCELLED"));
    modal.onclick = (e) => {
      if (e.target === modal) settle(codeErr("CANCELLED"));
    };
    if (opts.allowManual !== false && typeof opts.onManual === "function") {
      manualBtn.style.display = "";
      manualBtn.onclick = () => {
        settle(codeErr("MANUAL"));
        opts.onManual();
      };
    }

    if (!isNFCSupported()) {
      status.innerHTML = "NFC no disponible en este navegador.<br>Hace falta Chrome en Android.";
      status.style.color = "var(--impostor)";
      manualBtn.style.display = opts.allowManual === false ? "none" : "";
      // No cerramos: dejamos la puerta abierta a la entrada manual.
      return;
    }

    const attempt = async () => {
      status.textContent = "Acerca la etiqueta al movil...";
      status.style.color = "var(--warn)";
      retryBtn.style.display = "none";
      try {
        const reader = new window.NDEFReader();
        await reader.scan({ signal: s.abort.signal });
        reader.onreading = (event) => {
          // Solo datos planos: un NDEFMessage vivo se serializa como {} al
          // pasar por socket.emit.
          let content = "";
          try {
            const decoder = new TextDecoder();
            for (const record of event.message.records) {
              content = decoder.decode(record.data);
            }
          } catch (e) {}
          status.textContent = "Leido";
          status.style.color = "var(--good)";
          settle(null, { serialNumber: event.serialNumber || "", content });
        };
        reader.onreadingerror = () => {
          status.textContent = "No se ha podido leer la etiqueta. Prueba otra vez.";
          status.style.color = "var(--impostor)";
          retryBtn.style.display = "";
        };
      } catch (error) {
        status.textContent = "Error: " + (error && error.message ? error.message : error);
        status.style.color = "var(--impostor)";
        retryBtn.style.display = "";
        if (opts.allowManual !== false) manualBtn.style.display = "";
      }
    };

    retryBtn.onclick = attempt;
    attempt();
  });
}
