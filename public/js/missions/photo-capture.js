// Captura de foto + subida al servidor, que la valida con el modelo de vision.
// Compartido por PHOTO ("sal en una foto con X") y DRAW ("dibuja X en la pizarra
// y hazle una foto"): la mecanica es la misma, solo cambia el enunciado.
import { acquireCamera, releaseCamera, cameraBlockReason, cameraErrorCode } from "../camera.js";
import { restoreGameTorch } from "../torch.js";

const MAX_EDGE = 1024; // suficiente para el modelo y no revienta la subida

function toast(msg, ms) {
  if (window.AU && window.AU.toast) window.AU.toast(msg, ms);
}

// Ids con sufijo por mision: dos misiones de foto en la misma partida generaban
// ids duplicados y la segunda se quedaba inalcanzable.
export function photoScreen(mission, title) {
  const id = mission.id;
  return `
    <div id="photo-modal-${id}" class="modal hidden">
      <div class="card" style="position:relative;max-width:360px">
        <button class="ghost" data-photo-close="${id}" style="
          position:absolute;top:8px;right:8px;width:32px;height:32px;
          border-radius:50%;background:var(--impostor);color:#fff;
          font-weight:800;padding:0;line-height:32px">&times;</button>
        <h3 style="margin-right:40px">${title}</h3>
        <video id="photo-preview-${id}" playsinline muted style="
          width:100%;background:#000;border-radius:8px"></video>
        <div class="row" style="margin-top:10px">
          <button class="ghost" data-photo-flip="${id}">🔄 Cámara</button>
          <button class="good" data-photo-take="${id}">📸 Tomar foto</button>
        </div>
        <p class="tiny center" data-photo-status="${id}" style="min-height:1.2em"></p>
      </div>
    </div>`;
}

export function mountPhoto(mission, ctx, { facing = "environment" } = {}) {
  const id = mission.id;
  const modal = document.getElementById(`photo-modal-${id}`);
  if (!modal) return;
  const video = document.getElementById(`photo-preview-${id}`);
  const status = modal.querySelector(`[data-photo-status="${id}"]`);
  let currentFacing = facing;

  const setStatus = (msg, color) => {
    if (!status) return;
    status.textContent = msg || "";
    status.style.color = color || "";
  };

  const close = () => {
    releaseCamera("photo");
    restoreGameTorch(); // la foto le habia robado la camara a la linterna
    modal.classList.add("hidden");
    setStatus("");
  };

  const open = async () => {
    const blocked = cameraBlockReason();
    if (blocked) {
      toast(
        blocked === "INSECURE_CONTEXT"
          ? "La cámara está bloqueada: entra por el enlace https del anfitrión."
          : "No hay cámara disponible en este dispositivo."
      );
      return;
    }
    modal.classList.remove("hidden");
    setStatus("");
    try {
      const stream = await acquireCamera("photo", {
        constraints: { video: { facingMode: { ideal: currentFacing } }, audio: false },
        ephemeral: true, // su <video> vive dentro de #app y muere en cada render
        onRelease: () => modal.classList.add("hidden"),
      });
      video.srcObject = stream;
      await video.play();
    } catch (e) {
      setStatus("No se ha podido abrir la cámara.", "var(--impostor)");
      toast(cameraErrorCode(e) === "PERMISSION_DENIED"
        ? "Has denegado el permiso de cámara."
        : "No se ha podido abrir la cámara.");
    }
  };

  modal.querySelector(`[data-photo-close="${id}"]`)?.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  modal.querySelector(`[data-photo-flip="${id}"]`)?.addEventListener("click", async () => {
    currentFacing = currentFacing === "environment" ? "user" : "environment";
    await open();
  });

  modal.querySelector(`[data-photo-take="${id}"]`)?.addEventListener("click", async () => {
    if (!video.videoWidth) return setStatus("Espera a que enfoque…");
    const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);

    setStatus("Comprobando la foto…", "var(--warn)");
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.75));
    if (!blob) return setStatus("No se ha podido procesar la foto.", "var(--impostor)");

    const fd = new FormData();
    fd.append("photo", blob, "foto.jpg");
    fd.append("code", ctx.code);
    fd.append("sessionToken", ctx.sessionToken);
    fd.append("missionId", id);

    try {
      const res = await fetch("/api/photo", { method: "POST", body: fd });
      const data = await res.json();
      if (data.error) {
        setStatus(data.error, "var(--impostor)");
        return;
      }
      if (!data.ok) {
        setStatus(data.reason || "No cuela, inténtalo otra vez.", "var(--impostor)");
        return;
      }
      setStatus("¡Aceptada!", "var(--good)");
      releaseCamera("photo");
      setTimeout(() => {
        modal.classList.add("hidden");
        document.getElementById(`mission-modal-${id}`)?.classList.add("hidden");
        toast(data.pendingScan ? "Foto validada. Escanea la estación al salir." : "Misión completada.");
      }, 900);
    } catch (e) {
      setStatus("No se ha podido contactar con el servidor.", "var(--impostor)");
    }
  });

  document.querySelector(`[data-open-photo="${id}"]`)?.addEventListener("click", open);
}
