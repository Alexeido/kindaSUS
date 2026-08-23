// Punto unico de escaneo fisico. Elige QR o NFC segun el modo de la sala y
// SIEMPRE devuelve un string plano, listo para meter en un socket.emit.
import { startQRRead, isQRSupported, qrUnavailableReason, cancelQRRead } from "./qr-reader.js";
import { startNFCRead, isNFCSupported, cancelNFCRead } from "./nfc-reader.js";

export const SCAN_MODES = { QR: "QR", NFC: "NFC" };

export function roomScanMode(ctx) {
  return (ctx && ctx.room && ctx.room.scanMode) || "QR";
}

// Ojo: NO degradamos de NFC a QR. En una partida NFC los tokens son numeros de
// serie de etiqueta, asi que leer un QR nunca va a coincidir con nada.
export function isScanSupported(ctx) {
  const mode = roomScanMode(ctx);
  if (mode === "NFC") {
    return { ok: isNFCSupported(), mode, reason: isNFCSupported() ? null : "NO_NFC" };
  }
  const reason = qrUnavailableReason();
  return { ok: reason === null, mode, reason };
}

export function cancelScan() {
  cancelQRRead("CANCELLED");
  cancelNFCRead("CANCELLED");
}

export function scanErrorMessage(err) {
  const code = (err && err.code) || "";
  switch (code) {
    case "INSECURE_CONTEXT":
      return "La camara esta bloqueada porque la pagina no es segura. Abre el enlace https del anfitrion.";
    case "PERMISSION_DENIED":
      return "Has denegado el permiso de camara. Habilitalo en los ajustes del navegador.";
    case "NO_CAMERA":
    case "NO_API":
      return "No se ha encontrado camara en este dispositivo.";
    case "BUSY":
      return "La camara esta ocupada. Cierra la otra ventana e intentalo otra vez.";
    case "TIMEOUT":
      return "No se ha leido ningun codigo. Intentalo de nuevo.";
    case "DECODER_LOAD_FAILED":
      return "No se ha podido cargar el lector de QR. Recarga la pagina.";
    case "NO_NFC":
      return "Este movil no puede leer NFC. Hace falta Chrome en Android.";
    case "CANCELLED":
    case "MANUAL":
      return "";
    default:
      return "No se ha podido escanear.";
  }
}

function manualModal(opts = {}) {
  let modal = document.getElementById("scanmanual-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "scanmanual-modal";
    modal.className = "modal hidden";
    modal.innerHTML = `
      <div class="card" style="max-width:320px;position:relative">
        <button class="ghost" id="scanmanual-close" style="
          position:absolute;top:8px;right:8px;width:32px;height:32px;
          border-radius:50%;background:var(--impostor);color:#fff;
          font-weight:800;padding:0;line-height:32px">&times;</button>
        <h3 style="margin-right:40px">Introducir codigo</h3>
        <p class="tiny">Escribe el codigo tal cual aparece.</p>
        <input id="scanmanual-input" type="text" autocomplete="off" autocapitalize="characters" />
        <button class="good" id="scanmanual-ok" style="width:100%;margin-top:10px">Aceptar</button>
      </div>`;
    document.body.appendChild(modal);
  }
  const input = modal.querySelector("#scanmanual-input");
  input.value = "";
  modal.classList.remove("hidden");
  setTimeout(() => input.focus(), 50);

  return new Promise((resolve, reject) => {
    const close = (err, value) => {
      modal.classList.add("hidden");
      modal.onclick = null;
      if (err) reject(err);
      else resolve(value);
    };
    const accept = () => {
      const v = String(input.value || "").trim();
      if (!v) return;
      close(null, v);
    };
    modal.querySelector("#scanmanual-ok").onclick = accept;
    modal.querySelector("#scanmanual-close").onclick = () => {
      const e = new Error("CANCELLED");
      e.code = "CANCELLED";
      close(e);
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") accept();
    };
    modal.onclick = (e) => {
      if (e.target === modal) {
        const err = new Error("CANCELLED");
        err.code = "CANCELLED";
        close(err);
      }
    };
  });
}

export function promptManualToken(opts = {}) {
  return manualModal(opts);
}

// opts: { title, hint, expect, timeoutMs, allowManual }
export function scanToken(ctx, opts = {}) {
  const mode = roomScanMode(ctx);
  const allowManual = opts.allowManual !== false;

  let manualRequested = false;
  const inner = { onManual: () => { manualRequested = true; }, allowManual };

  const validate =
    opts.expect != null
      ? (text) =>
          String(text).trim() === String(opts.expect).trim() ||
          "Ese no es el codigo de esta tarea"
      : opts.validate;

  const check = (v) => {
    if (!validate) return v;
    const ok = validate(v);
    if (ok !== true) {
      const e = new Error("MISMATCH");
      e.code = "MISMATCH";
      e.message = typeof ok === "string" ? ok : "Codigo incorrecto";
      throw e;
    }
    return v;
  };

  const run =
    mode === "NFC"
      ? startNFCRead({ ...opts, ...inner })
          .then((data) => String((data && (data.content || data.serialNumber)) || "").trim())
          .then(check) // en QR la validacion va dentro del bucle de lectura
      : startQRRead({ ...opts, ...inner, validate });

  return run.catch((err) => {
    if (manualRequested || (err && err.code === "MANUAL")) {
      return promptManualToken(opts).then(check);
    }
    throw err;
  });
}
