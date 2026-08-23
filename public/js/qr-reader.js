// Lector de QR por camara. Modal singleton colgado de document.body: render()
// reemplaza #app entero en cada room:state y arrancaria el <video> a media captura.
// Prefijo qrscan- para no chocar con el #qr-modal del enlace de union (lobby.js).
import { acquireCamera, releaseCamera, cameraBlockReason, cameraErrorCode } from "./camera.js";
import { applyTorch, trackHasTorch, torchWanted, restoreGameTorch } from "./torch.js";

const DECODE_INTERVAL_MS = 100; // ~10 fps, suficiente y no compite con el pintado
const MAX_EDGE = 480; // lado mayor del frame a decodificar

let session = null;
let jsqrPromise = null;
let nativeDetector = null;
let nativeChecked = false;

function codeErr(code, msg) {
  const e = new Error(msg || code);
  e.code = code;
  return e;
}

function ensureJsQR() {
  if (window.jsQR) return Promise.resolve();
  if (jsqrPromise) return jsqrPromise;
  jsqrPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    // Relativa al modulo para heredar el prefijo de version.
    s.src = new URL("./vendor/jsQR.js", import.meta.url).href;
    s.onload = () =>
      window.jsQR ? resolve() : reject(codeErr("DECODER_LOAD_FAILED"));
    s.onerror = () => {
      jsqrPromise = null;
      reject(codeErr("DECODER_LOAD_FAILED"));
    };
    document.head.appendChild(s);
  });
  return jsqrPromise;
}

