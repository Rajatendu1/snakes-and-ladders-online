// Ludo end-to-end against `wrangler dev --var ALLOW_SAME_IP:1 --var ALLOW_NO_ORIGIN:1 --var LUDO_WAIT_MS:1500`. Four clients play a full game with auto-choices, then the log is verified.
import assert from "node:assert/strict";
import { verifyLudo, pickToken, newLudo, seatsFor } from "../public/ludo-engine.js";
import { commitOf } from "../public/engine.js";
const BASE = process.env.BASE || "localhost:8787", N = Number(process.env.N || 4);
const open = path => new Promise((res, rej) => { const ws = new WebSocket("ws://" + BASE + path); ws.onopen = () => res(ws); ws.onerror = e => rej(new Error("ws error")); });
const qs = await Promise.all(Array.from({ length: N }, () => open("/ws/ludo/queue")));
const matched = qs.map(q => new Promise(r => q.addEventListener("message", ev => { const m = JSON.parse(ev.data); if (m.t === "matched") r(m); })));
qs.forEach(q => q.send(JSON.stringify({ t: "join" })));
const M = await Promise.all(matched); assert.equal(new Set(M.map(m => m.matchId)).size, 1); assert.equal(M[0].names.length, N);
let endMsg = null, moves = 0; const state = M.map(() => ({ prog: null }));
await new Promise(async (done, fail) => {
  const to = setTimeout(() => fail(new Error("timeout, moves=" + moves)), 100000);
  for (const m of M) {
    const ws = await open("/ws/ludo/match/" + m.matchId + "?token=" + m.token), you = m.you; let asked = false, pend = null, turn = 0, sent = 0; const tx = o => { sent++; ws.send(JSON.stringify(o)); };
    const ts = []; const rs = ws.send.bind(ws); ws.send = d => { ts.push(Date.now()); (globalThis.LOG ??= []).push(you + " " + d + " " + Date.now() % 100000); rs(d); };
    ws.onclose = e => console.log("seat", you, "closed", e.code, e.reason, "msgs last1s", ts.filter(t => Date.now() - t < 1000).length, "total", ts.length, "\n" + LOG.slice(-9).join("\n"));
    ws.onmessage = ev => {
      const s = JSON.parse(ev.data);
      if (s.t === "state") { turn = s.turn; if (s.started && s.turn === you && !s.pending && !asked) { asked = true; ws.send(JSON.stringify({ t: "roll" })); } state[you].prog = s.prog; }
      if (s.t === "rolled" || s.t === "moved") asked = false;
      if (s.t === "rolled" && s.player === you && s.legal.length > 1) { const g = newLudo(seatsFor(N)); g.prog = state[you].prog.map(r => r.slice()); g.turn = you; ws.send(JSON.stringify({ t: "move", tok: pickToken(g, s.roll, s.legal) })); }
      if (s.t === "moved") { moves++; state[you].prog = state[you].prog || []; if (s.tok !== null) { state[you].prog[s.player][s.tok] = s.to; s.captured.forEach(c => { state[you].prog[c.player][c.token] = -1; }); } if (s.next === you && s.winner === null) setTimeout(() => ws.send(JSON.stringify({ t: "roll" })), 150); }
      if (s.t === "error" || s.t === "out") console.log("seat", you, JSON.stringify(s).slice(0, 150)); if (s.t === "end" && !endMsg) { endMsg = s; clearTimeout(to); done(); }
    };
  }
});
console.log("finished: reason", endMsg.reason, "winner", endMsg.winner, "rolls", endMsg.log.length);
const v = await verifyLudo({ commit: endMsg.commit, seed: endMsg.seed, seats: endMsg.seats, log: endMsg.log, outs: endMsg.outs, winner: endMsg.winner, commitOf });
assert.equal(v.ok, true, v.reason); console.log("verified ok, players", N);
process.exit(0);
