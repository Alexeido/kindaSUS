// Registro de camara con un unico dueno en toda la app.
// Nadie mas debe llamar a getUserMedia: si dos sitios abren la camara a la vez
// Android devuelve NotReadableError y iOS se queda con el video en negro.

let owner = null;
let stream = null;
let ephemeral = false;
const releaseHandlers = new Map(); // ownerId -> callback

export function isCameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

// null si todo bien, o el motivo por el que la camara no va a funcionar.
export function cameraBlockReason() {
  if (!window.isSecureContext) return "INSECURE_CONTEXT";
  if (!isCameraSupported()) return "NO_API";
  return null;
}

export function getActiveOwner() {
  return owner;
}

// El dueno anterior recibe su callback de liberacion para que cierre su UI.
export function releaseCamera(ownerId) {
  if (ownerId && owner && ownerId !== owner) return;
  if (stream) {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch (e) {}
    });
  }
  const prev = owner;
  stream = null;
  owner = null;
  ephemeral = false;
  if (prev) {
    const cb = releaseHandlers.get(prev);
    releaseHandlers.delete(prev);
    if (cb) {
      try {
        cb();
      } catch (e) {}
    }
  }
}

// Libera solo a los duenos cuyo <video> vive dentro de #app y por tanto muere
// en el siguiente render(). El escaner cuelga de document.body y no es efimero.
export function releaseEphemeral() {
  if (ephemeral) releaseCamera();
}

export async function acquireCamera(ownerId, opts = {}) {
  const reason = cameraBlockReason();
  if (reason) {
    const err = new Error(reason);
    err.code = reason;
    throw err;
  }
  // Siempre uno solo: reclamamos el hardware pase lo que pase.
  releaseCamera();

  const constraints = opts.constraints || {
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  };

  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    if (e && (e.name === "NotReadableError" || e.name === "TrackStartError")) {
      // Android tarda un poco en soltar la camara de verdad.
      await new Promise((r) => setTimeout(r, 250));
      s = await navigator.mediaDevices.getUserMedia(constraints);
    } else {
      throw e;
    }
  }

  owner = ownerId;
  stream = s;
  ephemeral = !!opts.ephemeral;
  if (opts.onRelease) releaseHandlers.set(ownerId, opts.onRelease);
  return s;
}

// Traduce las excepciones de getUserMedia a codigos estables.
export function cameraErrorCode(e) {
  if (!e) return "NO_CAMERA";
  if (e.code) return e.code;
  switch (e.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "PERMISSION_DENIED";
    case "NotFoundError":
    case "OverconstrainedError":
      return "NO_CAMERA";
    case "NotReadableError":
    case "TrackStartError":
      return "BUSY";
    default:
      return "NO_CAMERA";
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseCamera();
});
window.addEventListener("pagehide", () => releaseCamera());
window.addEventListener("beforeunload", () => releaseCamera());
