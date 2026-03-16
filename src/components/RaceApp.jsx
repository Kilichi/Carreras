import React, { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { io } from "socket.io-client";

const socket = io("http://localhost:3000", {
  transports: ["websocket"],
  autoConnect: true
});

function useConnectionStatus() {
  const [status, setStatus] = useState("connecting");

  useEffect(() => {
    const onConnect = () => setStatus("ok");
    const onDisconnect = () => setStatus("bad");
    setStatus(socket.connected ? "ok" : "connecting");
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  return status;
}

function computeStats(phrase, typed, startAtMs) {
  const now = Date.now();
  const durationMs = Math.max(0, now - startAtMs);
  const minutes = durationMs / 60000 || 1 / 60_000;

  const maxLen = phrase.length;
  const clipped = typed.slice(0, maxLen);

  let correct = 0;
  let errors = 0;
  for (let i = 0; i < clipped.length; i++) {
    if (clipped[i] === phrase[i]) correct++;
    else errors++;
  }

  const accuracy = clipped.length === 0 ? 100 : (correct / clipped.length) * 100;
  const grossWords = clipped.length / 5;
  const wpm = grossWords / minutes;
  const cpm = clipped.length / minutes;

  return {
    durationMs,
    wpm: Math.round(wpm),
    cpm: Math.round(cpm),
    accuracy: Math.round(accuracy * 10) / 10,
    errors
  };
}

function fmtSecs(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function Scoreboard({ room }) {
  const phraseLen = room?.phrase?.length || 1;
  if (!room) return null;

  return (
    <>
      <h3>Marcador</h3>
      <div className="scoreboard">
        {room.players.map((p) => {
          const progress = Math.max(0, Math.min(phraseLen, p.progress || 0));
          const pct = Math.round((progress / phraseLen) * 100);
          return (
            <div className="playerRow" key={p.id}>
              <div className="nameLine">
                <div>{p.name}</div>
                {p.id === room.hostId && (
                  <span className="tag host">host</span>
                )}
                {p.finishedAtMs && (
                  <span className="tag done">listo</span>
                )}
              </div>
              <div className="bar">
                <div style={{ width: `${pct}%` }} />
              </div>
              <div className="mini">
                {p.result
                  ? `${p.result.wpm} WPM · ${p.result.accuracy}% · ${p.result.errors} fallos`
                  : `${progress}/${phraseLen}`}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function RaceApp() {
  const [name, setName] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [error, setError] = useState("");
  const [room, setRoom] = useState(null);
  const [me, setMe] = useState({ name: "", code: "", isHost: false });

  const [typed, setTyped] = useState("");
  const [raceRunning, setRaceRunning] = useState(false);
  const [startAtMs, setStartAtMs] = useState(null);
  const [lastProgressSentAt, setLastProgressSentAt] = useState(0);

  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState([]);

  const connectionStatus = useConnectionStatus();
  const typingRef = useRef(null);
  const chatEndRef = useRef(null);
  /** Último valor permitido; usamos ref para comprobar y bloquear en el mismo evento sin depender del estado asíncrono */
  const lastAllowedRef = useRef("");

  const isHost = me.isHost && room && socket.id === room.hostId;

  useEffect(() => {
    const onRoomUpdate = (next) => {
      setRoom(next);
      const amHost = socket.id === next.hostId;
      setMe((old) => ({
        ...old,
        code: next.code,
        isHost: amHost
      }));

      if (Array.isArray(next.chat)) {
        setChatMessages(next.chat);
      }

      if (next.state === "lobby") {
        setRaceRunning(false);
        setStartAtMs(null);
        setTyped("");
        lastAllowedRef.current = "";
      } else if (next.state === "countdown") {
        setRaceRunning(false);
        setStartAtMs(next.startAtMs);
        setTyped("");
        lastAllowedRef.current = "";
      } else if (next.state === "running") {
        setRaceRunning(true);
        setStartAtMs(next.startAtMs);
        setTyped("");
        lastAllowedRef.current = "";
        setTimeout(() => {
          typingRef.current?.focus();
        }, 0);
      } else if (next.state === "finished") {
        setRaceRunning(false);
      }
    };

    const onChatNew = (msg) => {
      setChatMessages((prev) => [...prev.slice(-99), msg]);
    };

    socket.on("room:update", onRoomUpdate);
    socket.on("chat:new", onChatNew);
    return () => {
      socket.off("room:update", onRoomUpdate);
      socket.off("chat:new", onChatNew);
    };
  }, []);

  const currentStats = useMemo(() => {
    if (!room || !startAtMs) {
      return {
        durationMs: 0,
        wpm: 0,
        cpm: 0,
        accuracy: 100,
        errors: 0
      };
    }
    return computeStats(room.phrase || "", typed, startAtMs);
  }, [room, typed, startAtMs]);

  useEffect(() => {
    if (!room || !raceRunning || !startAtMs) return;
    const id = setInterval(() => {
      const stats = computeStats(room.phrase || "", typed, startAtMs);
      if (typingRef.current) {
        // solo actualizamos tiempo; resto ya se recalcula al escribir
        document.getElementById("time").textContent = fmtSecs(stats.durationMs);
      }
    }, 100);
    return () => clearInterval(id);
  }, [room, raceRunning, startAtMs, typed]);

  function showError(msg) {
    setError(msg || "");
  }

  function requireName() {
    const n = name.trim();
    if (n.length < 2) throw new Error("Pon un nombre (mínimo 2 caracteres).");
    return n.slice(0, 24);
  }

  function handleCreate() {
    try {
      showError("");
      const n = requireName();
      socket.emit("room:create", { name: n }, (res) => {
        if (!res?.ok) return showError(res?.error || "No se pudo crear la sala.");
        setMe({ name: n, code: res.code, isHost: true });
      });
    } catch (e) {
      showError(e.message);
    }
  }

  function handleJoin() {
    try {
      showError("");
      const n = requireName();
      const c = codeInput.trim().toUpperCase();
      if (!c) throw new Error("Escribe el código de la sala.");
      socket.emit("room:join", { code: c, name: n }, (res) => {
        if (!res?.ok) return showError(res?.error || "No se pudo unir a la sala.");
        setMe({ name: n, code: res.code, isHost: false });
      });
    } catch (e) {
      showError(e.message);
    }
  }

  async function handleCopyCode() {
    if (!room?.code) return;
    try {
      await navigator.clipboard.writeText(room.code);
      // feedback simple: alert mínimo
      // eslint-disable-next-line no-alert
      alert("Código copiado: " + room.code);
    } catch {
      // silencioso
    }
  }

  function handleStart() {
    if (!room?.code) return;
    socket.emit("room:start", { code: room.code }, (res) => {
      if (!res?.ok) showError(res?.error || "No se pudo iniciar.");
    });
  }

  function handleReset() {
    if (!room?.code) return;
    socket.emit("room:reset", { code: room.code }, (res) => {
      if (!res?.ok) showError(res?.error || "No se pudo reiniciar.");
    });
  }

  function sendProgress(len) {
    const now = Date.now();
    if (now - lastProgressSentAt < 80 || !room?.code) return;
    setLastProgressSentAt(now);
    socket.emit("race:progress", { code: room.code, progress: len });
  }

  function finishRace(stats) {
    if (!room?.code) return;
    socket.emit("race:finish", { code: room.code, result: stats }, (res) => {
      if (!res?.ok) showError(res?.error || "No se pudo finalizar.");
    });
  }

  /** Devuelve true si el texto actual tiene algún carácter incorrecto respecto a la frase */
  function textHasError(text, phraseText) {
    if (!phraseText) return false;
    for (let i = 0; i < text.length; i++) {
      if (phraseText[i] === undefined || text[i] !== phraseText[i]) return true;
    }
    return false;
  }

  function handleKeyDown(e) {
    if (!room || !raceRunning || room.phrase == null) return;
    const phrase = room.phrase;
    const prev = lastAllowedRef.current;
    if (!textHasError(prev, phrase)) return;

    // Ya hay un fallo: solo permitir borrar (Backspace, Delete) y flechas; bloquear cualquier tecla que inserte
    const isInsertKey =
      (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) ||
      e.key === "Enter";
    if (isInsertKey) e.preventDefault();
  }

  function handlePaste(e) {
    if (!room || !raceRunning || room.phrase == null) return;
    const prev = lastAllowedRef.current;
    if (!textHasError(prev, room.phrase)) return;
    e.preventDefault();
  }

  function handleTypingChange(e) {
    if (!room || !raceRunning || !startAtMs) return;
    const phrase = room.phrase || "";
    const value = e.target.value.slice(0, phrase.length);
    const prev = lastAllowedRef.current;

    let allowed = value;

    if (value.length > prev.length) {
      if (textHasError(prev, phrase)) {
        allowed = prev;
        e.target.value = prev;
        flushSync(() => setTyped(prev));
        lastAllowedRef.current = prev;
        return;
      }
    }

    lastAllowedRef.current = allowed;
    setTyped(allowed);

    const stats = computeStats(phrase, allowed, startAtMs);
    if (allowed.length === phrase.length) {
      setRaceRunning(false);
      finishRace(stats);
    }
    sendProgress(allowed.length);
  }

  const connectionText =
    connectionStatus === "ok"
      ? "Conectado"
      : connectionStatus === "bad"
      ? "Desconectado"
      : "Conectando…";

  const connectionClass =
    connectionStatus === "ok"
      ? "connection ok"
      : connectionStatus === "bad"
      ? "connection bad"
      : "connection";

  const stateLabel = room?.state === "countdown"
    ? "Preparados…"
    : room?.state === "running"
    ? "En carrera"
    : room?.state === "finished"
    ? "Finalizada"
    : "Lobby";

  const canReset = isHost && room && room.state !== "running" && room.state !== "countdown";

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [chatMessages]);

  function handleSendChat(e) {
    e.preventDefault?.();
    if (!room?.code) return;
    const text = chatInput.trim();
    if (!text) return;
    socket.emit("chat:send", { code: room.code, text }, (res) => {
      if (!res?.ok) {
        showError(res?.error || "No se pudo enviar el mensaje.");
        return;
      }
      setChatInput("");
    });
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo">⌨</div>
          <div>
            <div className="title">Carrera de Escritura</div>
            <div className="subtitle">
              Multijugador local (LAN) con tu clase
            </div>
          </div>
        </div>
        <div className={connectionClass}>{connectionText}</div>
      </header>

      <main className="grid">
        <section className="panel">
          <h2>Entrar</h2>
          <div className="form">
            <label>
              Tu nombre
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={24}
                placeholder="Ej: Valentina"
              />
            </label>

            <div className="row">
              <button className="primary" type="button" onClick={handleCreate}>
                Crear sala
              </button>
              <div className="divider">o</div>
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                maxLength={12}
                placeholder="CÓDIGO"
              />
              <button type="button" onClick={handleJoin}>
                Unirme
              </button>
            </div>

            <div className="hint">
              El anfitrión crea la sala y comparte el código. Todos deben
              estar en la misma red (Wi‑Fi/LAN).
            </div>
            {error && <div className="error">{error}</div>}
          </div>
        </section>

        <section className="panel" hidden={!room}>
          {room && (
            <>
              <div className="roomHeader">
                <div>
                  <h2>Sala</h2>
                  <div className="roomCode">
                    Código: <span id="roomCode">{room.code}</span>
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleCopyCode}
                    >
                      Copiar
                    </button>
                  </div>
                </div>
                <div className="roomActions">
                  {isHost && room.state === "lobby" && (
                    <button
                      type="button"
                      className="primary"
                      onClick={handleStart}
                    >
                      Iniciar carrera
                    </button>
                  )}
                  {canReset && (
                    <button type="button" onClick={handleReset}>
                      Otra frase
                    </button>
                  )}
                </div>
              </div>

              <div className="status">
                <div
                  className={
                    "pill " +
                    (room.state === "running"
                      ? "running"
                      : room.state === "countdown"
                      ? "countdown"
                      : room.state === "finished"
                      ? "finished"
                      : "")
                  }
                >
                  {stateLabel}
                </div>
                {room.state === "countdown" && (
                  <div className="countdown">3</div>
                )}
              </div>

              <div className="phraseBox">
                <div className="phraseLabel">Frase</div>
                <div className="phrase">{room.phrase}</div>
              </div>

              <div
                className={
                  "typingBox" +
                  (raceRunning &&
                  room.phrase &&
                  typed.split("").some((c, i) => room.phrase[i] !== undefined && c !== room.phrase[i])
                    ? " hasError"
                    : "")
                }
              >
                {raceRunning && room.phrase && (
                  <div className="typedFeedback" aria-hidden="true">
                    {typed.split("").map((char, i) => (
                      <span
                        key={i}
                        className={
                          room.phrase[i] !== undefined && char === room.phrase[i]
                            ? "char correct"
                            : "char wrong"
                        }
                      >
                        {char}
                      </span>
                    ))}
                  </div>
                )}
                <textarea
                  ref={typingRef}
                  placeholder="Escribe aquí cuando empiece…"
                  rows={3}
                  disabled={!raceRunning}
                  value={typed}
                  onKeyDown={handleKeyDown}
                  onPaste={handlePaste}
                  onChange={handleTypingChange}
                />
                <div className="metrics">
                  <div className="metric">
                    <div className="k">WPM</div>
                    <div className="v" id="wpm">
                      {currentStats.wpm}
                    </div>
                  </div>
                  <div className="metric">
                    <div className="k">Precisión</div>
                    <div className="v" id="accuracy">
                      {currentStats.accuracy}%
                    </div>
                  </div>
                  <div className="metric">
                    <div className="k">Fallos</div>
                    <div className="v" id="errors">
                      {currentStats.errors}
                    </div>
                  </div>
                  <div className="metric">
                    <div className="k">Tiempo</div>
                    <div className="v" id="time">
                      {fmtSecs(currentStats.durationMs)}
                    </div>
                  </div>
                </div>
              </div>

              <Scoreboard room={room} />

              <h3>Chat de la sala</h3>
              <div className="chatBox">
                <div className="chatMessages">
                  {chatMessages.map((m) => (
                    <div
                      key={m.id}
                      className={
                        "chatMessage" +
                        (m.authorId === socket.id ? " mine" : "") +
                        (m.authorId === null ? " system" : "")
                      }
                    >
                      <div className="chatMeta">
                        <span className="chatAuthor">{m.authorName}</span>
                        <span className="chatTime">
                          {new Date(m.createdAtMs).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit"
                          })}
                        </span>
                      </div>
                      <div className="chatText">{m.text}</div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
                <form className="chatInputRow" onSubmit={handleSendChat}>
                  <input
                    type="text"
                    placeholder="Escribe un mensaje para todos..."
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                  />
                  <button type="submit">Enviar</button>
                </form>
              </div>
            </>
          )}
        </section>
      </main>

      <footer className="footer">
        Consejo: evita autocorrector, y mantén una postura cómoda.
      </footer>
    </div>
  );
}

