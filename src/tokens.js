// Registro de tokens fisicos de una sala.
// Un token es lo que sale de escanear: el contenido de un QR o el numero de
// serie de una etiqueta NFC. La sala guarda un unico indice token -> que es,
// para que un escaneo se resuelva de una y nunca sea ambiguo.

const TOKEN_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin caracteres ambiguos

function randomToken() {
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += TOKEN_CHARS[Math.floor(Math.random() * TOKEN_CHARS.length)];
  }
  return "AU-" + out;
}

// Token unico dentro de la sala.
function generateToken(room) {
  let t;
  do {
    t = randomToken();
  } while (room.tokens.has(t));
  return t;
}

function normalizeToken(raw) {
  return String(raw == null ? "" : raw).trim().slice(0, 200);
}

// { ok } o { error }. Un token solo puede apuntar a una cosa a la vez.
function bindToken(room, rawToken, kind, refId) {
  const token = normalizeToken(rawToken);
  if (!token) return { error: "Codigo vacio." };

  const existing = room.tokens.get(token);
  if (existing && !(existing.kind === kind && existing.refId === refId)) {
    return { error: "Ese codigo ya esta asignado a otra cosa." };
  }

  // Soltamos el token anterior de este mismo dueno (revinculacion).
  for (const [t, entry] of room.tokens) {
    if (entry.kind === kind && entry.refId === refId && t !== token) {
      room.tokens.delete(t);
    }
  }

  room.tokens.set(token, { kind, refId });
  return { ok: true, token };
}

function resolveToken(room, rawToken) {
  const token = normalizeToken(rawToken);
  if (!token) return null;
  const entry = room.tokens.get(token);
  return entry ? { token, ...entry } : null;
}

function unbindRef(room, kind, refId) {
  for (const [t, entry] of room.tokens) {
    if (entry.kind === kind && entry.refId === refId) room.tokens.delete(t);
  }
}

module.exports = {
  generateToken,
  normalizeToken,
  bindToken,
  resolveToken,
  unbindRef,
};
