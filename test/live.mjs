// Live client: joins the public queue (from this machine's network) and plays a full game as one side.
// BASE=host (no scheme). Browser on a different network plays the other side.
import assert from "node:assert/strict";
import fs from "node:fs";
const SF="/tmp/live-state.json";
import WebSocket from "ws";
import { verifyGame } from "../public/engine.js";
const BASE = process.env.BASE, ORIGIN = "https://" + BASE;
const open = (p) => new Promise((res, rej) => { const ws = new WebSocket("wss://" + BASE + p, { headers: { Origin: ORIGIN } }); ws.on("open", () => res(ws)); ws.on("error", rej); });
let M;
if (fs.existsSync(SF) && Date.now() - fs.statSync(SF).mtimeMs < 60000) { M = JSON.parse(fs.readFileSync(SF)); console.log("resuming match as player", M.you); }
else {
const q = await open("/ws/queue");
const matched = new Promise((res, rej) => { q.on("message", d => { const m = JSON.parse(d); if (m.t === "matched") res(m); if (m.t === "error" || m.t === "full") rej(new Error(d.toString())); }); setTimeout(() => rej(new Error("no opponent in 100s")), 100000); });
q.send(JSON.stringify({ t: "join", name: "ProbeBot-A" }));
console.log("queued, waiting for opponent...");
M = await matched; fs.writeFileSync(SF, JSON.stringify(M)); console.log("matched; I am player", M.you, "names", M.names);
}
const ws = await open("/ws/match/" + M.matchId + "?token=" + M.token);
let turn = null, last = 0, rolls = 0;
const done = new Promise(res => ws.on("message", d => { const m = JSON.parse(d);
  if (m.t === "state") { turn = m.started ? m.turn : null; }
  if (m.t === "roll") { turn = m.winner === null ? m.next : null; rolls++; }
  if (m.t === "end") res(m); }));
const iv = setInterval(() => { if (turn === M.you && Date.now() - last > 300) { last = Date.now(); turn = null; ws.send(JSON.stringify({ t: "roll" })); } }, 100);
const end = await Promise.race([done, new Promise((_, r) => setTimeout(() => r({ pause: true }), 95000))]);
clearInterval(iv); if (end.pause) { fs.utimesSync(SF, new Date(), new Date()); console.log("PAUSED, rerun to resume"); process.exit(0); }
const v = await verifyGame({ commit: end.commit, seed: end.seed, rolls: end.rolls, winner: end.winner });
console.log("END reason", end.reason, "winner", end.winner, "rolls", end.rolls.length, "fairness verified:", v.ok);
fs.rmSync(SF, { force: true }); assert.equal(v.ok, true); process.exit(0);
