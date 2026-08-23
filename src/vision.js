// Verificacion de fotos con un modelo de vision por API estilo OpenAI.
// Node 20 ya trae fetch global, asi que no hace falta ninguna dependencia.

const DEFAULT_BASE = "https://api.openai.com/v1";

function config() {
  return {
    base: (process.env.VISION_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""),
    key: process.env.VISION_API_KEY || "",
    model: process.env.VISION_MODEL || "gpt-4o-mini",
  };
}

function isConfigured() {
  return !!config().key;
}

// Los tipos que se resuelven mandando una foto al modelo de vision.
const PHOTO_TYPES = ["PHOTO", "DRAW", "AI"];
function isPhotoMission(type) {
  return PHOTO_TYPES.includes(type);
}

// Construye la pregunta segun el tipo de mision.
function buildPrompt(mission, assignedObject) {
  const objeto = assignedObject || "";
  if (mission.type === "AI") {
    // El anfitrion escribe con sus palabras que se pide y que hay que
    // comprobar. Se enmarca para que el modelo no se invente requisitos.
    const instrucciones = String((mission.config || {}).aiPrompt || "").trim();
    return (
      `A un jugador de una fiesta se le ha pedido lo siguiente, con estas palabras:\n\n` +
      `«${instrucciones}»\n\n` +
      `Esta es la foto que ha mandado. Decide si cumple lo que se le pedia.\n` +
      `Juzga SOLO lo que pone ahi arriba: no añadas requisitos por tu cuenta.\n` +
      `Se generoso con la calidad: es una foto rapida hecha en una fiesta, ` +
      `con mala luz, movida o de cerca. Lo que importa es si se ve lo pedido.`
    );
  }
  if (mission.type === "DRAW") {
    return (
      `En la imagen aparece una pizarra con un dibujo hecho a mano. ` +
      `Se pedia dibujar: "${objeto}". ` +
      `¿El dibujo representa "${objeto}"? Se generoso: es un dibujo rapido de fiesta, ` +
      `no tiene que estar bien hecho, basta con que se reconozca la intencion.`
    );
  }
  return (
    `Se pedia hacer una foto en la que aparezca: "${objeto}". ` +
    `¿Aparece "${objeto}" en la imagen?`
  );
}

// Devuelve { ok: bool, reason: string } o lanza si la API falla.
async function verifyPhoto({ imageBase64, mimeType, mission, assignedObject }) {
  const { base, key, model } = config();
  if (!key) {
    const e = new Error("VISION_API_KEY no configurada");
    e.code = "NO_API_KEY";
    throw e;
  }

  const question = buildPrompt(mission, assignedObject);
  const body = {
    model,
    // Margen amplio a proposito: los modelos de razonamiento (DeepSeek v4 y
    // similares) gastan tokens en `reasoning_tokens` ANTES de emitir nada
    // visible. Comprobado: con max_tokens=20 la respuesta vuelve vacia con
    // completion_tokens=20, todos de razonamiento. Quedarse corto aqui no da
    // un error: da una foto correcta rechazada.
    max_tokens: Number(process.env.VISION_MAX_TOKENS || 1500),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              question +
              `\n\nResponde UNICAMENTE con un JSON valido, sin markdown ni texto extra, ` +
              `con esta forma exacta: {"ok": true|false, "reason": "explicacion corta en espanol"}.`,
          },
          {
            type: "image_url",
            image_url: { url: `data:${mimeType || "image/jpeg"};base64,${imageBase64}` },
          },
        ],
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const e = new Error(`API de vision: ${res.status} ${text.slice(0, 200)}`);
    e.code = "API_ERROR";
    throw e;
  }

  const data = await res.json();
  const choice = (data.choices && data.choices[0]) || {};
  const content = (choice.message && choice.message.content) || "";

  // Truncado o respuesta vacia: NO es un "no". Se distingue a proposito, para
  // no rechazar una foto buena por habernos quedado sin presupuesto de tokens.
  if (!String(content).trim() || choice.finish_reason === "length") {
    const e = new Error(
      "El modelo no ha devuelto veredicto (respuesta vacia o truncada). " +
        "Sube VISION_MAX_TOKENS."
    );
    e.code = "EMPTY_RESPONSE";
    throw e;
  }

  return parseVerdict(content);
}

// Los modelos suelen envolver el JSON en ```json ... ```; toleramos eso.
function parseVerdict(content) {
  const text = String(content || "").trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      return {
        ok: parsed.ok === true,
        reason: String(parsed.reason || "").slice(0, 300),
      };
    } catch (e) {}
  }
  // Sin JSON reconocible: es un fallo nuestro, no un veredicto negativo.
  const e = new Error("El modelo no ha devuelto un JSON interpretable.");
  e.code = "BAD_VERDICT";
  throw e;
}

module.exports = { verifyPhoto, isConfigured, buildPrompt, parseVerdict, isPhotoMission };