async function detectNative() {
  if (nativeChecked) return nativeDetector;
  nativeChecked = true;
  try {
    if (!("BarcodeDetector" in window)) return null;
    const formats = await window.BarcodeDetector.getSupportedFormats();
    if (!formats.includes("qr_code")) return null;
    nativeDetector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch (e) {
    nativeDetector = null;
  }
  return nativeDetector;
}

function buildModal() {
  let modal = document.getElementById("qrscan-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "qrscan-modal";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="card" style="position:relative;max-width:360px">
      <button class="ghost" id="qrscan-close" style="
        position:absolute;top:8px;right:8px;width:32px;height:32px;
        border-radius:50%;background:var(--impostor);color:#fff;
        font-weight:800;padding:0;line-height:32px">&times;</button>
      <h3 id="qrscan-title" style="margin-right:40px">Escanear codigo</h3>
      <p class="tiny" id="qrscan-hint">Apunta con la camara al codigo QR.</p>
      <div id="qrscan-video-wrap" style="
        position:relative;width:100%;aspect-ratio:1/1;overflow:hidden;
        border-radius:10px;background:#000"></div>
      <p class="tiny center" id="qrscan-status" style="min-height:1.2em;margin-top:8px"></p>
      <div class="btn-row"><button class="ghost btn-sm" id="qrscan-torch" style="display:none">🔦 Linterna</button></div>
      <button class="ghost tiny" id="qrscan-manual-btn" style="display:none">
        Introducir codigo manualmente
      </button>
    </div>`;
  document.body.appendChild(modal);
  return modal;
}

function buildVideo() {
  // Creado por JS: en iOS Safari las propiedades tienen que estar puestas antes
  // de asignar srcObject o salta el reproductor nativo a pantalla completa.
  const v = document.createElement("video");
  v.id = "qrscan-video";
  v.muted = true;
  v.setAttribute("muted", "");
  v.setAttribute("playsinline", "");
  v.setAttribute("webkit-playsinline", "");
  v.setAttribute("autoplay", "");
  v.setAttribute("disablepictureinpicture", "");
  v.style.cssText = "width:100%;height:100%;object-fit:cover;display:block";
  return v;
}

export function isQRSupported() {
  return cameraBlockReason() === null;
}

export function qrUnavailableReason() {
  return cameraBlockReason();
}

export function cancelQRRead(reason) {
  if (session) settle(codeErr(reason || "CANCELLED"));
}

function settle(err, value) {
  const s = session;
  if (!s || s.done) return;
  s.done = true;
  session = null;

  if (s.rafId) cancelAnimationFrame(s.rafId);
  clearTimeout(s.timeoutId);
  clearTimeout(s.hintId);
  document.removeEventListener("visibilitychange", s.onHide);
  window.removeEventListener("pagehide", s.onHide);
  document.removeEventListener("keydown", s.onKey);

  if (s.video) {
    try {
      s.video.pause();
    } catch (e) {}
    s.video.srcObject = null;
    s.video.remove();
  }
  if (s.canvas) {
    s.canvas.width = 0;
    s.canvas.height = 0;
  }
  releaseCamera("qr");
  // Si el jugador estaba jugando a oscuras con la linterna puesta, se la
  // devolvemos: el escaner le habia robado la camara.
  restoreGameTorch();

  const modal = document.getElementById("qrscan-modal");
  if (modal) modal.classList.add("hidden");

  if (err) s.reject(err);
  else s.resolve(value);
}

export function startQRRead(opts = {}) {
  if (session) return Promise.reject(codeErr("BUSY"));

  const timeoutMs = opts.timeoutMs == null ? 60000 : opts.timeoutMs;
  const modal = buildModal();
  const wrap = modal.querySelector("#qrscan-video-wrap");
  const status = modal.querySelector("#qrscan-status");
  const manualBtn = modal.querySelector("#qrscan-manual-btn");

  modal.querySelector("#qrscan-title").textContent = opts.title || "Escanear codigo";
  modal.querySelector("#qrscan-hint").textContent =
    opts.hint || "Apunta con la camara al codigo QR.";
  status.textContent = "";
  status.style.color = "";
  manualBtn.style.display = "none";

  const video = buildVideo();
  wrap.innerHTML = "";
  wrap.appendChild(video);
  modal.classList.remove("hidden");

  return new Promise((resolve, reject) => {
    const s = {
      resolve,
      reject,
      done: false,
      video,
      canvas: null,
      ctx2d: null,
      rafId: null,
      timeoutId: null,
      hintId: null,
      last: 0,
      inFlight: false,
      detector: null,
    };
    session = s;

    s.onHide = (e) => {
      if (document.hidden || (e && e.type === "pagehide")) settle(codeErr("CANCELLED"));
    };
    s.onKey = (e) => {
      if (e.key === "Escape") settle(codeErr("CANCELLED"));
    };
    document.addEventListener("visibilitychange", s.onHide);
    window.addEventListener("pagehide", s.onHide);
    document.addEventListener("keydown", s.onKey);

    modal.querySelector("#qrscan-close").onclick = () => settle(codeErr("CANCELLED"));
    modal.onclick = (e) => {
      if (e.target === modal) settle(codeErr("CANCELLED"));
    };
    if (opts.allowManual !== false && typeof opts.onManual === "function") {
      manualBtn.onclick = () => {
        settle(codeErr("MANUAL"));
        opts.onManual();
      };
      s.hintId = setTimeout(() => {
        manualBtn.style.display = "";
      }, 10000);
    }

    run(s, opts, status).catch((e) => settle(e.code ? e : codeErr(cameraErrorCode(e))));
  });
}

async function run(s, opts, status) {
  const blocked = cameraBlockReason();
  if (blocked) throw codeErr(blocked);

  s.detector = await detectNative();
  if (!s.detector) await ensureJsQR();
  if (s.done) return;

  const stream = await acquireCamera("qr", {
    constraints: {
      video: {
        facingMode: { ideal: opts.facingMode || "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    },
    onRelease: () => settle(codeErr("CANCELLED")),
  });
  if (s.done) {
    releaseCamera("qr");
    return;
  }

  s.video.srcObject = stream;
  await s.video.play();

  // Linterna: imprescindible para leer un QR a oscuras. Solo se ofrece si esta
  // camara la expone (Chrome/Android si, iOS no).
  const torchBtn = document.getElementById("qrscan-torch");
  if (torchBtn && trackHasTorch(stream)) {
    let encendida = false;
    const pintar = () => {
      torchBtn.textContent = encendida ? "🔦 Apagar linterna" : "🔦 Linterna";
      torchBtn.classList.toggle("warn", encendida);
    };
    torchBtn.style.display = "";
    // Si el jugador ya jugaba con linterna, se mantiene al abrir el escaner.
    if (torchWanted()) {
      encendida = await applyTorch(stream, true);
    }
    pintar();
    torchBtn.onclick = async () => {
      encendida = (await applyTorch(stream, !encendida)) ? !encendida : encendida;
      pintar();
    };
  } else if (torchBtn) {
    torchBtn.style.display = "none";
  }

  s.canvas = document.createElement("canvas"); // fuera del DOM a proposito
  s.ctx2d = s.canvas.getContext("2d", { willReadFrequently: true });

  if (opts.timeoutMs !== 0) {
    s.timeoutId = setTimeout(() => settle(codeErr("TIMEOUT")), opts.timeoutMs || 60000);
  }

  const accept = (text) => {
    if (typeof opts.validate === "function") {
      const v = opts.validate(text);
      if (v !== true) {
        status.textContent = typeof v === "string" ? v : "Codigo incorrecto";
        status.style.color = "var(--impostor)";
        return; // seguimos escaneando
      }
    }
    status.textContent = "Leido";
    status.style.color = "var(--good)";
    settle(null, text);
  };

  const tick = (ts) => {
    if (s.done) return;
    s.rafId = requestAnimationFrame(tick); // rearmar primero
    if (s.inFlight) return;
    if (s.video.readyState < 2) return;
    if (ts - s.last < DECODE_INTERVAL_MS) return;
    s.last = ts;

    const vw = s.video.videoWidth;
    const vh = s.video.videoHeight;
    if (!vw || !vh) return;

    const scale = Math.min(1, MAX_EDGE / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    if (s.canvas.width !== w) {
      s.canvas.width = w;
      s.canvas.height = h;
    }
    s.ctx2d.drawImage(s.video, 0, 0, w, h);

    if (s.detector) {
      s.inFlight = true;
      s.detector
        .detect(s.canvas)
        .then((codes) => {
          if (codes && codes[0] && codes[0].rawValue) accept(codes[0].rawValue);
        })
        .catch(() => {
          s.detector = null; // degradamos a jsQR y no volvemos
          ensureJsQR().catch(() => {});
        })
        .finally(() => {
          s.inFlight = false;
        });
      return;
    }

    if (!window.jsQR) return;
    const img = s.ctx2d.getImageData(0, 0, w, h);
    const res = window.jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
    if (res && res.data) accept(res.data);
  };

  s.rafId = requestAnimationFrame(tick);
}
