// Minijuegos jugables dentro del movil.
//
// El servidor GENERA el puzle (queda guardado en la metadata de esa mision para
// ese jugador, asi que sobrevive a reconexiones) y VALIDA la solucion. El
// cliente nunca decide por su cuenta que una mision esta hecha.

function randInt(n) {
  return Math.floor(Math.random() * n);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const COLORS = ["R", "B", "Y", "G", "P", "O"];

const GAMES = {
  // Cables: unir cada cable de la izquierda con el de su color a la derecha.
  WIRING: {
    name: "Cables",
    generate(config) {
      const n = Math.max(3, Math.min(6, Number(config.wires) || 4));
      const left = shuffle(COLORS).slice(0, n);
      return { left, right: shuffle(left) };
    },
    // solution: array donde la posicion i es el indice del conector derecho al
    // que el jugador ha unido el cable izquierdo i.
    validate(meta, solution) {
      if (!Array.isArray(solution) || solution.length !== meta.left.length) return false;
      const usados = new Set();
      for (let i = 0; i < meta.left.length; i++) {
        const j = solution[i];
        if (!Number.isInteger(j) || j < 0 || j >= meta.right.length) return false;
        if (usados.has(j)) return false;
        usados.add(j);
        if (meta.right[j] !== meta.left[i]) return false;
      }
      return true;
    },
  },

  // Simon dice: repetir la secuencia de luces.
  REACTOR: {
    name: "Reactor",
    generate(config) {
      const len = Math.max(3, Math.min(8, Number(config.steps) || 5));
      const seq = [];
      for (let i = 0; i < len; i++) seq.push(randInt(4));
      return { sequence: seq };
    },
    validate(meta, solution) {
      if (!Array.isArray(solution) || solution.length !== meta.sequence.length) return false;
      return meta.sequence.every((v, i) => v === solution[i]);
    },
  },

  // Teclado: pulsar los numeros en orden ascendente. El reto es encontrarlos,
  // porque estan desordenados por la cuadricula.
  KEYPAD: {
    name: "Teclado",
    generate(config) {
      const n = Math.max(6, Math.min(12, Number(config.keys) || 10));
      const nums = Array.from({ length: n }, (_, i) => i + 1);
      return { layout: shuffle(nums) };
    },
    validate(meta, solution) {
      const esperado = meta.layout.slice().sort((a, b) => a - b);
      if (!Array.isArray(solution) || solution.length !== esperado.length) return false;
      return esperado.every((v, i) => v === solution[i]);
    },
  },

  // Calibrar: parar la aguja giratoria dentro de la zona marcada, varias veces.
  DIAL: {
    name: "Calibrar",
    generate(config) {
      const rondas = Math.max(1, Math.min(5, Number(config.rounds) || 3));
      const targets = [];
      for (let i = 0; i < rondas; i++) targets.push(Math.round(Math.random() * 1000) / 1000);
      return { targets, tolerance: 0.06 };
    },
    // solution: array con la posicion (0..1) en la que se paro cada ronda.
    validate(meta, solution) {
      if (!Array.isArray(solution) || solution.length !== meta.targets.length) return false;
      return meta.targets.every((t, i) => {
        const v = Number(solution[i]);
        if (!Number.isFinite(v)) return false;
        // La rueda es circular: 0.99 y 0.01 estan pegados.
        const d = Math.abs(v - t);
        return Math.min(d, 1 - d) <= meta.tolerance;
      });
    },
  },

  // Estabilizar: llevar el punto a cada zona objetivo, en orden. Con giroscopio
  // donde lo haya y con joystick donde no (iPhone puede denegar el permiso).
  GYRO: {
    name: "Estabilizar",
    generate(config) {
      const n = Math.max(2, Math.min(5, Number(config.targets) || 3));
      const targets = [];
      for (let i = 0; i < n; i++) {
        // Fuera del centro, para que haya que inclinar de verdad.
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.45 + Math.random() * 0.4;
        targets.push({
          x: Math.round((Math.cos(ang) * rad) * 1000) / 1000,
          y: Math.round((Math.sin(ang) * rad) * 1000) / 1000,
        });
      }
      return { targets, tolerance: 0.22, holdMs: 500 };
    },
    validate(meta, solution) {
      if (!Array.isArray(solution) || solution.length !== meta.targets.length) return false;
      return meta.targets.every((_, i) => solution[i] === i);
    },
  },

  // Vaciar la basura: mantener pulsado. Simple a proposito: el interes esta en
  // que te deja quieto y expuesto durante varios segundos.
  HOLD: {
    name: "Vaciar basura",
    generate(config) {
      const s = Math.max(3, Math.min(15, Number(config.seconds) || 6));
      return { holdMs: s * 1000 };
    },
    validate(meta, solution) {
      const ms = Number(solution && solution.ms);
      if (!Number.isFinite(ms)) return false;
      // Un pelin de margen por el retardo de los eventos tactiles.
      return ms >= meta.holdMs * 0.95;
    },
  },

  // Asteroides: tocar objetivos que se mueven.
  ASTEROIDS: {
    name: "Asteroides",
    generate(config) {
      return { count: Math.max(5, Math.min(30, Number(config.count) || 14)) };
    },
    validate(meta, solution) {
      return Number(solution && solution.hits) === meta.count;
    },
  },

  // Encontrar el distinto en una cuadricula de simbolos casi iguales.
  SPOT: {
    name: "Encuentra el distinto",
    generate(config) {
      const PARES = [
        ["◆", "◇"], ["●", "○"], ["▲", "△"], ["■", "□"],
        ["★", "☆"], ["♥", "♡"], ["◼", "◻"],
      ];
      const size = Math.max(9, Math.min(36, Number(config.size) || 25));
      const [base, raro] = PARES[randInt(PARES.length)];
      const odd = randInt(size);
      const grid = Array.from({ length: size }, (_, i) => (i === odd ? raro : base));
      return { grid, odd };
    },
    validate(meta, solution) {
      return Number(solution && solution.index) === meta.odd;
    },
  },

  // Trazar el rumbo: pasar por los puntos en orden sin levantar el dedo.
  TRACE: {
    name: "Trazar rumbo",
    generate(config) {
      const n = Math.max(3, Math.min(7, Number(config.points) || 5));
      const pts = [];
      for (let i = 0; i < n; i++) {
        pts.push({
          x: Math.round((0.12 + (0.76 * i) / (n - 1)) * 1000) / 1000,
          y: Math.round((0.15 + Math.random() * 0.7) * 1000) / 1000,
        });
      }
      return { points: pts, tolerance: 0.12 };
    },
    validate(meta, solution) {
      if (!Array.isArray(solution) || solution.length !== meta.points.length) return false;
      return meta.points.every((_, i) => solution[i] === i);
    },
  },

  // Tarjeta: deslizar ni muy rapido ni muy lento.
  SWIPE: {
    name: "Tarjeta",
    generate() {
      return { targetMs: 700 + randInt(500), tolerance: 320 };
    },
    validate(meta, solution) {
      const ms = Number(solution && solution.ms);
      if (!Number.isFinite(ms)) return false;
      return Math.abs(ms - meta.targetMs) <= meta.tolerance;
    },
  },
};

// Descripcion por defecto de cada prueba. Vive aqui para que el servidor pueda
// crear las misiones de arranque y el panel pueda rellenarla al elegir tipo,
// sin que las dos copias se separen.
const DESCRIPCIONES = {
  WIRING: "Une cada cable con el de su color.",
  REACTOR: "Memoriza la secuencia de luces y repítela.",
  KEYPAD: "Pulsa los números en orden ascendente.",
  DIAL: "Para la aguja dentro de la zona verde.",
  SWIPE: "Desliza la tarjeta a la velocidad justa.",
  GYRO: "Lleva el punto a cada zona inclinando el móvil.",
  HOLD: "Mantén pulsado hasta que se vacíe del todo.",
  ASTEROIDS: "Destruye los asteroides tocándolos.",
  SPOT: "Encuentra el símbolo distinto de la cuadrícula.",
  TRACE: "Pasa por los puntos en orden sin levantar el dedo.",
  GENERIC: "Hazlo y márcalo cuando termines.",
  PHOTO: "Haz una foto en la que aparezca lo que te ha tocado.",
  DRAW: "Dibújalo en la pizarra y hazle una foto.",
  AI: "Haz la foto que se te pide.",
};

function describe(type) {
  return DESCRIPCIONES[type] || "";
}

function isMinigame(type) {
  return Object.prototype.hasOwnProperty.call(GAMES, type);
}

function generateMinigame(config, player, mission) {
  const g = GAMES[mission.type];
  return g ? g.generate(config || {}) : {};
}

function validateMinigame(type, metadata, solution) {
  const g = GAMES[type];
  if (!g) return false;
  try {
    return !!g.validate(metadata || {}, solution);
  } catch (e) {
    return false;
  }
}

module.exports = { GAMES, isMinigame, generateMinigame, validateMinigame, describe, DESCRIPCIONES };
