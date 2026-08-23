// Linterna del movil.
//
// Se controla con `applyConstraints({advanced:[{torch:true}]})` sobre la pista
// de video de la camara trasera. Funciona en Chrome/Android; iOS Safari NO
// expone la capacidad, asi que hay que degradar sin romper nada.
//
// La preferencia se recuerda: si el escaner de QR toma la camara (el registro
// de camara.js solo permite un dueno), al soltarla se vuelve a encender sola.
import { acquireCamera, releaseCamera, cameraBlockReason } from "./camera.js";

let quiere = false; // el jugador ha pedido linterna
let propia = null; // stream que mantenemos solo para alumbrar

export function torchWanted() {
  return quiere;
}

export function torchAvailable() {
  return cameraBlockReason() === null;
}

// ¿La camara de este movil tiene linterna controlable?
export function trackHasTorch(stream) {
  try {
    const t = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    if (!t || !t.getCapabilities) return false;
    return !!t.getCapabilities().torch;
  } catch (e) {
    return false;
  }
}

export async function applyTorch(stream, on) {
  try {
    const t = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    if (!t || !t.applyConstraints) return false;
    await t.applyConstraints({ advanced: [{ torch: !!on }] });
    return true;
  } catch (e) {
    return false;
  }
}

// Enciende/apaga la linterna "de partida", la que se queda puesta.
// Devuelve { ok } o { ok:false, reason }.
export async function setGameTorch(on) {
  if (!on) {
    quiere = false;
    if (propia) await applyTorch(propia, false);
    releaseCamera("torch");
    propia = null;
    return { ok: true };
  }

  const bloqueo = cameraBlockReason();
  if (bloqueo) return { ok: false, reason: bloqueo };

  try {
    const stream = await acquireCamera("torch", {
      constraints: { video: { facingMode: { ideal: "environment" } }, audio: false },
      onRelease: () => {
        propia = null;
      },
    });
    propia = stream;
    if (!trackHasTorch(stream)) {
      releaseCamera("torch");
      propia = null;
      return { ok: false, reason: "NO_TORCH" };
    }
    const ok = await applyTorch(stream, true);
    if (!ok) {
      releaseCamera("torch");
      propia = null;
      return { ok: false, reason: "NO_TORCH" };
    }
    quiere = true;
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: "NO_CAMERA" };
  }
}

export function torchErrorMessage(reason) {
  switch (reason) {
    case "NO_TORCH":
      return "Este móvil no deja controlar la linterna desde el navegador (en iPhone no se puede).";
    case "INSECURE_CONTEXT":
      return "La cámara está bloqueada: entra por el enlace https del anfitrión.";
    case "NO_CAMERA":
    case "NO_API":
      return "No se ha podido acceder a la cámara.";
    default:
      return "No se ha podido encender la linterna.";
  }
}

// La usa el escaner (o la camara de foto) al soltar la camara: si el jugador
// tenia la linterna puesta, se vuelve a encender sin que tenga que acordarse.
export function restoreGameTorch() {
  if (!quiere) return;
  propia = null;
  setGameTorch(true).catch(() => {});
}

// camera.js suelta el hardware al ocultarse la pagina (bloquear el movil o
// cambiar de app). Al volver se recupera la linterna: si no, el boton diria
// "Apagar" con la luz apagada.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && quiere && !propia) restoreGameTorch();
});
