/* global io */

const el = (id) => document.getElementById(id);
const nameInput = el("nameInput");
const codeInput = el("codeInput");
const createBtn = el("createBtn");
const joinBtn = el("joinBtn");
const errorBox = el("errorBox");
const roomPanel = el("roomPanel");
const roomCodeEl = el("roomCode");
const copyCodeBtn = el("copyCodeBtn");
const startBtn = el("startBtn");
const resetBtn = el("resetBtn");
const statePill = el("statePill");
const countdownBox = el("countdownBox");
const phraseText = el("phraseText");
const typingInput = el("typingInput");
const scoreboard = el("scoreboard");
const connectionBadge = el("connectionBadge");

const wpmEl = el("wpm");
const accuracyEl = el("accuracy");
const errorsEl = el("errors");
const timeEl = el("time");

const socket = io();

let me = { name: "", code: "", isHost: false };
let room = null;

let race = {
  running: false,
  startAtMs: null,
  phrase: "",
  lastProgressSentAt: 0
};

function showError(msg) {
  errorBox.hidden = !msg;
  errorBox.textContent = msg || "";
}

function setConnectedState(state) {
  if (state === "ok") {
    connectionBadge.textContent = "Conectado";
    connectionBadge.classList.remove("bad");
    connectionBadge.classList.add("ok");
    return;
  }
  if (state === "bad") {
    connectionBadge.textContent = "Desconectado";
    connectionBadge.classList.remove("ok");
    connectionBadge.classList.add("bad");
    return;
  }
  connectionBadge.textContent = "Conectando…";
  connectionBadge.classList.remove("ok", "bad");
}

socket.on("connect", () => setConnectedState("ok"));
socket.on("disconnect", () => setConnectedState("bad"));

