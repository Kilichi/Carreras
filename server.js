const path = require("path");
const fs = require("fs");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const { nanoid } = require("nanoid");

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const PHRASES_PATH = path.join(__dirname, "phrases", "es.json");

function loadPhrases() {
  try {
    const raw = fs.readFileSync(PHRASES_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    return parsed.filter((s) => typeof s === "string" && s.trim().length > 0);
  } catch {
    return [];
  }
}

const PHRASES = loadPhrases();
if (PHRASES.length === 0) {
  // eslint-disable-next-line no-console
  console.warn(
    "[WARN] No se cargaron frases. Revisa phrases/es.json (debe ser un array de strings)."
  );
}

function pickPhrase() {
  if (PHRASES.length === 0) return "No hay frases configuradas.";
  return PHRASES[Math.floor(Math.random() * PHRASES.length)];
}

function makeRoomCode() {
  return nanoid(6).toUpperCase().replace(/[^A-Z0-9]/g, "A");
}

/**
 * Room shape:
 * {
 *  code, hostSocketId,
 *  state: "lobby"|"countdown"|"running"|"finished",
 *  phrase,
 *  countdownStartAtMs,
 *  startAtMs,
 *  players: Map<socketId, { id, name, joinedAtMs, progress, finishedAtMs, result? }>,
 *  chat: Array<{ id, authorId, authorName, text, createdAtMs }>
 * }
 */
const rooms = new Map();

function publicRoomSnapshot(room) {
  const players = [];
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      progress: p.progress ?? 0,
      finishedAtMs: p.finishedAtMs ?? null,
      result: p.result ?? null
    });
  }
  players.sort((a, b) => {
    const ap = a.progress ?? 0;
    const bp = b.progress ?? 0;
    if (bp !== ap) return bp - ap;
    if (a.finishedAtMs && b.finishedAtMs) return a.finishedAtMs - b.finishedAtMs;
    if (a.finishedAtMs) return -1;
    if (b.finishedAtMs) return 1;
    return a.name.localeCompare(b.name);
  });

  return {
    code: room.code,
    state: room.state,
    phrase: room.phrase,
    countdownStartAtMs: room.countdownStartAtMs ?? null,
    startAtMs: room.startAtMs ?? null,
    hostId: room.hostSocketId,
    players,
    chat: room.chat ?? []
  };
}

function emitRoom(io, room) {
  io.to(room.code).emit("room:update", publicRoomSnapshot(room));
}

const app = express();
app.use(express.static(path.join(__dirname, "public")));
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

