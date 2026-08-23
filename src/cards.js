const { v4: uuid } = require("uuid");
const { generatePhotoObject, generateDrawObject } = require("./mission-generators");
const { isMinigame, generateMinigame, describe } = require("./minigames");

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sample(arr, n) {
  return shuffle(arr).slice(0, n);
}

// Registry mapping mission types to their metadata generators
const missionGenerators = {
  PHOTO: generatePhotoObject,
  DRAW: generateDrawObject
};

// Misiones de arranque: minijuegos que se juegan en el movil al llegar al sitio.
// Cada una exige escanear su QR al llegar y al terminar, que es lo que obliga a
// moverse por la casa. El anfitrion las renombra y las ubica en el mapa.
// UNA de cada tipo, ni más ni menos: la idea es que el anfitrión solo tenga que
// ponerles ubicación y QR, y borrar las que no le interesen.
function defaultMissions() {
  const mk = (name, zone, type, config) => ({
    id: uuid(),
    name,
    zone,
    desc: describe(type),
    type,
    interactive: true,
    config: { requireStart: 1, requireEnd: 1, ...(config || {}) },
    // Una mision puede estar en VARIOS sitios; se reparten entre jugadores.
    spots: [{ id: uuid(), name: zone, mapX: null, mapY: null }],
  });
  return [
    mk("Arreglar cables", "Eléctrica", "WIRING", { wires: 4 }),
    mk("Reiniciar el reactor", "Reactor", "REACTOR", { steps: 5 }),
    mk("Desbloquear compuertas", "Pasillo", "KEYPAD", { keys: 10 }),
    mk("Calibrar el distribuidor", "Eléctrica", "DIAL", { rounds: 3 }),
    mk("Pasar la tarjeta", "Administración", "SWIPE"),
    mk("Estabilizar la antena", "Terraza", "GYRO", { targets: 3 }),
    mk("Vaciar la basura", "Cocina", "HOLD", { seconds: 6 }),
    mk("Despejar asteroides", "Jardín", "ASTEROIDS", { count: 14 }),
    mk("Analizar la muestra", "Laboratorio", "SPOT", { size: 25 }),
    mk("Trazar el rumbo", "Salón", "TRACE", { points: 5 }),
    // Las de foto no necesitan QR: basta con estar ubicadas.
    { id: uuid(), name: "Dibujar en la pizarra", zone: "Salón", desc: describe("DRAW"),
      type: "DRAW", interactive: true, config: {},
      spots: [{ id: uuid(), name: "Pizarra", mapX: null, mapY: null }] },
    { id: uuid(), name: "Foto con un objeto", zone: "Libre", desc: describe("PHOTO"),
      type: "PHOTO", interactive: true, config: { photoObjects: ["una planta", "un cojín", "una taza"] },
      spots: [{ id: uuid(), name: "Libre", mapX: null, mapY: null }] },
    { id: uuid(), name: "Prueba con IA", zone: "Libre", desc: describe("AI"),
      type: "AI", interactive: true,
      config: { aiPrompt: "Haz una foto en la que salga un gato. Verifica que aparece un gato de verdad." },
      spots: [{ id: uuid(), name: "Libre", mapX: null, mapY: null }] },
  ];
}

// Sabotajes de arranque. Nacen sin codigo vinculado a proposito: el anfitrion
// tiene que pegar el QR en su sitio y ubicarlo en el mapa. Hasta entonces el
// servidor no deja activarlos, para que no sean una victoria regalada.
function defaultSabotages() {
  return [
    {
      id: uuid(),
      name: "Reactor nuclear",
      mode: "SIMULTANEO",
      durationSec: 60,
      cooldownSec: 180,
      windowSec: 10,
      enabled: true,
      points: [
        { id: uuid(), name: "Reactor norte", mapX: null, mapY: null },
        { id: uuid(), name: "Reactor sur", mapX: null, mapY: null },
      ],
    },
    {
      id: uuid(),
      name: "Fuga de oxígeno",
      mode: "INDEPENDIENTE",
      durationSec: 90,
      cooldownSec: 180,
      windowSec: 10,
      enabled: true,
      points: [
        { id: uuid(), name: "Filtro de O2", mapX: null, mapY: null },
        { id: uuid(), name: "Panel de administración", mapX: null, mapY: null },
      ],
    },
  ];
}

// Que ubicacion de una mision le toca a este jugador. Si la mision exige
// escanear, solo valen las que tengan un QR vinculado: mandarle a alguien a un
// sitio sin codigo seria una mision imposible.
function pickSpot(room, mission, usadas) {
  const spots = mission.spots || [];
  if (spots.length === 0) return null;
  const exigeQr = !!(mission.config && (mission.config.requireStart || mission.config.requireEnd));
  const validas = exigeQr
    ? spots.filter((s) => tokenBound(room, s.id))
    : spots;
  if (validas.length === 0) return null;
  // Se reparten en round-robin para que la gente no coincida toda en el mismo
  // sitio cuando una mision tiene varias ubicaciones.
  const n = usadas.get(mission.id) || 0;
  usadas.set(mission.id, n + 1);
  return validas[n % validas.length].id;
}

function tokenBound(room, spotId) {
  for (const entry of room.tokens.values()) {
    if (entry.kind === "MISSION_SPOT" && entry.refId === spotId) return true;
  }
  return false;
}

// Reparte roles y misiones. Cada jugador recibe un subconjunto ALEATORIO de la
// lista completa, como en el juego original; antes se daban 5 consecutivas
// siguiendo las cartas del PDF, asi que a todos les tocaba casi lo mismo.
function assignCards(room) {
  const players = Array.from(room.players.values());
  const shuffled = shuffle(players);

  // Sin tope artificial de 2: el unico limite real es que quede tripulacion.
  const numImpostors = Math.max(
    1,
    Math.min(room.numImpostors || 1, Math.max(1, players.length - 1))
  );

  const impostorSet = new Set(shuffled.slice(0, numImpostors).map((p) => p.id));
  const porJugador = Math.max(1, Math.min(room.missionsPerPlayer || 5, room.missions.length));
  const usadas = new Map(); // mission.id -> cuantas veces repartida (round-robin)

  for (const p of shuffled) {
    p.role = impostorSet.has(p.id) ? "IMPOSTOR" : "CREW";
    p.cardId = null;
    p.alive = true;
    p.bodyReported = false;
    p.killCooldownUntil = 0;

    // Impostores incluidos: reciben una lista igual de creible como tapadera.
    const elegidas = sample(room.missions, porJugador);

    p.missions = elegidas.map((mission) => {
      const playerMission = {
        missionId: mission.id,
        status: "PENDING",
        spotId: pickSpot(room, mission, usadas),
      };
      // Los minijuegos generan su puzle aqui: queda fijo para ese jugador
      // durante toda la partida y sobrevive a reconexiones.
      if (isMinigame(mission.type)) {
        playerMission.metadata = generateMinigame(mission.config, p, mission);
      } else if (mission.config && missionGenerators[mission.type]) {
        const metadata = missionGenerators[mission.type](mission.config, p);
        if (Object.keys(metadata).length > 0) {
          playerMission.metadata = metadata;
        }
      }
      return playerMission;
    });
  }

  room.numImpostors = numImpostors;
  return room;
}

module.exports = { defaultMissions, defaultSabotages, assignCards, shuffle };
