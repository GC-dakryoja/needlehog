const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true }));

const waiting = [];
const matches = new Map();
const WIN_SCORE = 3;
const ARENA_EDGE = 390;

function player(id, name, side) {
  return {
    id, name: String(name || "Player").slice(0, 12),
    x: side === 0 ? -180 : 180, vx: 0,
    score: 0, facing: side === 0 ? 1 : -1,
    action: null, defense: 100
  };
}
function snapshot(m) {
  return {
    room: m.room, phase: m.phase, countdown: m.countdown,
    round: m.round, knockbackLevel: m.knockbackLevel,
    players: m.players.map(p => ({
      id: p.id, name: p.name, x: p.x, vx: p.vx,
      score: p.score, facing: p.facing, defense: p.defense
    }))
  };
}
function beginMatch(one, two) {
  const room = "duel-" + one.id + "-" + two.id;
  const m = {
    room, players: [player(one.id, one.name, 0), player(two.id, two.name, 1)],
    phase: "countdown", countdown: 3, round: 1,
    roundStartedAt: Date.now(), phaseStartedAt: Date.now(),
    knockbackLevel: 1
  };
  matches.set(room, m);
  for (const p of m.players) {
    const s = io.sockets.sockets.get(p.id);
    if (s) { s.join(room); s.data.room = room; }
  }
  io.to(room).emit("matchFound", snapshot(m));
}
function finishRound(m, loser) {
  if (m.phase !== "playing") return;
  const winner = m.players.find(p => p.id !== loser.id);
  winner.score += 1;
  m.phase = winner.score >= WIN_SCORE ? "matchOver" : "roundOver";
  m.phaseStartedAt = Date.now();
  io.to(m.room).emit("roundResult", {
    winnerId: winner.id, loserId: loser.id,
    scores: m.players.map(p => ({ id: p.id, score: p.score })),
    matchOver: m.phase === "matchOver"
  });
}
function nextRound(m) {
  m.round += 1;
  m.players.forEach((p, i) => {
    p.x = i === 0 ? -180 : 180;
    p.vx = 0; p.action = null; p.defense = 100;
    p.facing = i === 0 ? 1 : -1;
  });
  m.phase = "countdown";
  m.countdown = 3;
  m.roundStartedAt = Date.now();
  m.phaseStartedAt = Date.now();
}
function resolveCombat(m) {
  const [a, b] = m.players;
  if (Math.abs(a.x - b.x) > 155) return;
  const aa = a.action, ba = b.action;
  if (!aa || !ba) return;
  const force = 7 * m.knockbackLevel;
  if (aa.type === "attack" && ba.type === "attack") {
    const push = aa.height === ba.height ? 2.5 : force;
    a.vx -= push; b.vx += push;
  } else {
    for (const [attacker, defender] of [[a, b], [b, a]]) {
      if (attacker.action?.type !== "attack" || defender.action?.type !== "defend") continue;
      if (attacker.action.height === defender.action.height && defender.defense >= 20) {
        defender.defense -= 20;
        defender.vx += defender === a ? -2 : 2;
        attacker.vx += attacker === a ? -1 : 1;
      } else {
        defender.vx += defender === a ? -force : force;
      }
    }
  }
  a.action = null;
  b.action = null;
}
io.on("connection", socket => {
  socket.on("queue", data => {
    if (socket.data.room) return;
    const entry = { id: socket.id, name: String(data?.name || "Player").slice(0, 12) };
    const idx = waiting.findIndex(p => p.id !== socket.id);
    if (idx === -1) {
      if (!waiting.some(p => p.id === socket.id)) waiting.push(entry);
      socket.emit("queueStatus", { searching: true });
      return;
    }
    const opponent = waiting.splice(idx, 1)[0];
    beginMatch(opponent, entry);
  });

  socket.on("input", input => {
    const m = matches.get(socket.data.room);
    if (!m || m.phase !== "playing" || !input || typeof input !== "object") return;
    const p = m.players.find(v => v.id === socket.id);
    if (!p) return;
    if (input.move === -1 || input.move === 1) p.vx += input.move * 1.1;
    if (["top", "middle", "bottom"].includes(input.attack)) {
      p.action = { type: "attack", height: input.attack };
      p.vx += p.facing * 2.2;
    } else if (["top", "middle", "bottom"].includes(input.defend)) {
      p.action = { type: "defend", height: input.defend };
    }
  });

  socket.on("disconnect", () => {
    const wi = waiting.findIndex(p => p.id === socket.id);
    if (wi !== -1) waiting.splice(wi, 1);
    const m = matches.get(socket.data.room);
    if (!m) return;
    const quitter = m.players.find(p => p.id === socket.id);
    const winner = m.players.find(p => p.id !== socket.id);
    if (quitter && winner) {
      io.to(m.room).emit("opponentLeft", { winnerId: winner.id });
    }
    matches.delete(m.room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const m of matches.values()) {
    if (m.phase === "countdown") {
      const elapsed = Math.floor((now - m.phaseStartedAt) / 1000);
      m.countdown = Math.max(0, 3 - elapsed);
      if (elapsed >= 3) {
        m.phase = "playing";
        m.roundStartedAt = now;
      }
    } else if (m.phase === "playing") {
      m.knockbackLevel = 1 + Math.floor((now - m.roundStartedAt) / 20000);
      for (const p of m.players) {
        p.x += p.vx;
        p.vx *= 0.88;
        if (p.defense < 100) p.defense = Math.min(100, p.defense + 0.4);
        if (p.x <= -ARENA_EDGE || p.x >= ARENA_EDGE) finishRound(m, p);
      }
      resolveCombat(m);
    } else if (m.phase === "roundOver" && now - m.phaseStartedAt >= 1800) {
      nextRound(m);
    }
    io.to(m.room).emit("state", snapshot(m));
  }
}, 50);

server.listen(PORT, () => console.log("Needlehog listening on " + PORT));