io.on("connection", (socket) => {
  socket.on("room:create", ({ name }, ack) => {
    const playerName = typeof name === "string" ? name.trim().slice(0, 24) : "";
    if (!playerName) return ack?.({ ok: false, error: "Nombre inválido." });

    let code = makeRoomCode();
    while (rooms.has(code)) code = makeRoomCode();

    const room = {
      code,
      hostSocketId: socket.id,
      state: "lobby",
      phrase: pickPhrase(),
      countdownStartAtMs: null,
      startAtMs: null,
      players: new Map(),
      chat: []
    };
    rooms.set(code, room);

    socket.join(code);
    room.players.set(socket.id, {
      id: socket.id,
      name: playerName,
      joinedAtMs: Date.now(),
      progress: 0,
      finishedAtMs: null,
      result: null
    });

    ack?.({ ok: true, code });
    emitRoom(io, room);
  });

  socket.on("room:join", ({ code, name }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const playerName = typeof name === "string" ? name.trim().slice(0, 24) : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false, error: "Sala no encontrada." });
    if (!playerName) return ack?.({ ok: false, error: "Nombre inválido." });
    if (room.state !== "lobby") return ack?.({ ok: false, error: "La carrera ya empezó." });

    socket.join(roomCode);
    room.players.set(socket.id, {
      id: socket.id,
      name: playerName,
      joinedAtMs: Date.now(),
      progress: 0,
      finishedAtMs: null,
      result: null
    });

    ack?.({ ok: true, code: roomCode });
    emitRoom(io, room);
  });

  socket.on("room:start", ({ code }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false, error: "Sala no encontrada." });
    if (room.hostSocketId !== socket.id) return ack?.({ ok: false, error: "Solo el anfitrión puede iniciar." });
    if (room.state !== "lobby") return ack?.({ ok: false, error: "La sala no está en lobby." });
    if (room.players.size < 1) return ack?.({ ok: false, error: "No hay jugadores." });

    room.state = "countdown";
    room.countdownStartAtMs = Date.now();
    room.startAtMs = room.countdownStartAtMs + 3500;
    for (const p of room.players.values()) {
      p.progress = 0;
      p.finishedAtMs = null;
      p.result = null;
    }
    emitRoom(io, room);

    setTimeout(() => {
      const current = rooms.get(roomCode);
      if (!current) return;
      if (current.state !== "countdown") return;
      current.state = "running";
      emitRoom(io, current);
    }, 3600);

    ack?.({ ok: true });
  });

  socket.on("race:progress", ({ code, progress }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false });
    if (room.state !== "running") return ack?.({ ok: false });
    const p = room.players.get(socket.id);
    if (!p) return ack?.({ ok: false });

    const max = room.phrase.length;
    const safeProgress = Number.isFinite(progress) ? Math.max(0, Math.min(max, Math.floor(progress))) : 0;
    p.progress = Math.max(p.progress ?? 0, safeProgress);

    ack?.({ ok: true });
  });

  socket.on("race:finish", ({ code, result }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false, error: "Sala no encontrada." });
    if (room.state !== "running") return ack?.({ ok: false, error: "La carrera no está en curso." });
    const p = room.players.get(socket.id);
    if (!p) return ack?.({ ok: false, error: "No estás en la sala." });

    const now = Date.now();
    if (p.finishedAtMs) return ack?.({ ok: true });

    const cleaned = typeof result === "object" && result ? result : {};
    const wpm = Number.isFinite(cleaned.wpm) ? Math.max(0, Math.min(500, cleaned.wpm)) : 0;
    const cpm = Number.isFinite(cleaned.cpm) ? Math.max(0, Math.min(2000, cleaned.cpm)) : 0;
    const accuracy = Number.isFinite(cleaned.accuracy) ? Math.max(0, Math.min(100, cleaned.accuracy)) : 0;
    const errors = Number.isFinite(cleaned.errors) ? Math.max(0, Math.min(9999, Math.floor(cleaned.errors))) : 0;
    const durationMs = Number.isFinite(cleaned.durationMs) ? Math.max(0, Math.min(60 * 60 * 1000, Math.floor(cleaned.durationMs))) : 0;

    p.finishedAtMs = now;
    p.progress = room.phrase.length;
    p.result = { wpm, cpm, accuracy, errors, durationMs };

    emitRoom(io, room);

    // If everyone finished, finalize.
    const allFinished = [...room.players.values()].every((pl) => pl.finishedAtMs);
    if (allFinished) {
      room.state = "finished";
      emitRoom(io, room);
    }

    ack?.({ ok: true });
  });

  socket.on("room:reset", ({ code }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false, error: "Sala no encontrada." });
    if (room.hostSocketId !== socket.id) return ack?.({ ok: false, error: "Solo el anfitrión puede reiniciar." });

    room.state = "lobby";
    room.phrase = pickPhrase();
    room.countdownStartAtMs = null;
    room.startAtMs = null;
    for (const p of room.players.values()) {
      p.progress = 0;
      p.finishedAtMs = null;
      p.result = null;
    }
    if (!Array.isArray(room.chat)) room.chat = [];
    room.chat.push({
      id: nanoid(8),
      authorId: null,
      authorName: "Sistema",
      text: "El anfitrión ha cambiado la frase. Se ha reiniciado la carrera.",
      createdAtMs: Date.now()
    });
    emitRoom(io, room);
    ack?.({ ok: true });
  });

  socket.on("chat:send", ({ code, text }, ack) => {
    const roomCode = typeof code === "string" ? code.trim().toUpperCase() : "";
    const room = rooms.get(roomCode);
    if (!room) return ack?.({ ok: false, error: "Sala no encontrada." });

    const msgText =
      typeof text === "string" ? text.trim().slice(0, 300) : "";
    if (!msgText) return ack?.({ ok: false, error: "Mensaje vacío." });

    const player = room.players.get(socket.id);
    const authorName = player?.name || "Anónimo";

    if (!Array.isArray(room.chat)) room.chat = [];
    const message = {
      id: nanoid(8),
      authorId: socket.id,
      authorName,
      text: msgText,
      createdAtMs: Date.now()
    };

    room.chat.push(message);
    if (room.chat.length > 100) room.chat.splice(0, room.chat.length - 100);

    io.to(room.code).emit("chat:new", message);
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      if (!room.players.has(socket.id)) continue;
      room.players.delete(socket.id);

      const wasHost = room.hostSocketId === socket.id;
      if (wasHost) {
        // Reasignar host al primer jugador (si existe).
        const first = room.players.values().next().value;
        room.hostSocketId = first ? first.id : null;
      }

      if (room.players.size === 0) {
        rooms.delete(room.code);
        continue;
      }

      // Si se va alguien en carrera, mantenemos la carrera.
      emitRoom(io, room);
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  // eslint-disable-next-line no-console
  console.log(`Servidor listo en http://localhost:${PORT}`);
});