function fmtSecs(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function computeStats(phrase, typed, startAtMs) {
  const now = Date.now();
  const durationMs = Math.max(0, now - startAtMs);
  const minutes = durationMs / 60000;

  const maxLen = phrase.length;
  const t = typed.slice(0, maxLen);

  let correct = 0;
  let errors = 0;
  const typedLen = t.length;
  for (let i = 0; i < typedLen; i++) {
    if (t[i] === phrase[i]) correct++;
    else errors++;
  }
  const accuracy = typedLen === 0 ? 100 : (correct / typedLen) * 100;

  // WPM estándar: (caracteres/5) / minuto
  const grossWords = typedLen / 5;
  const wpm = minutes > 0 ? grossWords / minutes : 0;
  const cpm = minutes > 0 ? typedLen / minutes : 0;

  return {
    durationMs,
    wpm: Math.round(wpm),
    cpm: Math.round(cpm),
    accuracy: Math.round(accuracy * 10) / 10,
    errors
  };
}

function setStatePill(state) {
  statePill.classList.remove("running", "countdown", "finished");
  if (state === "lobby") {
    statePill.textContent = "Lobby";
    return;
  }
  if (state === "countdown") {
    statePill.textContent = "Preparados…";
    statePill.classList.add("countdown");
    return;
  }
  if (state === "running") {
    statePill.textContent = "En carrera";
    statePill.classList.add("running");
    return;
  }
  if (state === "finished") {
    statePill.textContent = "Finalizada";
    statePill.classList.add("finished");
    return;
  }
  statePill.textContent = state;
}

function setTypingEnabled(enabled) {
  typingInput.disabled = !enabled;
  if (enabled) {
    typingInput.focus();
  }
}

function resetLocalRace() {
  race.running = false;
  race.startAtMs = null;
  race.lastProgressSentAt = 0;
  race.phrase = room?.phrase || "";
  typingInput.value = "";
  setTypingEnabled(false);
  wpmEl.textContent = "0";
  accuracyEl.textContent = "100%";
  errorsEl.textContent = "0";
  timeEl.textContent = "0.0s";
}

function updateScoreboard() {
  if (!room) return;
  scoreboard.innerHTML = "";
  const phraseLen = room.phrase?.length || 1;

  for (const p of room.players) {
    const row = document.createElement("div");
    row.className = "playerRow";

    const left = document.createElement("div");
    left.className = "nameLine";
    const name = document.createElement("div");
    name.textContent = p.name;
    left.appendChild(name);

    if (p.id === room.hostId) {
      const tag = document.createElement("span");
      tag.className = "tag host";
      tag.textContent = "host";
      left.appendChild(tag);
    }
    if (p.finishedAtMs) {
      const tag = document.createElement("span");
      tag.className = "tag done";
      tag.textContent = "listo";
      left.appendChild(tag);
    }

    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("div");
    const progress = Math.max(0, Math.min(phraseLen, p.progress || 0));
    fill.style.width = `${Math.round((progress / phraseLen) * 100)}%`;
    bar.appendChild(fill);

    const mini = document.createElement("div");
    mini.className = "mini";
    if (p.result) {
      mini.textContent = `${p.result.wpm} WPM · ${p.result.accuracy}% · ${p.result.errors} fallos`;
    } else {
      mini.textContent = `${progress}/${phraseLen}`;
    }

    row.appendChild(left);
    row.appendChild(bar);
    row.appendChild(mini);
    scoreboard.appendChild(row);
  }
}

function onRoomUpdate(next) {
  room = next;
  roomPanel.hidden = false;
  roomCodeEl.textContent = room.code;
  phraseText.textContent = room.phrase;
  me.isHost = socket.id === room.hostId;

  startBtn.hidden = !me.isHost || room.state !== "lobby";
  resetBtn.hidden = !me.isHost || room.state === "running" || room.state === "countdown";

  setStatePill(room.state);
  updateScoreboard();

  if (race.phrase !== room.phrase) {
    race.phrase = room.phrase;
  }

  if (room.state === "lobby") {
    countdownBox.hidden = true;
    resetLocalRace();
    return;
  }

  if (room.state === "countdown") {
    resetLocalRace();
    countdownBox.hidden = false;
    const tick = () => {
      if (!room || room.state !== "countdown") return;
      const msLeft = Math.max(0, room.startAtMs - Date.now());
      const n = Math.ceil(msLeft / 1000);
      countdownBox.textContent = n <= 0 ? "¡YA!" : String(n);
      if (msLeft > 0) requestAnimationFrame(tick);
    };
    tick();
    return;
  }

  if (room.state === "running") {
    countdownBox.hidden = true;
    race.startAtMs = room.startAtMs || Date.now();
    race.running = true;
    setTypingEnabled(true);
    return;
  }

  if (room.state === "finished") {
    countdownBox.hidden = true;
    race.running = false;
    setTypingEnabled(false);
  }
}

socket.on("room:update", onRoomUpdate);

function requireName() {
  const n = (nameInput.value || "").trim();
  if (n.length < 2) throw new Error("Pon un nombre (mínimo 2 caracteres).");
  return n.slice(0, 24);
}

createBtn.addEventListener("click", () => {
  try {
    showError("");
    const n = requireName();
    socket.emit("room:create", { name: n }, (res) => {
      if (!res?.ok) return showError(res?.error || "No se pudo crear la sala.");
      me = { name: n, code: res.code, isHost: true };
    });
  } catch (e) {
    showError(e.message);
  }
});

joinBtn.addEventListener("click", () => {
  try {
    showError("");
    const n = requireName();
    const c = (codeInput.value || "").trim().toUpperCase();
    if (!c) throw new Error("Escribe el código de la sala.");
    socket.emit("room:join", { code: c, name: n }, (res) => {
      if (!res?.ok) return showError(res?.error || "No se pudo unir a la sala.");
      me = { name: n, code: res.code, isHost: false };
    });
  } catch (e) {
    showError(e.message);
  }
});

copyCodeBtn.addEventListener("click", async () => {
  try {
    if (!room?.code) return;
    await navigator.clipboard.writeText(room.code);
    copyCodeBtn.textContent = "Copiado";
    setTimeout(() => (copyCodeBtn.textContent = "Copiar"), 900);
  } catch {
    // fallback silencioso
  }
});

startBtn.addEventListener("click", () => {
  if (!room?.code) return;
  socket.emit("room:start", { code: room.code }, (res) => {
    if (!res?.ok) showError(res?.error || "No se pudo iniciar.");
  });
});

resetBtn.addEventListener("click", () => {
  if (!room?.code) return;
  socket.emit("room:reset", { code: room.code }, (res) => {
    if (!res?.ok) showError(res?.error || "No se pudo reiniciar.");
  });
});

function sendProgress(progress) {
  const now = Date.now();
  if (now - race.lastProgressSentAt < 80) return;
  race.lastProgressSentAt = now;
  socket.emit("race:progress", { code: room.code, progress });
}

function finishRace(stats) {
  socket.emit("race:finish", { code: room.code, result: stats }, (res) => {
    if (!res?.ok) showError(res?.error || "No se pudo finalizar.");
  });
}

typingInput.addEventListener("input", () => {
  if (!room || !race.running || !race.startAtMs) return;
  const typed = typingInput.value || "";
  const phrase = room.phrase || "";

  const max = phrase.length;
  const clipped = typed.slice(0, max);
  if (clipped !== typed) typingInput.value = clipped;

  const stats = computeStats(phrase, typingInput.value || "", race.startAtMs);
  wpmEl.textContent = String(stats.wpm);
  accuracyEl.textContent = `${stats.accuracy}%`;
  errorsEl.textContent = String(stats.errors);
  timeEl.textContent = fmtSecs(stats.durationMs);

  sendProgress((typingInput.value || "").length);

  if ((typingInput.value || "") === phrase) {
    race.running = false;
    setTypingEnabled(false);
    finishRace(stats);
  }
});

// Actualiza el cronómetro aunque no escribas
setInterval(() => {
  if (!room || !race.running || !race.startAtMs) return;
  const typed = typingInput.value || "";
  const stats = computeStats(room.phrase || "", typed, race.startAtMs);
  timeEl.textContent = fmtSecs(stats.durationMs);
}, 100);

